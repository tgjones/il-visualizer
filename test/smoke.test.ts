import { expect, test } from 'vitest';
import { version } from '../src/index.ts';

test('smoke', () => {
  expect(version).toBe('0.1.0');
});
