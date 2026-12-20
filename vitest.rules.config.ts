import { defineConfig } from 'vitest/config';

// Firestore security rules tests. They need the Firestore emulator, so they
// run separately from `npm test`:  npm run test:rules
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/firestore-rules/**/*.test.ts'],
    testTimeout: 15000,
    hookTimeout: 30000,
  },
});
