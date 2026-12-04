import assert from "node:assert/strict";
import test from "node:test";

import { guardReadOnlyQuery } from "../src/query-guard.js";

test("aceita SELECT e remove ponto e vírgula final", () => {
  assert.deepEqual(guardReadOnlyQuery(" SELECT 1; "), { sql: "SELECT 1", firstKeyword: "select" });
});

test("ignora ponto e vírgula dentro de string e comentário", () => {
  assert.equal(guardReadOnlyQuery("SELECT ';' -- ;\n").firstKeyword, "select");
});

test("remove ponto e vírgula e comentário que aparecem após a consulta", () => {
  assert.equal(guardReadOnlyQuery("SELECT 1; -- fim").sql, "SELECT 1");
});

test("recusa múltiplas instruções", () => {
  assert.throws(() => guardReadOnlyQuery("SELECT 1; DELETE FROM users"), /Apenas uma instrução/);
});

test("recusa instrução que não seja consulta", () => {
  assert.throws(() => guardReadOnlyQuery("UPDATE users SET active = false"), /Somente consultas/);
});

test("aceita CTE; o banco reforçará a transação READ ONLY", () => {
  assert.equal(guardReadOnlyQuery("WITH value AS (SELECT 1) SELECT * FROM value").firstKeyword, "with");
});
