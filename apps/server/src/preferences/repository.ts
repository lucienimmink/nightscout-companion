import { PreferencesSchema, type PreferencesDto, type PreferencesResponse } from '@nsc/contracts';
import { transaction, type Db } from '../persistence/db.ts';

interface Row {
  data: string;
  revision: number;
  updated_at: string;
}

/**
 * Display preferences per user. One JSON document per user; every save replaces it and
 * increases the revision.
 */
export class PreferenceRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  get(userId: string): PreferencesResponse {
    const row = this.db
      .prepare('SELECT data, revision, updated_at FROM user_preferences WHERE user_id = ?')
      .get(userId) as Row | undefined;
    if (!row) return { preferences: null, revision: 0, updatedAt: null };
    let preferences: PreferencesDto | null = null;
    try {
      const parsed = PreferencesSchema.safeParse(JSON.parse(row.data));
      // A document that no longer matches the contract (e.g. after a downgrade) counts as unset.
      if (parsed.success) preferences = parsed.data;
    } catch {
      preferences = null;
    }
    return { preferences, revision: row.revision, updatedAt: row.updated_at };
  }

  save(userId: string, preferences: PreferencesDto): PreferencesResponse {
    const updatedAt = new Date().toISOString();
    return transaction(this.db, () => {
      const row = this.db
        .prepare(
          `INSERT INTO user_preferences (user_id, data, revision, updated_at) VALUES (?, ?, 1, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             data = excluded.data, revision = revision + 1, updated_at = excluded.updated_at
           RETURNING revision`,
        )
        .get(userId, JSON.stringify(preferences), updatedAt) as { revision: number };
      return { preferences, revision: row.revision, updatedAt };
    });
  }
}
