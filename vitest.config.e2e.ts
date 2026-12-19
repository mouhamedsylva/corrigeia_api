import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    setupFiles: ['./test/setup-env.ts'],
    // Each e2e file boots its own in-memory PostgreSQL (PGlite) instance.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
