import { UnwrapError } from '@journal/core';
import { ApiError, NetworkError } from '#lib/data/api.ts';

// Messages d'erreur des écrans de compte : courts, sans jargon, sans révéler lequel de
// l'identifiant, du mot de passe ou du code est faux (le serveur ne le dit pas non plus).

export function describeError(err: unknown): string {
  if (err instanceof NetworkError)
    return 'Serveur injoignable. Vérifier la connexion, puis réessayer.';
  if (err instanceof UnwrapError) return 'Mot de passe incorrect.';
  if (!(err instanceof ApiError)) return 'Erreur inattendue. Réessayer.';
  switch (err.code) {
    case 'invalid_credentials':
      return 'Identifiant, mot de passe ou code incorrect.';
    case 'invalid_invite':
      return 'Invitation invalide ou expirée : en demander une nouvelle.';
    case 'not_found':
      return 'Le compte existe déjà : se connecter.';
    case 'too_many_attempts':
      return err.retryAfter === null
        ? 'Trop de tentatives. Réessayer plus tard.'
        : `Trop de tentatives. Réessayer dans ${waitText(err.retryAfter)}.`;
    default:
      return 'Le serveur refuse la demande. Réessayer.';
  }
}

function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
