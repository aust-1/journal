import { describe, expect, it } from 'vitest';
import { judgePassword } from './password.ts';

describe('exigence de mot de passe', () => {
  it('refuse sous 12 caractères sans charger les dictionnaires', async () => {
    expect(await judgePassword('court', [])).toEqual({
      ok: false,
      score: 0,
      message: '12 caractères minimum',
    });
  });

  it('refuse un mot de passe long mais prévisible, en expliquant pourquoi', async () => {
    const verdict = await judgePassword('motdepasse123', []);
    expect(verdict.ok).toBe(false);
    expect(verdict.score).toBeLessThan(3);
    expect(verdict.message).not.toBe('');
  });

  it("refuse un mot de passe qui reprend l'identifiant", async () => {
    expect((await judgePassword('eliott-eliott-eliott', ['eliott'])).ok).toBe(false);
  });

  it("refuse sans avertissement précis quand zxcvbn n'en donne pas", async () => {
    const verdict = await judgePassword('azertyuiopqs', []);
    expect(verdict.ok).toBe(false);
  });

  it('accepte une phrase de passe', async () => {
    expect(await judgePassword('cheval agrafe batterie correcte', [])).toMatchObject({
      ok: true,
      message: 'solide',
    });
  });
});
