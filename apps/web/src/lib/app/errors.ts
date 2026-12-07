import { UnwrapError } from '@journal/core';
import { ApiError, NetworkError } from '#lib/data/api.ts';

// Messages d'erreur des écrans de compte : courts, sans jargon, sans révéler lequel de
// l'identifiant, du mot de passe ou du code est faux (le serveur ne le dit pas non plus).

export function describeError(err: unknown): string {
  if (err instanceof NetworkError) return 'Serveur injoignable. Vérifie la connexion et réessaie.';
  if (err instanceof UnwrapError) return 'Mot de passe incorrect.';
  if (!(err instanceof ApiError)) return 'Erreur inattendue. Réessaie.';
  switch (err.code) {
    case 'invalid_credentials':
      return 'Identifiant, mot de passe ou code incorrect.';
    case 'invalid_invite':
      return 'Invitation invalide ou expirée. Demandes-en une nouvelle.';
    case 'not_found':
      return 'Le compte existe déjà : connecte-toi.';
    case 'too_many_attempts':
      return err.retryAfter === null
        ? 'Trop de tentatives. Réessaie plus tard.'
        : `Trop de tentatives. Réessaie dans ${waitText(err.retryAfter)}.`;
    default:
      return 'Le serveur a refusé la demande. Réessaie.';
  }
}

function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
