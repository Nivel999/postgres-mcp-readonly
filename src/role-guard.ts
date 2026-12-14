/**
 * Roles predefinidas do PostgreSQL que dão acesso amplo demais para um agente:
 * leitura de todas as tabelas, escrita, arquivos do servidor ou o texto das
 * consultas de outras sessões. A filiação é checada de forma transitiva, então
 * pg_monitor (que inclui pg_read_all_stats) também é pega.
 */
export const forbiddenPredefinedRoles = [
  "pg_read_all_data",
  "pg_write_all_data",
  "pg_read_server_files",
  "pg_write_server_files",
  "pg_execute_server_program",
  "pg_read_all_stats",
] as const;

export const roleCheckSql = `SELECT
  role.rolname AS role_name,
  role.rolsuper AS is_superuser,
  role.rolbypassrls AS bypasses_rls,
  COALESCE(
    (SELECT array_agg(predefined.rolname::text ORDER BY predefined.rolname)
     FROM pg_catalog.pg_roles AS predefined
     WHERE predefined.rolname = ANY($1::text[])
       AND pg_catalog.pg_has_role(role.oid, predefined.oid, 'MEMBER')),
    '{}'::text[]
  ) AS forbidden_roles,
  COALESCE(
    (SELECT array_agg(DISTINCT proc.proname::text ORDER BY proc.proname::text)
     FROM pg_catalog.pg_proc AS proc
     WHERE proc.proname LIKE 'dblink%'
       AND pg_catalog.has_function_privilege(role.oid, proc.oid, 'EXECUTE')),
    '{}'::text[]
  ) AS executable_dblink_functions
FROM pg_catalog.pg_roles AS role
WHERE role.rolname = current_user`;

export interface RoleInfo {
  role_name: string;
  is_superuser: boolean;
  bypasses_rls: boolean;
  forbidden_roles: string[];
  executable_dblink_functions: string[];
}

export function findRoleProblems(info: RoleInfo): string[] {
  if (info.is_superuser) return ["é superusuário"];

  const problems: string[] = [];
  if (info.bypasses_rls) problems.push("tem BYPASSRLS (ignora Row-Level Security)");
  if (info.forbidden_roles.length > 0) {
    problems.push(`é membro de ${info.forbidden_roles.join(", ")}`);
  }
  if (info.executable_dblink_functions.length > 0) {
    // O dblink abre outra conexão, fora da transação READ ONLY, e pode gravar.
    const shown = info.executable_dblink_functions.slice(0, 3).join(", ");
    const more = info.executable_dblink_functions.length > 3 ? ", ..." : "";
    problems.push(
      `pode executar funções do dblink (${shown}${more}), que gravam fora da transação READ ONLY`,
    );
  }
  return problems;
}

export function assertSafeRole(databaseId: string, info: RoleInfo | undefined): void {
  if (!info) {
    throw new Error(`Não foi possível verificar o usuário do banco "${databaseId}".`);
  }
  const problems = findRoleProblems(info);
  if (problems.length > 0) {
    throw new Error(
      `Conexão recusada no banco "${databaseId}": o usuário "${info.role_name}" ${problems.join(" e ")}. ` +
        "Use uma conta dedicada, só com SELECT nas tabelas que o agente pode ler.",
    );
  }
}
