#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import {
  CHANGELOG_PATH,
  ROOT,
  TAG_PREFIX,
  compareVersions,
  extractReleaseNotes,
  nextVersion,
  promoteChangelog,
  readPackageVersion,
  readUnreleasedNotes,
  updateVersionFiles,
} from './version.mjs';

const HELP = `Usage: npm run release -- <major|minor|patch|x.y.z> [options]

Options:
  --skip-checks  Skip \`npm run check\` (not recommended).
  --no-push      Create the release commit and tag locally without pushing.
  --help         Show this help.

The working tree must be clean. Pending notes must be written under
"## [Unreleased]" in CHANGELOG.md before running the release.`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    env: process.env,
    shell: options.shell ?? false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    const output = options.capture ? `\n${result.stderr || result.stdout || ''}`.trimEnd() : '';
    throw new Error(`${command} ${args.join(' ')} exited with code ${result.status}${output}`);
  }
  return {
    status: result.status ?? 1,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  };
}

function git(args, options) {
  return run('git', args, options);
}

function fail(message) {
  console.error(`\n[release] ${message}`);
  process.exit(1);
}

function restoreFiles() {
  git(['checkout', '--', 'package.json', 'package-lock.json', 'CHANGELOG.md'], { allowFailure: true });
}

function main() {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    console.log(HELP);
    return;
  }
  const flags = new Set(rawArgs.filter((arg) => arg.startsWith('--')));
  const allowedFlags = new Set(['--skip-checks', '--no-push']);
  for (const flag of flags) {
    if (!allowedFlags.has(flag)) throw new Error(`Unknown option: ${flag}\n\n${HELP}`);
  }
  const positional = rawArgs.filter((arg) => !arg.startsWith('--'));
  if (positional.length !== 1) throw new Error(`Missing release version.\n\n${HELP}`);
  const bump = positional[0];
  const skipChecks = flags.has('--skip-checks');
  const noPush = flags.has('--no-push');

  const insideRepo = git(['rev-parse', '--is-inside-work-tree'], { capture: true, allowFailure: true });
  if (insideRepo.status !== 0 || insideRepo.stdout !== 'true') {
    throw new Error('Not inside a Git repository. Run `git init` before releasing.');
  }
  const status = git(['status', '--porcelain'], { capture: true }).stdout;
  if (status) {
    throw new Error('Working tree is not clean. Commit or stash changes before releasing.');
  }
  const branch = git(['branch', '--show-current'], { capture: true }).stdout || 'HEAD';
  const current = readPackageVersion();
  const target = nextVersion(current, bump);
  if (compareVersions(target, current) <= 0) {
    throw new Error(`New version ${target} must be greater than current version ${current}.`);
  }
  const tag = `${TAG_PREFIX}${target}`;
  const existingTag = git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], {
    capture: true,
    allowFailure: true,
  });
  if (existingTag.status === 0) throw new Error(`Tag ${tag} already exists.`);
  const changelog = readFileSync(CHANGELOG_PATH, 'utf8');
  if (!readUnreleasedNotes(changelog)) {
    throw new Error('CHANGELOG.md 的 [Unreleased] 为空，请先写发布说明。');
  }
  if (!noPush) {
    const remote = git(['remote', 'get-url', 'origin'], { capture: true, allowFailure: true });
    if (remote.status !== 0) {
      throw new Error('No "origin" remote configured. Add one or use `--no-push`.');
    }
  }

  console.log(`[release] ${current} -> ${target} (${tag}) on branch ${branch}`);
  updateVersionFiles(target);
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(CHANGELOG_PATH, promoteChangelog(changelog, target, date));

  if (!skipChecks) {
    console.log('[release] Running npm run check ...');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    try {
      run(npm, ['run', 'check'], { shell: process.platform === 'win32' });
    } catch (error) {
      restoreFiles();
      throw new Error(`Checks failed; version files were restored.\n${error instanceof Error ? error.message : String(error)}`);
    }
  }

  try {
    git(['add', 'package.json', 'package-lock.json', 'CHANGELOG.md']);
    git(['commit', '-m', `chore(release): ${tag}`]);
    git(['tag', '-a', tag, '-m', `Release ${tag}`]);
  } catch (error) {
    restoreFiles();
    throw error;
  }

  if (noPush) {
    console.log(`[release] Created commit and tag ${tag} locally. Push with:`);
    console.log(`  git push origin ${branch} && git push origin ${tag}`);
    return;
  }

  try {
    git(['push', 'origin', 'HEAD']);
    git(['push', 'origin', tag]);
  } catch (error) {
    throw new Error(
      `Release commit and tag ${tag} were created locally, but pushing failed. Resolve the error and run:\n` +
        `  git push origin ${branch} && git push origin ${tag}\n` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let notes = '';
  try {
    notes = extractReleaseNotes(readFileSync(CHANGELOG_PATH, 'utf8'), target);
  } catch {
    // Release notes are generated by the tag workflow; a missing section is reported there.
  }
  console.log(`[release] Pushed ${tag}. GitHub Actions will create the GitHub Release from CHANGELOG.md.`);
  if (notes) console.log(`[release] Release notes:\n${notes}`);
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
