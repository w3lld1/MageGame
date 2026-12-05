import { describe, expect, it } from 'vitest';
import { PRESETS, buildLink, decodeBuild } from '../src/rules/spell.ts';

describe('build link', () => {
  it('points at the game page with only the build code, and the code opens the same build', () => {
    for (const b of PRESETS) {
      const link = new URL(buildLink('https://w3lld1.github.io/MageGame/?room=abcd#x', b));
      expect(link.origin + link.pathname).toBe('https://w3lld1.github.io/MageGame/');
      expect([...link.searchParams.keys()]).toEqual(['build']);
      expect(link.hash).toBe('');
      const back = decodeBuild(link.searchParams.get('build')!, b.name);
      expect(back).toEqual(b);
    }
  });

  it('a link with a broken code opens nothing', () => {
    const code = new URL(buildLink('https://x.test/g/', PRESETS[0])).searchParams.get('build')!;
    expect(decodeBuild(`${code.slice(0, 8)}!`)).toBeNull();
    expect(decodeBuild('')).toBeNull();
  });
});
