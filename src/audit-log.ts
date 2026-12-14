import { appendFileSync } from "node:fs";

export interface QueryAuditEntry {
  database: string;
  sql: string;
  /** Tabelas e views citadas na consulta, segundo o parser. */
  relations?: string[];
  /** Só a quantidade: os valores podem conter dados sensíveis. */
  paramCount: number;
  durationMs: number;
  outcome: "ok" | "error";
  rowCount?: number;
  truncatedReason?: string | null;
  error?: string;
}

export type AuditLogger = (entry: QueryAuditEntry) => void;

/**
 * Grava uma linha JSON por consulta no stderr (que no MCP por stdio não se
 * mistura com o protocolo) e, se filePath for informado, também no arquivo.
 * Uma falha ao gravar nunca derruba a consulta.
 */
export function createAuditLogger(
  filePath: string | undefined,
  writeStderr: (line: string) => void = (line) => process.stderr.write(line),
  now: () => Date = () => new Date(),
): AuditLogger {
  return (entry) => {
    const line = `${JSON.stringify({ timestamp: now().toISOString(), ...entry })}\n`;
    try {
      writeStderr(`[postgres-mcp:audit] ${line}`);
    } catch {
      // Sem stderr não há para onde avisar.
    }
    if (!filePath) return;
    try {
      appendFileSync(filePath, line, "utf8");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        writeStderr(`[postgres-mcp:audit] Falha ao gravar em ${filePath}: ${message}\n`);
      } catch {
        // Idem.
      }
    }
  };
}
