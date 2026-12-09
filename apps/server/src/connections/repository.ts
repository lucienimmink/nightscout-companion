import { randomUUID } from 'node:crypto';
import type { AuthType, Connection } from '@nsc/contracts';
import { transaction, type Db } from '../persistence/db.ts';
import type { SecretStore } from '../persistence/secrets.ts';

export interface ConnectionRecord {
  id: string;
  name: string;
  baseUrl: string;
  authType: AuthType;
  secretRef: string | null;
  enabled: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  name: string;
  base_url: string;
  auth_type: AuthType;
  secret_ref: string | null;
  enabled: number;
  active: number;
  created_at: string;
  updated_at: string;
}

const toRecord = (r: Row): ConnectionRecord => ({
  id: r.id,
  name: r.name,
  baseUrl: r.base_url,
  authType: r.auth_type,
  secretRef: r.secret_ref,
  enabled: r.enabled === 1,
  active: r.active === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Public DTO: the secret itself is never part of it. */
export const toDto = (c: ConnectionRecord): Connection => ({
  id: c.id,
  name: c.name,
  baseUrl: c.baseUrl,
  authType: c.authType,
  hasSecret: c.secretRef !== null,
  enabled: c.enabled,
  active: c.active,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export class ConnectionRepository {
  private readonly db: Db;
  private readonly secrets: SecretStore;

  constructor(db: Db, secrets: SecretStore) {
    this.db = db;
    this.secrets = secrets;
  }

  list(): ConnectionRecord[] {
    return (
      this.db.prepare('SELECT * FROM connections ORDER BY created_at').all() as unknown as Row[]
    ).map(toRecord);
  }

  get(id: string): ConnectionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as
      Row | undefined;
    return row && toRecord(row);
  }

  getActive(): ConnectionRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM connections WHERE active = 1 AND enabled = 1')
      .get() as Row | undefined;
    return row && toRecord(row);
  }

  readSecret(c: ConnectionRecord): string | undefined {
    return c.secretRef ? this.secrets.read(c.secretRef) : undefined;
  }

  create(input: {
    name: string;
    baseUrl: string;
    authType: AuthType;
    secret?: string | undefined;
  }): ConnectionRecord {
    return transaction(this.db, () => {
      const id = randomUUID();
      const now = new Date().toISOString();
      const secretRef =
        input.authType !== 'none' && input.secret ? this.secrets.create(input.secret) : null;
      this.db
        .prepare(
          `INSERT INTO connections (id, name, base_url, auth_type, secret_ref, enabled, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        )
        .run(id, input.name, input.baseUrl, input.authType, secretRef, now, now);
      return this.get(id)!;
    });
  }

  update(
    id: string,
    patch: {
      name?: string;
      baseUrl?: string;
      authType?: AuthType;
      secret?: string;
      enabled?: boolean;
    },
  ): ConnectionRecord | undefined {
    return transaction(this.db, () => {
      const current = this.get(id);
      if (!current) return undefined;
      const authType = patch.authType ?? current.authType;
      let secretRef = current.secretRef;
      const dropSecret = authType === 'none' || patch.secret !== undefined;
      if (dropSecret && secretRef) {
        this.db.prepare('UPDATE connections SET secret_ref = NULL WHERE id = ?').run(id);
        this.secrets.delete(secretRef);
        secretRef = null;
      }
      if (authType !== 'none' && patch.secret !== undefined)
        secretRef = this.secrets.create(patch.secret);
      const enabled = patch.enabled ?? current.enabled;
      this.db
        .prepare(
          `UPDATE connections SET name = ?, base_url = ?, auth_type = ?, secret_ref = ?, enabled = ?,
           active = CASE WHEN ? = 0 THEN 0 ELSE active END, updated_at = ? WHERE id = ?`,
        )
        .run(
          patch.name ?? current.name,
          patch.baseUrl ?? current.baseUrl,
          authType,
          secretRef,
          enabled ? 1 : 0,
          enabled ? 1 : 0,
          new Date().toISOString(),
          id,
        );
      return this.get(id);
    });
  }

  delete(id: string): boolean {
    return transaction(this.db, () => {
      const current = this.get(id);
      if (!current) return false;
      this.db.prepare('DELETE FROM connections WHERE id = ?').run(id);
      if (current.secretRef) this.secrets.delete(current.secretRef);
      return true;
    });
  }

  activate(id: string): ConnectionRecord | undefined {
    return transaction(this.db, () => {
      const target = this.get(id);
      if (!target) return undefined;
      const now = new Date().toISOString();
      this.db
        .prepare('UPDATE connections SET active = 0, updated_at = ? WHERE active = 1')
        .run(now);
      this.db
        .prepare('UPDATE connections SET active = 1, enabled = 1, updated_at = ? WHERE id = ?')
        .run(now, id);
      return this.get(id);
    });
  }
}
