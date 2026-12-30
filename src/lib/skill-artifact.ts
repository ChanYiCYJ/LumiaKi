import skillMarkdown from '@/skills/lumiaki/SKILL.md?raw';

export interface SkillArtifact {
  name: 'lumiaki';
  version: string;
  etag: string;
  size: number;
  markdown: string;
}

export interface SkillManifest {
  name: 'lumiaki';
  version: string;
  etag: string;
  size: number;
  downloadUrl: string;
  legacyDownloadUrl: string;
  manifestUrl: string;
}

let artifactPromise: Promise<SkillArtifact> | null = null;

/**
 * The Skill is bundled with the Worker, so its content hash is a stable
 * deployment-independent version. It doubles as an ETag for conditional
 * requests, letting connected Agents cheaply revalidate the latest Skill.
 */
export async function getSkillArtifact(): Promise<SkillArtifact> {
  if (!artifactPromise) {
    artifactPromise = (async () => {
      const bytes = new TextEncoder().encode(skillMarkdown);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const version = [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      return {
        name: 'lumiaki',
        version,
        etag: `"sha256-${version}"`,
        size: bytes.byteLength,
        markdown: skillMarkdown,
      };
    })();
  }
  return artifactPromise;
}

export function ifNoneMatchMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((tag) => tag.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`);
}

export function skillManifest(artifact: SkillArtifact, origin: string): SkillManifest {
  const base = origin.replace(/\/+$/, '');
  return {
    name: artifact.name,
    version: artifact.version,
    etag: artifact.etag,
    size: artifact.size,
    downloadUrl: `${base}/skills/lumiaki`,
    legacyDownloadUrl: `${base}/skills/lumia-blog`,
    manifestUrl: `${base}/api/agent/skill`,
  };
}
