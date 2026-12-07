import { UnwrapError } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { ApiError, type ApiErrorCode, NetworkError } from '#lib/data/api.ts';
import { describeError } from './errors.ts';

const api = (code: ApiErrorCode, retryAfter: number | null = null): ApiError =>
  new ApiError(400, code, {}, retryAfter);

describe("messages d'erreur", () => {
  it.each([
    [new NetworkError('x'), 'Serveur injoignable. Vérifie la connexion et réessaie.'],
    [new UnwrapError('x'), 'Mot de passe incorrect.'],
    [new Error('x'), 'Erreur inattendue. Réessaie.'],
    [api('invalid_credentials'), 'Identifiant, mot de passe ou code incorrect.'],
    [api('invalid_invite'), 'Invitation invalide ou expirée. Demandes-en une nouvelle.'],
    [api('not_found'), 'Le compte existe déjà : connecte-toi.'],
    [api('too_many_attempts'), 'Trop de tentatives. Réessaie plus tard.'],
    [api('too_many_attempts', 30), 'Trop de tentatives. Réessaie dans 30 s.'],
    [api('too_many_attempts', 60), 'Trop de tentatives. Réessaie dans 1 minute.'],
    [api('too_many_attempts', 61), 'Trop de tentatives. Réessaie dans 2 minutes.'],
    [api('internal'), 'Le serveur a refusé la demande. Réessaie.'],
  ])('%s', (err, message) => {
    expect(describeError(err)).toBe(message);
  });
});
