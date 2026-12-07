import { formatRecoveryKey } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { keyGroups, normaliseGroup, pickGroups } from './recovery.ts';

describe('vérification de la clé de récupération', () => {
  it('découpe la clé en 13 groupes de 4, sans le symbole de contrôle seul', () => {
    const groups = keyGroups(formatRecoveryKey(new Uint8Array(32).fill(7)));
    expect(groups).toHaveLength(13);
    for (const g of groups) expect(g).toMatch(/^[0-9A-Z]{4}$/);
  });

  it('tire trois groupes distincts et triés', () => {
    for (let i = 0; i < 50; i++) {
      const picked = pickGroups(13);
      expect(picked).toHaveLength(3);
      expect(new Set(picked).size).toBe(3);
      expect([...picked].sort((a, b) => a - b)).toEqual(picked);
      for (const n of picked) expect(n).toBeGreaterThanOrEqual(0);
      for (const n of picked) expect(n).toBeLessThan(13);
    }
    expect(pickGroups(3)).toEqual([0, 1, 2]);
  });

  it('lit un groupe recopié avec indulgence', () => {
    expect(normaliseGroup(' a1 ol ')).toBe('A101');
  });
});
