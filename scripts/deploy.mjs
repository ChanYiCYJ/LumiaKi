#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const knownArgs = new Set(['--production', '--test', '--skip-build']);
const unknown = [...args].filter((arg) => !knownArgs.has(arg));
if (unknown.length > 0) {
  console.error(`[deploy] Unknown option(s): ${unknown.join(', ')}`);
  console.error('Usage: node scripts/deploy.mjs [--production|--test] [--skip-build]');
  process.exit(1);
}

const production = args.has('--production');
const test = args.has('--test');
const skipBuild = args.has('--skip-build');
if (production && test) {
  console.error('[deploy] --production and --test cannot be used together.');
  process.exit(1);
}
const configPath = production
  ? 'wrangler.production.jsonc'
  : test
    ? 'wrangler.test.jsonc'
    : 'wrangler.jsonc';
const generatedConfig = resolve(ROOT, 'dist/server/wrangler.json');
const env = { ...process.env, LUMIA_WRANGLER_CONFIG: configPath };

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  if (!skipBuild) {
    console.log(`[deploy] Building with ${configPath} ...`);
    run(process.execPath, ['scripts/run-local.mjs', 'astro', 'build']);
  }
  if (!existsSync(generatedConfig)) {
    console.error('[deploy] dist/server/wrangler.json was not found. Run `npm run build` first.');
    process.exit(1);
  }
  console.log('[deploy] Applying remote D1 migrations ...');
  run(process.execPath, [
    'scripts/run-local.mjs',
    'wrangler',
    'd1',
    'migrations',
    'apply',
    'DB',
    '--remote',
    '--config',
    'dist/server/wrangler.json',
  ]);
  console.log('[deploy] Deploying Worker ...');
  run(process.execPath, [
    'scripts/run-local.mjs',
    'wrangler',
    'deploy',
    '--config',
    'dist/server/wrangler.json',
  ]);
}

try {
  main();
} catch (error) {
  console.error(`[deploy] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
