import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as z from "zod/v4";

const positiveInteger = z.number().int().positive();

export const databaseConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  displayName: z.string().min(1),
  description: z.string().min(1).optional(),
  aliases: z.array(z.string().min(1)).default([]),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(5432),
  database: z.string().min(1),
  userEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/),
  passwordEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/),
  sslMode: z.enum(["disable", "require", "verify-full"]).default("disable"),
  sslCaEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/).optional(),
  enabled: z.boolean().default(true),
  maxPoolSize: positiveInteger.optional(),
  statementTimeoutMs: positiveInteger.optional(),
});

export const catalogSchema = z.object({
  defaults: z
    .object({
      maxPoolSize: positiveInteger.max(10).default(2),
      idleTimeoutMs: positiveInteger.default(30_000),
      connectionTimeoutMs: positiveInteger.default(5_000),
      statementTimeoutMs: positiveInteger.default(15_000),
      maxRows: positiveInteger.max(10_000).default(500),
      maxResponseBytes: positiveInteger.max(5_242_880).default(262_144),
      maxCellChars: positiveInteger.max(100_000).default(1_000),
    })
    .default({
      maxPoolSize: 2,
      idleTimeoutMs: 30_000,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 15_000,
      maxRows: 500,
      maxResponseBytes: 262_144,
      maxCellChars: 1_000,
    }),
  databases: z.array(databaseConfigSchema).min(1),
});

export type DatabaseConfig = z.infer<typeof databaseConfigSchema>;
export type DatabaseCatalog = z.infer<typeof catalogSchema>;

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const parentDirectory = path.resolve(moduleDirectory, "..");
export const projectRoot = existsSync(path.join(parentDirectory, "package.json"))
  ? parentDirectory
  : path.resolve(parentDirectory, "..");

export function normalizeDatabaseName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .replace(/[\s_]+/g, "-");
}

export class DatabaseRegistry {
  readonly catalog: DatabaseCatalog;
  readonly enabledDatabases: DatabaseConfig[];
  readonly #byName = new Map<string, DatabaseConfig>();

  constructor(input: unknown) {
    this.catalog = catalogSchema.parse(input);
    this.enabledDatabases = this.catalog.databases.filter((database) => database.enabled);

    for (const database of this.enabledDatabases) {
      const names = [database.id, database.displayName, database.database, ...database.aliases];
      for (const name of names) {
        const normalized = normalizeDatabaseName(name);
        const existing = this.#byName.get(normalized);
        if (existing && existing.id !== database.id) {
          throw new Error(
            `O nome ou alias "${name}" está associado aos bancos "${existing.id}" e "${database.id}".`,
          );
        }
        this.#byName.set(normalized, database);
      }
    }

    if (this.enabledDatabases.length === 0) {
      throw new Error("O catálogo não possui bancos habilitados.");
    }
  }

  resolve(input: string): DatabaseConfig {
    const normalized = normalizeDatabaseName(input);
    const exact = this.#byName.get(normalized);
    if (exact) return exact;

    const suggestions = this.enabledDatabases
      .filter((database) => {
        const candidateNames = [database.id, database.displayName, database.database, ...database.aliases];
        return candidateNames.some((name) => {
          const candidate = normalizeDatabaseName(name);
          return candidate.includes(normalized) || normalized.includes(candidate);
        });
      })
      .slice(0, 5)
      .map((database) => database.id);

    const suffix = suggestions.length > 0 ? ` Talvez você quisesse: ${suggestions.join(", ")}.` : "";
    throw new Error(`Banco "${input}" não encontrado no catálogo.${suffix}`);
  }

  publicList(): Array<{
    id: string;
    displayName: string;
    description?: string;
    aliases: string[];
  }> {
    return this.enabledDatabases.map(({ id, displayName, description, aliases }) => ({
      id,
      displayName,
      ...(description ? { description } : {}),
      aliases,
    }));
  }
}

export function loadEnvironmentFile(filePath: string): void {
  if (!existsSync(filePath)) return;

  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    const key = match[1];
    let value = match[2] ?? "";
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }

    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

export function loadRegistry(catalogPath?: string): DatabaseRegistry {
  const resolvedCatalogPath = path.resolve(
    catalogPath ?? process.env.DATABASE_CATALOG_PATH ?? path.join(projectRoot, "config", "databases.json"),
  );
  const envPath = path.resolve(process.env.DATABASE_ENV_FILE ?? path.join(projectRoot, ".env"));
  loadEnvironmentFile(envPath);

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolvedCatalogPath, "utf8"));
  } catch (error) {
    throw new Error(`Não foi possível carregar o catálogo em ${resolvedCatalogPath}.`, { cause: error });
  }
  return new DatabaseRegistry(parsed);
}
