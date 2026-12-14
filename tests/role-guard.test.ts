import assert from "node:assert/strict";
import test from "node:test";

import { assertSafeRole, findRoleProblems, type RoleInfo } from "../src/role-guard.js";

const safeRole: RoleInfo = {
  role_name: "mcp_leitura",
  is_superuser: false,
  bypasses_rls: false,
  forbidden_roles: [],
  executable_dblink_functions: [],
};

test("aceita conta comum sem roles amplas", () => {
  assert.deepEqual(findRoleProblems(safeRole), []);
  assert.doesNotThrow(() => assertSafeRole("banco", safeRole));
});

test("recusa superusuário", () => {
  assert.throws(
    () => assertSafeRole("banco", { ...safeRole, role_name: "postgres", is_superuser: true }),
    /usuário "postgres" é superusuário/,
  );
});

test("recusa membro de pg_read_all_data", () => {
  assert.throws(
    () => assertSafeRole("banco", { ...safeRole, forbidden_roles: ["pg_read_all_data"] }),
    /membro de pg_read_all_data/,
  );
});

test("recusa BYPASSRLS e lista todos os problemas", () => {
  const problems = findRoleProblems({
    ...safeRole,
    bypasses_rls: true,
    forbidden_roles: ["pg_read_all_stats", "pg_write_all_data"],
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0] ?? "", /BYPASSRLS/);
  assert.match(problems[1] ?? "", /pg_read_all_stats, pg_write_all_data/);
});

test("recusa quando o usuário não foi encontrado", () => {
  assert.throws(() => assertSafeRole("banco", undefined), /Não foi possível verificar/);
});

test("recusa usuário que pode executar dblink", () => {
  assert.throws(
    () =>
      assertSafeRole("banco", {
        ...safeRole,
        executable_dblink_functions: ["dblink", "dblink_connect", "dblink_exec", "dblink_open"],
      }),
    /pode executar funções do dblink \(dblink, dblink_connect, dblink_exec, \.\.\.\)/,
  );
});
