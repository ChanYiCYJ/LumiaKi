import type { AgentStore } from '@haklex/rich-agent-core';
import { projectAgentDiffNodesToFactualState } from '@haklex/rich-ext-ai-agent';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import type { SerializedEditorState, SerializedLexicalNode } from 'lexical';
import { useEffect, useRef } from 'react';

interface EditorAcceptanceSaverProps {
  store: AgentStore;
  lastSavedSignatureRef: { current: string };
  onPersist: (rawState: SerializedEditorState) => Promise<void>;
}

interface DiffNodeLike extends SerializedLexicalNode {
  type: string;
  batchId?: string;
  diffEntryId?: string;
  children?: SerializedLexicalNode[];
}

function collectDiffNodes(nodes: SerializedLexicalNode[], out: DiffNodeLike[]): void {
  for (const node of nodes) {
    const candidate = node as DiffNodeLike;
    if (candidate.type === 'agent-diff') out.push(candidate);
    if (Array.isArray(candidate.children)) collectDiffNodes(candidate.children, out);
  }
}

function hasUnresolvedAcceptedDiff(state: SerializedEditorState, store: AgentStore): boolean {
  const review = store.getState().reviewState;
  if (!review) return false;
  const nodes: DiffNodeLike[] = [];
  collectDiffNodes(
    ((state.root as { children?: SerializedLexicalNode[] }).children ?? []) as SerializedLexicalNode[],
    nodes,
  );
  if (nodes.length === 0) return false;
  const acceptedKeys = new Set<string>();
  for (const batch of review.batches) {
    for (const entry of batch.entries) {
      if (entry.status === 'accepted') acceptedKeys.add(`${batch.id}:${entry.id}`);
    }
  }
  return nodes.some(
    (node) =>
      node.batchId &&
      node.diffEntryId &&
      acceptedKeys.has(`${node.batchId}:${node.diffEntryId}`),
  );
}

/**
 * Human-in-the-loop persistence bridge.
 *
 * - Rejected batches never trigger a save (the original document stays).
 * - An accepted edit is persisted only after Haklex has materialized the diff
 *   nodes into factual nodes, and the new revision is built from the factual
 *   projection (never from unaccepted AI preview nodes).
 * - Each new accepted entry is saved once; manual edits are never autosaved by
 *   this component (the user still controls normal saving).
 */
export function EditorAcceptanceSaver({
  store,
  lastSavedSignatureRef,
  onPersist,
}: EditorAcceptanceSaverProps) {
  const [editor] = useLexicalComposerContext();
  const onPersistRef = useRef(onPersist);
  useEffect(() => {
    onPersistRef.current = onPersist;
  }, [onPersist]);

  useEffect(() => {
    let disposed = false;
    let saving = false;
    let needsSave = false;
    let acceptedVersion = 0;
    let retries = 0;
    const seenAccepted = new Set<string>();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const inspectAccepted = (): void => {
      const review = store.getState().reviewState;
      if (!review) return;
      let foundNew = false;
      for (const batch of review.batches) {
        for (const entry of batch.entries) {
          if (entry.status !== 'accepted') continue;
          const key = `${batch.id}:${entry.id}`;
          if (!seenAccepted.has(key)) {
            seenAccepted.add(key);
            foundNew = true;
          }
        }
      }
      if (foundNew) {
        acceptedVersion += 1;
        needsSave = true;
        retries = 0;
      }
    };

    const attemptSave = (): void => {
      if (disposed || saving || !needsSave) return;
      inspectAccepted();
      const raw = editor.getEditorState().toJSON() as SerializedEditorState;
      if (hasUnresolvedAcceptedDiff(raw, store)) return;
      const factual = projectAgentDiffNodesToFactualState(raw);
      const signature = JSON.stringify(factual);
      if (signature === lastSavedSignatureRef.current) {
        needsSave = false;
        return;
      }
      const versionAtStart = acceptedVersion;
      saving = true;
      void onPersistRef
        .current(raw)
        .then(() => {
          if (disposed) return;
          saving = false;
          retries = 0;
          // Another accepted entry may have arrived while this save was in
          // flight; keep pending and save the newer factual state as well.
          if (acceptedVersion === versionAtStart) needsSave = false;
          if (needsSave) attemptSave();
        })
        .catch((error: unknown) => {
          if (disposed) return;
          saving = false;
          needsSave = true;
          console.error('[editor] failed to persist accepted AI revision', error);
          retries += 1;
          if (retries <= 2) {
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              retryTimer = undefined;
              attemptSave();
            }, 1_500 * retries);
          }
        });
    };

    inspectAccepted();
    const unsubscribeStore = store.subscribe(() => {
      inspectAccepted();
      attemptSave();
    });
    const unsubscribeEditor = editor.registerUpdateListener(() => {
      attemptSave();
    });
    attemptSave();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      unsubscribeStore();
      unsubscribeEditor();
    };
  }, [editor, lastSavedSignatureRef, store]);

  return null;
}
