import { randomBytes } from './bytes.ts';
import { KEY_LENGTH } from './kdf.ts';

// Clé de récupération : 32 octets aléatoires affichés une seule fois, en base32 de Crockford
// (sans I, L, O, U : rien à confondre en recopiant), par groupes de 4, suivis d'un symbole de
// contrôle modulo 37 qui détecte une faute de frappe avant tout appel au serveur.
//   52 symboles de données (260 bits, les 4 derniers nuls) + 1 symbole de contrôle.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECK_ALPHABET = `${ALPHABET}*~$=U`;
const DATA_SYMBOLS = 52;
const GROUP = 4;

export class RecoveryKeyError extends Error {
  override readonly name = 'RecoveryKeyError';
}

export const generateRecoveryKey = (): Uint8Array<ArrayBuffer> => randomBytes(KEY_LENGTH);

const toBigInt = (bytes: Uint8Array): bigint => bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);

const checkSymbol = (bytes: Uint8Array): string =>
  CHECK_ALPHABET.charAt(Number(toBigInt(bytes) % 37n));

export function formatRecoveryKey(bytes: Uint8Array): string {
  if (bytes.length !== KEY_LENGTH) throw new RecoveryKeyError('clé de 32 octets attendue');
  // 256 bits décalés de 4 : un multiple exact de 5 bits par symbole.
  let n = toBigInt(bytes) << 4n;
  let symbols = '';
  for (let i = 0; i < DATA_SYMBOLS; i++) {
    symbols = ALPHABET.charAt(Number(n & 31n)) + symbols;
    n >>= 5n;
  }
  symbols += checkSymbol(bytes);
  const groups: string[] = [];
  for (let i = 0; i < symbols.length; i += GROUP) groups.push(symbols.slice(i, i + GROUP));
  return groups.join('-');
}

/** Lit une clé recopiée : casse, espaces et tirets ignorés ; I et L lus 1, O lu 0. */
export function parseRecoveryKey(input: string): Uint8Array<ArrayBuffer> {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (s.length !== DATA_SYMBOLS + 1) {
    throw new RecoveryKeyError(`${DATA_SYMBOLS + 1} symboles attendus, ${s.length} lus`);
  }
  let n = 0n;
  for (const ch of s.slice(0, DATA_SYMBOLS)) {
    const v = ALPHABET.indexOf(ch);
    if (v === -1) throw new RecoveryKeyError(`symbole invalide : ${ch}`);
    n = (n << 5n) | BigInt(v);
  }
  if ((n & 15n) !== 0n) throw new RecoveryKeyError('clé de récupération invalide');
  n >>= 4n;
  const bytes = new Uint8Array(KEY_LENGTH);
  for (let i = KEY_LENGTH - 1; i >= 0; i--) {
    bytes[i] = Number(n & 255n);
    n >>= 8n;
  }
  if (checkSymbol(bytes) !== s.charAt(DATA_SYMBOLS)) {
    throw new RecoveryKeyError('faute de frappe : le symbole de contrôle ne correspond pas');
  }
  return bytes;
}
