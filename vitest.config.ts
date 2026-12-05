import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside workerd (the Workers runtime), not Node.
export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: { compatibilityDate: '2026-12-01' },
    }),
  ],
  test: {
    include: ['backend/test/**/*.test.ts'],
  },
});
