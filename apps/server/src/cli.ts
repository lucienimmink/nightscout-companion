/**
 * Maintenance CLI. Works directly on the database and needs no encryption key, so it can
 * be used to regain access:
 *
 *   docker compose exec companion node server/dist/cli.js list-users
 *   docker compose exec companion node server/dist/cli.js reset-password <username>
 *
 * reset-password sets a new random password, prints it once, and ends all sessions of that
 * user (open streams close at the next heartbeat).
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { hashPassword } from './auth/passwords.ts';
import { SessionStore } from './auth/sessions.ts';
import { UserRepository } from './auth/users.ts';
import { openDatabase } from './persistence/db.ts';

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = `Usage:
  cli list-users
  cli reset-password <username>

Uses NSC_DATA_DIR (default ./data) to find companion.db.`;

export async function runCli(args: string[], dataDir: string, io: CliIo): Promise<number> {
  const [command, username] = args;
  if (command !== 'list-users' && command !== 'reset-password') {
    io.err(USAGE);
    return 64;
  }
  const db = openDatabase(path.join(path.resolve(dataDir), 'companion.db'));
  try {
    const users = new UserRepository(db);
    if (command === 'list-users') {
      const list = users.list();
      if (list.length === 0) io.out('No users yet. Use the setup token from the server log.');
      for (const u of list) io.out(`${u.username}\t${u.role}`);
      return 0;
    }
    if (!username) {
      io.err(USAGE);
      return 64;
    }
    const user = users.findByUsername(username);
    if (!user) {
      io.err(`No user "${username}". Use list-users to see existing users.`);
      return 1;
    }
    const password = randomBytes(15).toString('base64url');
    users.updatePassword(user.id, await hashPassword(password));
    const ended = new SessionStore(db, 0).deleteForUser(user.id);
    io.out(`New password for ${user.username}: ${password}`);
    io.out(`Ended ${ended.length} session(s). Change this password in Settings after signing in.`);
    return 0;
  } finally {
    db.close();
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  runCli(process.argv.slice(2), process.env.NSC_DATA_DIR ?? './data', {
    out: (l) => process.stdout.write(`${l}\n`),
    err: (l) => process.stderr.write(`${l}\n`),
  }).then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
