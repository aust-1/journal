import { isPasswordLongEnough, PASSWORD_MIN_LENGTH } from '@journal/core';
import type { ZxcvbnFactory } from '@zxcvbn-ts/core';

// Exigence de mot de passe (décision 9) : 12 caractères minimum et score zxcvbn ≥ 3. Les
// dictionnaires (~1,5 Mio) ne sont chargés qu'à l'étape du mot de passe.

export const MIN_SCORE = 3;

export interface PasswordVerdict {
  readonly ok: boolean;
  /** 0 à 4 ; 0 tant que la longueur minimale n'est pas atteinte. */
  readonly score: number;
  readonly message: string;
}

let factory: Promise<ZxcvbnFactory> | null = null;

function load(): Promise<ZxcvbnFactory> {
  factory ??= Promise.all([
    import('@zxcvbn-ts/core'),
    import('@zxcvbn-ts/language-common'),
    import('@zxcvbn-ts/language-fr'),
  ]).then(
    ([core, common, fr]) =>
      new core.ZxcvbnFactory({
        translations: fr.translations,
        graphs: common.adjacencyGraphs,
        dictionary: { ...common.dictionary, ...fr.dictionary },
      }),
  );
  return factory;
}

/** `context` : mots que le mot de passe ne doit pas reprendre (identifiant, nom de l'app). */
export async function judgePassword(
  password: string,
  context: readonly string[],
): Promise<PasswordVerdict> {
  if (!isPasswordLongEnough(password)) {
    return { ok: false, score: 0, message: `${PASSWORD_MIN_LENGTH} caractères minimum` };
  }
  const result = (await load()).check(password, ['journal', ...context]);
  if (result.score >= MIN_SCORE) return { ok: true, score: result.score, message: 'solide' };
  const warning = result.feedback.warning;
  return {
    ok: false,
    score: result.score,
    message: warning === null || warning === '' ? 'trop facile à deviner' : warning,
  };
}
