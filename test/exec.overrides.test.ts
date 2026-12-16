import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NATIVES } from '../src/exec/index.ts';
import { root } from './helpers.ts';

describe('overrides', () => {
  it('are all listed in overrides.md, with nothing else listed', () => {
    const doc = readFileSync(join(root, 'src', 'exec', 'overrides.md'), 'utf8');
    const listed = [...doc.matchAll(/^\| `([^`]+)`\s*\|/gm)].map((m) => m[1]).sort();
    const real = [...NATIVES]
      .filter(([, e]) => e.override)
      .map(([k]) => k)
      .sort();
    expect(real).toEqual(listed);
    for (const [, e] of NATIVES) if (e.override) expect(e.override.length).toBeGreaterThan(10);
  });
});
