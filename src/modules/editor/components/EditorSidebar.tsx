import type { ReactNode } from 'react';

interface EditorSidebarProps {
  children: ReactNode;
  version: number;
  status: 'draft' | 'published';
  hasUnpublishedChanges: boolean;
}

/**
 * Assistant content for the editor's right rail. The rail's tabs/header live in
 * BlogEditor; this wrapper only keeps the conversation area flexible and adds
 * the version footnote. ChatPanel stays mounted while the Settings tab is open.
 */
export function EditorSidebar({
  children,
  version,
  status,
  hasUnpublishedChanges,
}: EditorSidebarProps) {
  return (
    <div className="editor-assistant-wrap">
      {children}
      <p className="editor-assistant-note">
        <strong>v{version}</strong>
        {' · '}
        {status === 'published'
          ? hasUnpublishedChanges
            ? '已发布（有未发布修改）'
            : '已发布'
          : '草稿'}
        {' · '}
        接受 AI 修改后自动保存为新版本，不会自动发布。
      </p>
    </div>
  );
}
