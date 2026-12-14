import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createAuditLogger } from "../src/audit-log.js";

const fixedNow = () => new Date("2026-12-14T12:00:00.000Z");
const entry = {
  database: "financeiro",
  sql: "SELECT * FROM t WHERE id = $1",
  paramCount: 1,
  durationMs: 12,
  outcome: "ok" as const,
  rowCount: 1,
  truncatedReason: null,
};

test("grava uma linha JSON no stderr e no arquivo", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "audit-"));
  try {
    const file = path.join(directory, "audit.jsonl");
    const stderr: string[] = [];
    const log = createAuditLogger(file, (line) => stderr.push(line), fixedNow);
    log(entry);
    log({ ...entry, outcome: "error", error: "timeout" });

    const lines = readFileSync(file, "utf8").trim().split("\n");
    assert.equal(lines.length, 2);
    assert.deepEqual(JSON.parse(lines[0] ?? ""), { timestamp: "2026-12-14T12:00:00.000Z", ...entry });
    assert.equal(JSON.parse(lines[1] ?? "").error, "timeout");
    assert.equal(stderr.length, 2);
    assert.match(stderr[0] ?? "", /^\[postgres-mcp:audit\] \{"timestamp"/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("não grava os valores dos parâmetros", () => {
  const stderr: string[] = [];
  createAuditLogger(undefined, (line) => stderr.push(line), fixedNow)(entry);
  assert.doesNotMatch(stderr[0] ?? "", /"params"/);
});

test("falha no arquivo não derruba a consulta", () => {
  const stderr: string[] = [];
  const log = createAuditLogger(path.join(tmpdir(), "nao-existe", "x", "audit.jsonl"), (line) => stderr.push(line));
  assert.doesNotThrow(() => log(entry));
  assert.match(stderr[1] ?? "", /Falha ao gravar/);
});
