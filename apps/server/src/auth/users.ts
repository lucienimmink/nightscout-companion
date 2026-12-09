import { randomUUID } from 'node:crypto';
import type { Role } from '@nsc/contracts';
import type { Db } from '../persistence/db.ts';

export interface User {
  id: string;
  username: string;
  role: Role;
  passwordHash: string;
}

interface UserRow {
  id: string;
  username: string;
  role: Role;
  password_hash: string;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  username: r.username,
  role: r.role,
  passwordHash: r.password_hash,
});

export class UserRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  findByUsername(username: string): User | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
      UserRow | undefined;
    return row && toUser(row);
  }

  findById(id: string): User | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row && toUser(row);
  }

  updatePassword(id: string, passwordHash: string): void {
    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, new Date().toISOString(), id);
  }

  list(): { username: string; role: Role }[] {
    return this.db.prepare('SELECT username, role FROM users ORDER BY created_at').all() as {
      username: string;
      role: Role;
    }[];
  }

  create(username: string, passwordHash: string, role: Role): User {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, username, passwordHash, role, now, now);
    return { id, username, role, passwordHash };
  }
}
