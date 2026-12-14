import assert from "node:assert/strict";
import test from "node:test";

import { limitRows } from "../src/result-limits.js";

const rows = [
  [1, "a"],
  [2, "b"],
  [3, "c"],
];

test("devolve tudo quando cabe nos dois limites", () => {
  const result = limitRows(rows, 10, 1_000);
  assert.equal(result.rows.length, 3);
  assert.equal(result.truncatedReason, null);
  assert.equal(result.bytes, Buffer.byteLength(JSON.stringify(rows)));
});

test("corta pelo número de linhas", () => {
  const result = limitRows(rows, 2, 1_000);
  assert.deepEqual(result.rows, rows.slice(0, 2));
  assert.equal(result.truncatedReason, "maxRows");
});

test("corta pelo tamanho em bytes, sem partir linhas", () => {
  const big = [[1, "x".repeat(40)], [2, "y".repeat(40)], [3, "z"]];
  const result = limitRows(big, 10, 60);
  assert.equal(result.rows.length, 1);
  assert.equal(result.truncatedReason, "maxBytes");
  assert.ok(result.bytes <= 60);
});

test("conta bytes UTF-8, não caracteres", () => {
  const accented = [["ção".repeat(10)]];
  const characters = JSON.stringify(accented).length;
  const result = limitRows(accented, 10, characters + 2);
  assert.equal(result.rows.length, 0);
  assert.equal(result.truncatedReason, "maxBytes");
});

test("não corta quando o resultado tem exatamente maxRows linhas", () => {
  const result = limitRows(rows, 3, 1_000);
  assert.equal(result.rows.length, 3);
  assert.equal(result.truncatedReason, null);
});
