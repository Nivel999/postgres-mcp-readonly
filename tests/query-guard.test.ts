import assert from "node:assert/strict";
import test from "node:test";

import { guardReadOnlyQuery } from "../src/query-guard.js";

const accepts = async (sql: string) => guardReadOnlyQuery(sql);
const rejects = async (sql: string, message: RegExp) => assert.rejects(guardReadOnlyQuery(sql), message);

test("aceita SELECT e remove ponto e vírgula final", async () => {
  assert.deepEqual(await accepts(" SELECT 1; "), { sql: "SELECT 1", relations: [] });
});

test("ignora ponto e vírgula dentro de string e comentário", async () => {
  assert.equal((await accepts("SELECT ';' -- ;\n")).sql, "SELECT ';' -- ;");
});

test("remove ponto e vírgula e comentário que aparecem após a consulta", async () => {
  assert.equal((await accepts("SELECT 1; -- fim")).sql, "SELECT 1");
});

test("corta no lugar certo com acentos antes do fim (posições em bytes)", async () => {
  assert.equal((await accepts("SELECT 'ação', 'é'; -- comentário")).sql, "SELECT 'ação', 'é'");
});

test("aceita WITH, VALUES e TABLE", async () => {
  await accepts("WITH valor AS (SELECT 1) SELECT * FROM valor");
  await accepts("VALUES (1), (2)");
  await accepts("TABLE clientes");
});

test("aceita funções comuns e parâmetros", async () => {
  await accepts("SELECT now(), lower(nome), count(*) FROM clientes WHERE id = $1 GROUP BY 1, 2");
  await accepts("SELECT current_setting('TimeZone')");
});

test("lista as tabelas citadas, sem os nomes de CTE", async () => {
  const { relations } = await accepts(
    "WITH ativos AS (SELECT * FROM vendas.clientes WHERE ativo) SELECT * FROM ativos JOIN pedidos USING (id)",
  );
  assert.deepEqual(relations, ["pedidos", "vendas.clientes"]);
});

test("recusa múltiplas instruções", async () => {
  await rejects("SELECT 1; DELETE FROM users", /Apenas uma instrução/);
});

test("recusa instrução que não seja consulta", async () => {
  await rejects("UPDATE users SET active = false", /recebido: UPDATE/);
  await rejects("EXPLAIN ANALYZE SELECT 1", /recebido: EXPLAIN/);
  await rejects("SET ROLE outro", /recebido: VARIABLESET/);
});

test("recusa comando que modifica dados dentro de CTE", async () => {
  await rejects("WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", /contém DELETE/);
});

test("recusa SELECT INTO e FOR UPDATE", async () => {
  await rejects("SELECT * INTO copia FROM t", /SELECT INTO/);
  await rejects("SELECT * FROM t FOR UPDATE", /FOR UPDATE/);
  await rejects("SELECT * FROM t FOR SHARE SKIP LOCKED", /FOR UPDATE/);
});

test("recusa funções perigosas em qualquer ponto, com ou sem schema", async () => {
  await rejects("SELECT set_config('role', 'outro', false)", /set_config não é permitida/);
  await rejects("SELECT pg_catalog.SET_CONFIG('search_path', 'x', false)", /pg_catalog\.set_config não é permitida/);
  await rejects("SELECT * FROM t WHERE id IN (SELECT dblink_exec('c', 'DELETE FROM t'))", /dblink_exec/);
  await rejects("SELECT * FROM dblink('c', 'SELECT 1') AS r(x int)", /dblink não é permitida/);
  await rejects("SELECT pg_advisory_lock(1)", /prende locks/);
  await rejects("SELECT query_to_xml('SELECT * FROM segredo', true, false, '')", /SQL vindo de uma string/);
  await rejects("SELECT pg_read_file('/etc/passwd')", /arquivos do servidor/);
  await rejects("SELECT lo_import('/etc/passwd')", /large objects/);
  await rejects("SELECT pg_sleep(60)", /pg_sleep/);
  await rejects("SELECT pg_terminate_backend(123)", /outras sessões/);
});

test("não confunde nome de coluna ou string com chamada de função", async () => {
  await accepts("SELECT set_config, 'dblink_exec()' FROM configuracoes");
  await accepts("SELECT 1 -- pg_sleep(10)\n");
});

test("recusa tentativa de escapar do subselect", async () => {
  await rejects("SELECT 1) AS a, (SELECT 2", /Erro de sintaxe/);
  await rejects("SELECT 1 /* sem fim", /Erro de sintaxe/);
});

test("recusa consulta vazia ou só com comentário", async () => {
  await rejects("   ", /vazia/);
  await rejects("-- nada", /vazia/);
});
