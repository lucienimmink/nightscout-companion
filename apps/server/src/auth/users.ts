import { randomUUID } from 'node:crypto';
import type { Role, User as UserDto } from '@nsc/contracts';
import { AppError } from '../errors.ts';
import { transaction, type Db } from '../persistence/db.ts';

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
  created_at: string;
  updated_at: string;
}

const toDto = (r: UserRow): UserDto => ({
  id: r.id,
  username: r.username,
  role: r.role,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const usernameTaken = () =>
  new AppError(409, 'username_taken', 'This username is already in use', [
    { path: 'username', message: 'Already in use' },
  ]);
const lastAdmin = () =>
  new AppError(409, 'last_admin', 'There must always be at least one administrator');

/** SQLite reports a UNIQUE violation (usernames are unique, case-insensitively). */
const isUniqueViolation = (err: unknown) =>
  err instanceof Error && /UNIQUE constraint failed: users\.username/.test(err.message);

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
    try {
      this.db
        .prepare(
          'INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(id, username, passwordHash, role, now, now);
    } catch (err) {
      if (isUniqueViolation(err)) throw usernameTaken();
      throw err;
    }
    return { id, username, role, passwordHash };
  }

  /** All users, for administrators. Never includes password hashes. */
  listAll(): UserDto[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at').all();
    return (rows as unknown as UserRow[]).map(toDto);
  }

  getDto(id: string): UserDto | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row && toDto(row);
  }

  private adminCount(): number {
    return (
      this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as {
        n: number;
      }
    ).n;
  }

  /**
   * Changes username, role and/or password hash. Refuses to leave no administrator; the check
   * and the change happen in one transaction.
   */
  update(
    id: string,
    patch: { username?: string | undefined; role?: Role | undefined; passwordHash?: string },
  ): UserDto | undefined {
    return transaction(this.db, () => {
      const current = this.findById(id);
      if (!current) return undefined;
      if (current.role === 'admin' && patch.role === 'viewer' && this.adminCount() <= 1) {
        throw lastAdmin();
      }
      try {
        this.db
          .prepare(
            'UPDATE users SET username = ?, role = ?, password_hash = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            patch.username ?? current.username,
            patch.role ?? current.role,
            patch.passwordHash ?? current.passwordHash,
            new Date().toISOString(),
            id,
          );
      } catch (err) {
        if (isUniqueViolation(err)) throw usernameTaken();
        throw err;
      }
      return this.getDto(id);
    });
  }

  /**
   * Deletes a user with their sessions, passkeys, device tokens and preferences (foreign keys
   * cascade). Refuses to delete the last administrator.
   */
  delete(id: string): boolean {
    return transaction(this.db, () => {
      const current = this.findById(id);
      if (!current) return false;
      if (current.role === 'admin' && this.adminCount() <= 1) throw lastAdmin();
      this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
      return true;
    });
  }
}
