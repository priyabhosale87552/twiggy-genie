import type { Pool, PoolClient, QueryResultRow } from "pg";
import {
  EmailAlreadyInUseError,
  type AuthProfile,
  type AuthStore,
  type AuthTransaction,
  type AuthUser,
  type StoredAuthProfile,
  type StoredToken,
} from "./auth.js";
import type { Diet } from "../domain/safety.js";

interface UserRow extends QueryResultRow {
  id: string;
  email: string;
  password_hash: string;
}

interface ProfileRow extends QueryResultRow {
  address: string | null;
  city: string;
  diet: string;
  allergens: string[];
  budget: number | null;
}

interface TokenRow extends QueryResultRow {
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

function mapProfile(row: ProfileRow): StoredAuthProfile {
  return {
    address: row.address,
    city: row.city,
    diet: row.diet as Diet,
    allergens: row.allergens,
    budget: row.budget,
  };
}

class PostgresAuthTransaction implements AuthTransaction {
  constructor(private readonly client: PoolClient) {}

  async createUser(email: string | null, passwordHash: string | null): Promise<string> {
    try {
      const result = await this.client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash)
         VALUES ($1, $2)
         RETURNING id`,
        [email, passwordHash],
      );
      const userId = result.rows[0]?.id;
      if (!userId) {
        throw new Error("Unable to create user.");
      }
      return userId;
    } catch (error) {
      if (
        email !== null &&
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      ) {
        throw new EmailAlreadyInUseError();
      }
      throw error;
    }
  }

  async createProfile(userId: string, profile: AuthProfile): Promise<void> {
    await this.client.query(
      `INSERT INTO profiles
         (user_id, address, city, diet, allergens, default_budget)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        profile.address,
        profile.city,
        profile.diet,
        profile.allergens,
        profile.budget,
      ],
    );
  }

  async getProfile(userId: string, forUpdate = false): Promise<StoredAuthProfile | null> {
    const result = await this.client.query<ProfileRow>(
      `SELECT address, city, diet, allergens, default_budget AS budget
       FROM profiles
       WHERE user_id = $1${forUpdate ? " FOR UPDATE" : ""}`,
      [userId],
    );
    const row = result.rows[0];
    return row ? mapProfile(row) : null;
  }

  async updateProfile(userId: string, profile: AuthProfile): Promise<void> {
    await this.client.query(
      `UPDATE profiles
       SET address = $2, city = $3, diet = $4, allergens = $5,
           default_budget = $6, updated_at = now()
       WHERE user_id = $1`,
      [
        userId,
        profile.address,
        profile.city,
        profile.diet,
        profile.allergens,
        profile.budget,
      ],
    );
  }

  async createToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.client.query(
      `INSERT INTO tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [userId, tokenHash, expiresAt],
    );
  }
}

export class PostgresAuthStore implements AuthStore {
  constructor(private readonly pool: Pool) {}

  async transaction<T>(work: (transaction: AuthTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(new PostgresAuthTransaction(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getUserByEmail(email: string): Promise<AuthUser | null> {
    const result = await this.pool.query<UserRow>(
      "SELECT id, email, password_hash FROM users WHERE email = $1",
      [email],
    );
    const row = result.rows[0];
    return row
      ? { id: row.id, email: row.email, passwordHash: row.password_hash }
      : null;
  }

  async getProfile(userId: string): Promise<StoredAuthProfile | null> {
    const result = await this.pool.query<ProfileRow>(
      `SELECT address, city, diet, allergens, default_budget AS budget
       FROM profiles
       WHERE user_id = $1`,
      [userId],
    );
    const row = result.rows[0];
    return row ? mapProfile(row) : null;
  }

  async getTokenByHash(tokenHash: string): Promise<StoredToken | null> {
    const result = await this.pool.query<TokenRow>(
      `SELECT user_id, expires_at, revoked_at
       FROM tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );
    const row = result.rows[0];
    return row
      ? { userId: row.user_id, expiresAt: row.expires_at, revokedAt: row.revoked_at }
      : null;
  }

  async revokeTokenByHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE tokens
       SET revoked_at = $2
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2
       RETURNING token_hash`,
      [tokenHash, revokedAt],
    );
    return result.rowCount === 1;
  }
}
