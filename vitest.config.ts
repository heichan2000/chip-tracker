import { defineConfig } from 'vitest/config';

// Day boundaries (Check-In sessions, export file dates) follow the local zone, so results
// must not depend on the machine. The v2 view fixtures were captured in this zone, and a
// non-UTC zone keeps the local-date tests meaningful on CI.
process.env.TZ = 'America/Los_Angeles';

export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
