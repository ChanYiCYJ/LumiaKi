import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(rootDir, 'src/skills/lumiaki');
const skillsDir = resolve(rootDir, '.claude/skills');
const linkDir = resolve(skillsDir, 'lumiaki');
const legacyLinkDir = resolve(skillsDir, 'lumia-blog');

function removeLink(path) {
  if (process.platform === 'win32') {
    rmdirSync(path);
  } else {
    unlinkSync(path);
  }
}

if (!existsSync(sourceDir)) {
  console.error(`Canonical Skill source not found: ${sourceDir}`);
  process.exit(1);
}

mkdirSync(skillsDir, { recursive: true });

try {
  const legacy = lstatSync(legacyLinkDir);
  if (legacy.isSymbolicLink()) {
    removeLink(legacyLinkDir);
    console.log('Removed legacy local Skill link: .claude/skills/lumia-blog');
  }
} catch {
  // No legacy link to clean up.
}

let existing = null;
try {
  existing = lstatSync(linkDir);
} catch {
  existing = null;
}

if (existing) {
  if (!existing.isSymbolicLink()) {
    console.error(`Local Skill path exists and is not a link: ${linkDir}`);
    console.error('Move or remove it, then rerun npm run skill:link.');
    process.exit(1);
  }
  const realSource = realpathSync(sourceDir);
  const realLink = existsSync(linkDir) ? realpathSync(linkDir) : '';
  const sameTarget =
    process.platform === 'win32'
      ? realLink.toLowerCase() === realSource.toLowerCase()
      : realLink === realSource;
  if (sameTarget) {
    console.log('Local Claude Skill is already linked to src/skills/lumiaki.');
    process.exit(0);
  }
  console.log(`Replacing stale Skill link: ${existsSync(linkDir) ? readlinkSync(linkDir) : '(broken)'}`);
  removeLink(linkDir);
}

const linkTarget =
  process.platform === 'win32' ? sourceDir : relative(skillsDir, sourceDir);
symlinkSync(linkTarget, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
console.log('Linked .claude/skills/lumiaki -> src/skills/lumiaki');
