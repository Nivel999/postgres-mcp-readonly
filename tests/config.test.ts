import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseRegistry, normalizeDatabaseName } from "../src/config.js";

const baseCatalog = {
  defaults: {},
  databases: [
    {
      id: "financeiro-prod",
      displayName: "Financeiro Produção",
      aliases: ["fin", "financeiro"],
      host: "localhost",
      port: 5432,
      database: "financeiro_prod",
      userEnv: "PG_FIN_USER",
      passwordEnv: "PG_FIN_PASSWORD",
      sslMode: "disable",
      enabled: true,
    },
  ],
};

test("normaliza acentos, caixa e espaços", () => {
  assert.equal(normalizeDatabaseName("  Financeiro Produção  "), "financeiro-producao");
});

test("resolve banco por id, nome físico e alias", () => {
  const registry = new DatabaseRegistry(baseCatalog);
  assert.equal(registry.resolve("FIN").id, "financeiro-prod");
  assert.equal(registry.resolve("Financeiro Produção").id, "financeiro-prod");
  assert.equal(registry.resolve("financeiro_prod").id, "financeiro-prod");
});

test("recusa aliases ambíguos", () => {
  const ambiguous = structuredClone(baseCatalog);
  ambiguous.databases.push({
    ...ambiguous.databases[0]!,
    id: "financeiro-hml",
    displayName: "Financeiro Homologação",
    database: "financeiro_hml",
  });
  assert.throws(() => new DatabaseRegistry(ambiguous), /associado aos bancos/);
});
