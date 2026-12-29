import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Some Windows sandboxes deny workerd/Miniflare access to the user temp
 * directory. Local tooling therefore uses a workspace-owned temp directory.
 * This only affects local CLI commands; deployed Workers are unchanged.
 */
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = resolve(rootDir, '.tmp');
mkdirSync(tempDir, { recursive: true });

const commands = {
  astro: ['node_modules/astro/bin/astro.mjs'],
  wrangler: ['node_modules/wrangler/bin/wrangler.js'],
};

const [command, ...args] = process.argv.slice(2);
const entry = commands[command];
if (!entry) {
  console.error(`Unknown local command "${command ?? ''}". Expected: ${Object.keys(commands).join(', ')}.`);
  process.exit(1);
}

const child = spawn(process.execPath, [resolve(rootDir, ...entry), ...args], {
  cwd: rootDir,
  env: {
    ...process.env,
    TEMP: tempDir,
    TMP: tempDir,
    TMPDIR: tempDir,
  },
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
