import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

// The default points at the generic template used by the "Deploy to Cloudflare"
// button. `npm run deploy:prod` rebuilds with wrangler.production.jsonc, and
// `npm run deploy:test` rebuilds with wrangler.test.jsonc instead.
const wranglerConfigPath = process.env.LUMIA_WRANGLER_CONFIG || 'wrangler.jsonc';

function skillHotReload() {
  return {
    name: 'lumia-skill-hot-reload',
    apply: 'serve',
    handleHotUpdate({ file, server }) {
      const normalizedFile = file.split('\\').join('/');
      if (!/\/src\/skills\/[^/]+\/SKILL\.md$/i.test(normalizedFile)) return;
      server.ws.send({ type: 'full-reload' });
      return [];
    },
  };
}

// Astro 7 + adapter 14 keeps the Wrangler-based configuration path. The newer
// adapter 15 migrates configuration to the `cf` CLI; this project deliberately
// uses Wrangler so D1 migrations and bindings stay in one wrangler.jsonc.
export default defineConfig({
  output: 'server',
  adapter: cloudflare({
    imageService: 'passthrough',
    // Reuse the project's KV binding instead of letting the adapter provision
    // another namespace. Astro sessions are not used by Lumia's D1 auth.
    sessionKVBindingName: 'KV',
    configPath: wranglerConfigPath,
  }),
  integrations: [react()],
  security: {
    checkOrigin: true,
  },
  vite: {
    plugins: [tailwindcss(), skillHotReload()],
  },
});
