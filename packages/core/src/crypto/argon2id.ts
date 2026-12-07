import sodium from 'libsodium-wrappers-sumo';
import type { Argon2idFn } from './kdf.ts';

// Argon2id par libsodium (WASM embarqué dans le module : aucun téléchargement). Exposé sous
// `@journal/core/argon2id` pour être importé à la demande : environ 800 Kio, utiles seulement
// au déverrouillage, à la création du compte et au changement de mot de passe.

export const argon2id: Argon2idFn = async (password, salt, params) => {
  await sodium.ready;
  // Copie dans un ArrayBuffer propre : la sortie de libsodium vit dans la mémoire du WASM.
  return new Uint8Array(
    sodium.crypto_pwhash(
      32,
      password,
      salt,
      params.t,
      params.mKib * 1024,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    ),
  );
};
