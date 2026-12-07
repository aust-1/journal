import { CommandError, createInvite, resetTotp } from './cli/commands.ts';
import { openDatabase } from './db/open.ts';

// node src/cli.ts <create-invite | reset-totp>, la base étant celle de DATABASE_PATH.

const USAGE = 'usage : cli <create-invite | reset-totp>';
const command = process.argv[2];
const { db, sqlite } = openDatabase(process.env['DATABASE_PATH'] ?? '/data/journal.db');

try {
  if (command === 'create-invite') {
    const { token, expiresAt } = createInvite(db, Date.now());
    console.log(
      `Jeton d'initialisation (usage unique, valable jusqu'à ${new Date(expiresAt).toISOString()}) :`,
    );
    console.log(token);
  } else if (command === 'reset-totp') {
    const { secret, uri } = resetTotp(db);
    console.log("Nouveau secret TOTP. Ajoute-le dans l'application d'authentification :");
    console.log(`  secret : ${secret}`);
    console.log(`  URI    : ${uri}`);
    console.log("L'ancien secret n'est plus accepté.");
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (err) {
  if (!(err instanceof CommandError)) throw err;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  sqlite.close();
}
