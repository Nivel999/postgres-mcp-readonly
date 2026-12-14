import { readFileSync } from "node:fs";

import pg, { type PoolClient, type QueryResult, type QueryResultRow } from "pg";

import type { DatabaseConfig } from "./config.js";
import { DatabaseRegistry } from "./config.js";
import { assertSafeRole, forbiddenPredefinedRoles, roleCheckSql, type RoleInfo } from "./role-guard.js";

const { Pool } = pg;

export class PoolManager {
  readonly #registry: DatabaseRegistry;
  readonly #pools = new Map<string, pg.Pool>();
  // Só guarda aprovações: uma recusa é checada de novo na próxima chamada.
  readonly #verifiedRoles = new Set<string>();

  constructor(registry: DatabaseRegistry) {
    this.#registry = registry;
  }

  get registry(): DatabaseRegistry {
    return this.#registry;
  }

  #credentials(database: DatabaseConfig): { user: string; password: string } {
    const user = process.env[database.userEnv];
    const password = process.env[database.passwordEnv];
    const missing = [!user ? database.userEnv : undefined, !password ? database.passwordEnv : undefined].filter(
      Boolean,
    );
    if (missing.length > 0) {
      throw new Error(`Credenciais ausentes para "${database.id}": defina ${missing.join(" e ")}.`);
    }
    return { user: user as string, password: password as string };
  }

  #ssl(database: DatabaseConfig): false | { rejectUnauthorized: boolean; ca?: string } {
    if (database.sslMode === "disable") return false;
    if (database.sslMode === "require") return { rejectUnauthorized: false };

    const ca = database.sslCaEnv ? process.env[database.sslCaEnv] : undefined;
    if (!ca) {
      throw new Error(
        `O banco "${database.id}" usa verify-full, mas a CA não foi fornecida em ${database.sslCaEnv ?? "sslCaEnv"}.`,
      );
    }
    const caContents = ca.includes("BEGIN CERTIFICATE") ? ca : readFileSync(ca, "utf8");
    return { rejectUnauthorized: true, ca: caContents };
  }

  getPool(databaseInput: string): { database: DatabaseConfig; pool: pg.Pool } {
    const database = this.#registry.resolve(databaseInput);
    const existing = this.#pools.get(database.id);
    if (existing) return { database, pool: existing };

    const credentials = this.#credentials(database);
    const defaults = this.#registry.catalog.defaults;
    const pool = new Pool({
      host: database.host,
      port: database.port,
      database: database.database,
      user: credentials.user,
      password: credentials.password,
      ssl: this.#ssl(database),
      max: database.maxPoolSize ?? defaults.maxPoolSize,
      idleTimeoutMillis: defaults.idleTimeoutMs,
      connectionTimeoutMillis: defaults.connectionTimeoutMs,
      application_name: "mcp-postgres-router",
    });
    pool.on("error", (error) => {
      console.error(`[postgres-router] Erro em conexão ociosa do banco ${database.id}: ${error.message}`);
    });
    this.#pools.set(database.id, pool);
    return { database, pool };
  }

  async withReadOnlyClient<T>(
    databaseInput: string,
    operation: (client: PoolClient, database: DatabaseConfig) => Promise<T>,
  ): Promise<T> {
    const { database, pool } = this.getPool(databaseInput);
    const client = await pool.connect();
    const timeout = database.statementTimeoutMs ?? this.#registry.catalog.defaults.statementTimeoutMs;
    try {
      await client.query("BEGIN TRANSACTION READ ONLY");
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(timeout)}`);
      if (!this.#verifiedRoles.has(database.id)) {
        const roleResult = await client.query<RoleInfo>(roleCheckSql, [[...forbiddenPredefinedRoles]]);
        assertSafeRole(database.id, roleResult.rows[0]);
        this.#verifiedRoles.add(database.id);
      }
      const result = await operation(client, database);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original database error.
      }
      throw error;
    } finally {
      // set_config(..., false), SET ROLE e advisory locks valem para a sessão,
      // não para a transação: sem a limpeza, passariam para a próxima chamada
      // que pegasse esta conexão do pool. Se a limpeza falhar, a conexão é
      // descartada em vez de voltar ao pool.
      let discardError: Error | undefined;
      try {
        await client.query("DISCARD ALL");
      } catch (error) {
        discardError = error instanceof Error ? error : new Error(String(error));
      }
      client.release(discardError ?? false);
    }
  }

  async query<Row extends QueryResultRow = QueryResultRow>(
    databaseInput: string,
    text: string,
    values: unknown[] = [],
  ): Promise<QueryResult<Row>> {
    return this.withReadOnlyClient(databaseInput, (client) => client.query<Row>(text, values));
  }

  async close(): Promise<void> {
    await Promise.all([...this.#pools.values()].map((pool) => pool.end()));
    this.#pools.clear();
    this.#verifiedRoles.clear();
  }
}
