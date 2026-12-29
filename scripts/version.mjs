#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGE_JSON_PATH = resolve(ROOT, 'package.json');
export const PACKAGE_LOCK_PATH = resolve(ROOT, 'package-lock.json');
export const CHANGELOG_PATH = resolve(ROOT, 'CHANGELOG.md');
export const TAG_PREFIX = 'v';

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseVersion(value) {
  const match = SEMVER_PATTERN.exec(String(value).trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ?? '';
  const build = match[5] ?? '';
  return {
    major,
    minor,
    patch,
    prerelease,
    build,
    raw: `${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}${build ? `+${build}` : ''}`,
  };
}

function comparePrerelease(a, b) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const left = a.split('.');
  const right = b.split('.');
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index];
    const r = right[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) return Number(l) < Number(r) ? -1 : 1;
    if (lNumeric) return -1;
    if (rNumeric) return 1;
    return l < r ? -1 : 1;
  }
  return 0;
}

export function compareVersions(leftValue, rightValue) {
  const left = parseVersion(leftValue);
  const right = parseVersion(rightValue);
  if (!left || !right) throw new Error(`Invalid semantic version: ${!left ? leftValue : rightValue}`);
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

export function nextVersion(current, bump) {
  const parsed = parseVersion(current);
  if (!parsed) throw new Error(`Current version is not valid semantic versioning: ${current}`);
  if (bump === 'major') return `${parsed.major + 1}.0.0`;
  if (bump === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`;
  if (bump === 'patch') return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  const explicit = parseVersion(bump);
  if (!explicit) throw new Error(`Expected major, minor, patch or x.y.z, received: ${bump}`);
  return explicit.raw;
}

export function readPackageVersion(root = ROOT) {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  return String(pkg.version ?? '');
}

export function updateVersionFiles(version, root = ROOT) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`Invalid semantic version: ${version}`);
  const packagePath = resolve(root, 'package.json');
  const lockPath = resolve(root, 'package-lock.json');
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
  pkg.version = parsed.raw;
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
  if (existsSync(lockPath)) {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.version = parsed.raw;
    if (lock.packages?.['']) lock.packages[''].version = parsed.raw;
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  }
}

export function checkVersionFiles(root = ROOT) {
  const version = readPackageVersion(root);
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`package.json version is not valid semantic versioning: ${version}`);
  const lockPath = resolve(root, 'package-lock.json');
  if (existsSync(lockPath)) {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (lock.version !== version || lock.packages?.['']?.version !== version) {
      throw new Error(
        `package-lock.json is out of sync with package.json (${version}); expected both lock.version and lock.packages[""].version to be ${version}.`,
      );
    }
  }
  return parsed.raw;
}

function findUnreleasedSection(content) {
  const match = /^## \[Unreleased\]\s*$/m.exec(content);
  if (!match) throw new Error('CHANGELOG.md 缺少 "## [Unreleased]" 段落。');
  const bodyStart = match.index + match[0].length;
  const afterHeading = content.slice(bodyStart);
  const nextHeading = /^## \[/m.exec(afterHeading);
  const bodyEnd = nextHeading ? bodyStart + nextHeading.index : content.length;
  return {
    headingStart: match.index,
    headingEnd: bodyStart,
    bodyStart,
    bodyEnd,
    body: content.slice(bodyStart, bodyEnd).trim(),
  };
}

export function readUnreleasedNotes(content) {
  return findUnreleasedSection(content).body;
}

/**
 * Moves the pending notes under [Unreleased] into a dated release section and
 * leaves an empty [Unreleased] section behind for the next release.
 */
export function promoteChangelog(content, version, date) {
  const section = findUnreleasedSection(content);
  if (!section.body) throw new Error('CHANGELOG.md 的 [Unreleased] 为空，请先写发布说明。');
  const header = content.slice(0, section.headingStart).trimEnd();
  const tail = content.slice(section.bodyEnd).replace(/^\n+/, '');
  const promoted = `## [${version}] - ${date}\n\n${section.body}\n\n`;
  const fresh = '## [Unreleased]\n\n';
  return `${header}\n\n${fresh}${promoted}${tail}`.replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
}

export function extractReleaseNotes(content, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^## \\[${escaped}\\](?:\\s+-\\s+.*)?\\s*$`, 'm');
  const match = heading.exec(content);
  if (!match) throw new Error(`CHANGELOG.md 缺少版本 ${version} 的发布说明。`);
  const bodyStart = match.index + match[0].length;
  const afterHeading = content.slice(bodyStart);
  const nextHeading = /^## \[/m.exec(afterHeading);
  const bodyEnd = nextHeading ? bodyStart + nextHeading.index : content.length;
  const body = content.slice(bodyStart, bodyEnd).trim();
  if (!body) throw new Error(`CHANGELOG.md 中版本 ${version} 的发布说明为空。`);
  return body;
}

function fail(message) {
  console.error(`[version] ${message}`);
  process.exit(1);
}

function runCli() {
  const [command = 'show', ...args] = process.argv.slice(2);
  try {
    if (command === 'show') {
      const version = checkVersionFiles();
      console.log(`${TAG_PREFIX}${version}`);
      return;
    }
    if (command === 'check') {
      const version = checkVersionFiles();
      console.log(`Version ${version} is consistent across package.json and package-lock.json.`);
      return;
    }
    if (command === 'verify-tag') {
      const tag = args[0] ?? process.env.GITHUB_REF_NAME;
      if (!tag) throw new Error('Missing tag. Pass it as an argument or set GITHUB_REF_NAME.');
      const version = checkVersionFiles();
      const expected = `${TAG_PREFIX}${version}`;
      if (tag !== expected) {
        throw new Error(`Tag ${tag} does not match package.json version (${expected}).`);
      }
      console.log(`Tag ${tag} matches package.json version.`);
      return;
    }
    if (command === 'notes') {
      const tag = args[0] ?? process.env.GITHUB_REF_NAME;
      if (!tag) throw new Error('Missing tag. Pass it as an argument or set GITHUB_REF_NAME.');
      const version = tag.replace(new RegExp(`^${TAG_PREFIX}`), '');
      const notes = extractReleaseNotes(readFileSync(CHANGELOG_PATH, 'utf8'), version);
      console.log(notes);
      return;
    }
    throw new Error(`Unknown command "${command}". Expected: show, check, verify-tag, notes.`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
