import { describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/passwords.ts';
import { SessionStore } from '../src/auth/sessions.ts';
import { UserRepository } from '../src/auth/users.ts';
import { runCli } from '../src/cli.ts';
import { openDatabase } from '../src/persistence/db.ts';
import path from 'node:path';
import { tempDataDir } from './helpers.ts';

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, out, err };
}

describe('cli', () => {
  it('resets a password, prints it once and ends all sessions', async () => {
    const dir = tempDataDir();
    const db = openDatabase(path.join(dir, 'companion.db'));
    const users = new UserRepository(db);
    const user = users.create('admin', 'scrypt$invalid', 'admin');
    const sessions = new SessionStore(db, 3600_000);
    const { id } = sessions.create(user.id);
    db.close();

    const c = capture();
    expect(await runCli(['reset-password', 'admin'], dir, c.io)).toBe(0);
    const password = /New password for admin: (\S+)/.exec(c.out.join('\n'))?.[1];
    expect(password).toMatch(/^[\w-]{20}$/);

    const db2 = openDatabase(path.join(dir, 'companion.db'));
    expect(
      await verifyPassword(
        password!,
        new UserRepository(db2).findByUsername('admin')!.passwordHash,
      ),
    ).toBe(true);
    expect(new SessionStore(db2, 3600_000).get(id)).toBeUndefined();
    db2.close();
  });

  it('lists users and reports unknown users and bad usage', async () => {
    const dir = tempDataDir();
    let c = capture();
    expect(await runCli(['list-users'], dir, c.io)).toBe(0);
    expect(c.out[0]).toMatch(/No users yet/);
    c = capture();
    expect(await runCli(['reset-password', 'ghost'], dir, c.io)).toBe(1);
    c = capture();
    expect(await runCli(['drop-database'], dir, c.io)).toBe(64);
    expect(c.err[0]).toMatch(/Usage/);
  });
});
