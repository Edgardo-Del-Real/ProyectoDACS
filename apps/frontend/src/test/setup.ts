import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Globals are disabled in vite.config.ts, so Testing Library cannot register
// its automatic cleanup; unmount rendered trees after each test explicitly.
afterEach(() => {
  cleanup();
});
