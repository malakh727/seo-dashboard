import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside workerd (the Workers runtime) with the bindings from
// wrangler.jsonc: a local D1 database and the rate limiter.
export default defineConfig(async () => {
  const migrations = await readD1Migrations('backend/migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        remoteBindings: false,
        miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
      }),
    ],
    test: {
      include: ['backend/test/**/*.test.ts'],
      setupFiles: ['backend/test/helpers/setup.ts'],
    },
  };
});
