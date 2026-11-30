import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration hooks register real tenants against PostgreSQL; 10s is
    // too tight on a loaded machine and produces false failures.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
