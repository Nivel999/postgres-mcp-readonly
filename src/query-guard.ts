import { hasSqlDetails, parse } from "libpg-query";

/**
 * Funções recusadas em qualquer ponto da consulta, com o motivo mostrado à IA.
 * O nome é comparado sem o schema (pg_catalog.set_config também é pego).
 * Entradas terminadas em "*" valem como prefixo.
 */
const blockedFunctions: ReadonlyArray<readonly [pattern: string, reason: string]> = [
  ["set_config", "altera configurações da sessão"],
  ["dblink*", "abre conexão fora da transação READ ONLY"],
  ["pg_advisory*", "prende locks na sessão"],
  ["pg_try_advisory*", "prende locks na sessão"],
  ["query_to_xml*", "executa SQL vindo de uma string"],
  ["query_to_xmlschema", "executa SQL vindo de uma string"],
  ["cursor_to_xml*", "lê de um cursor fora da consulta"],
  ["pg_read_file", "lê arquivos do servidor"],
  ["pg_read_binary_file", "lê arquivos do servidor"],
  ["pg_stat_file", "lê arquivos do servidor"],
  ["pg_ls_*", "lista arquivos do servidor"],
  ["lo_*", "acessa large objects e arquivos do servidor"],
  ["loread", "acessa large objects"],
  ["lowrite", "acessa large objects"],
  ["pg_sleep*", "prende a conexão sem fazer nada"],
  ["pg_notify", "envia notificações"],
  ["pg_cancel_backend", "interfere em outras sessões"],
  ["pg_terminate_backend", "interfere em outras sessões"],
  ["pg_reload_conf", "administra o servidor"],
  ["pg_rotate_logfile", "administra o servidor"],
  ["pg_promote", "administra o servidor"],
  ["pg_switch_wal", "administra o servidor"],
  ["pg_create_*", "administra o servidor"],
  ["pg_drop_*", "administra o servidor"],
  ["pg_replication_*", "administra a replicação"],
  ["pg_logical_slot_*", "consome dados de replicação"],
  ["pg_log_backend_memory_contexts", "administra o servidor"],
];

export interface GuardedQuery {
  /** A consulta sem o ponto e vírgula e os comentários que vêm depois dela. */
  sql: string;
  /** Tabelas e views citadas (schema.tabela quando o schema foi escrito), sem os nomes de CTEs. */
  relations: string[];
}

type AstNode = Record<string, unknown>;

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function blockedReason(name: string): string | undefined {
  const lower = name.toLocaleLowerCase("en-US");
  for (const [pattern, reason] of blockedFunctions) {
    const matches = pattern.endsWith("*") ? lower.startsWith(pattern.slice(0, -1)) : lower === pattern;
    if (matches) return reason;
  }
  return undefined;
}

function stringValues(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const value = isNode(item) && isNode(item.String) ? item.String.sval : undefined;
    return typeof value === "string" ? [value] : [];
  });
}

interface Findings {
  relations: Set<string>;
  cteNames: Set<string>;
}

function inspect(value: unknown, findings: Findings): void {
  if (Array.isArray(value)) {
    for (const item of value) inspect(item, findings);
    return;
  }
  if (!isNode(value)) return;

  for (const [key, child] of Object.entries(value)) {
    if (key.endsWith("Stmt") && key !== "SelectStmt") {
      throw new Error(`Somente consultas de leitura são aceitas: a consulta contém ${key.replace(/Stmt$/, "").toUpperCase()}.`);
    }
    if (key === "SelectStmt" && isNode(child)) {
      if (child.intoClause) throw new Error("SELECT INTO cria uma tabela e não é aceito.");
      if (Array.isArray(child.lockingClause) && child.lockingClause.length > 0) {
        throw new Error("FOR UPDATE / FOR SHARE trava linhas e não é aceito.");
      }
    }
    if (key === "FuncCall" && isNode(child)) {
      const nameParts = stringValues(child.funcname);
      const name = nameParts.at(-1) ?? "";
      const reason = blockedReason(name);
      if (reason) throw new Error(`A função ${nameParts.join(".")} não é permitida: ${reason}.`);
    }
    if (key === "CommonTableExpr" && isNode(child) && typeof child.ctename === "string") {
      findings.cteNames.add(child.ctename);
    }
    if (key === "RangeVar" && isNode(child) && typeof child.relname === "string") {
      const schema = typeof child.schemaname === "string" ? `${child.schemaname}.` : "";
      findings.relations.add(`${schema}${child.relname}`);
    }
    inspect(child, findings);
  }
}

async function parseQuery(sql: string) {
  try {
    return await parse(sql);
  } catch (error) {
    if (hasSqlDetails(error) && error.sqlDetails) {
      const position = error.sqlDetails.cursorPosition;
      throw new Error(`Erro de sintaxe na consulta: ${error.sqlDetails.message} (posição ${position + 1}).`);
    }
    throw new Error(`Erro de sintaxe na consulta: ${error instanceof Error ? error.message : String(error)}.`);
  }
}

/**
 * Analisa a consulta com o parser do próprio PostgreSQL (libpg-query) e recusa
 * o que não for uma única consulta de leitura, ou que chame funções perigosas.
 * Funções chamadas por dentro de views ou de funções do banco não aparecem no
 * texto: as permissões da conta e a transação READ ONLY continuam sendo a
 * barreira principal.
 */
export async function guardReadOnlyQuery(input: string): Promise<GuardedQuery> {
  const sql = input.trim();
  if (!sql) throw new Error("A consulta SQL está vazia.");

  const parsed = await parseQuery(sql);
  const statements = parsed.stmts ?? [];
  if (statements.length === 0) throw new Error("A consulta SQL está vazia.");
  if (statements.length > 1) throw new Error("Apenas uma instrução SQL é permitida por chamada.");

  const [statement] = statements;
  const root = statement?.stmt as AstNode | undefined;
  if (!root || !("SelectStmt" in root)) {
    const kind = root ? (Object.keys(root)[0] ?? "").replace(/Stmt$/, "").toUpperCase() : "";
    throw new Error(`Somente consultas SELECT, WITH, VALUES ou TABLE são aceitas${kind ? ` (recebido: ${kind})` : ""}.`);
  }

  const findings: Findings = { relations: new Set(), cteNames: new Set() };
  inspect(root, findings);

  // O parser informa onde a instrução termina: o que vem depois (";" e
  // comentários) fica de fora, para a consulta poder ir dentro de um subselect.
  // As posições do parser são em bytes UTF-8, não em caracteres do JavaScript.
  const bytes = Buffer.from(sql, "utf8");
  const start = statement?.stmt_location ?? 0;
  const length = statement?.stmt_len ?? 0;
  const end = length > 0 ? start + length : bytes.length;
  const body = bytes.subarray(start, end).toString("utf8").trim();

  const relations = [...findings.relations].filter((name) => !findings.cteNames.has(name)).sort();
  return { sql: body, relations };
}
