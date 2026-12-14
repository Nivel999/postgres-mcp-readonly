import { mkdirSync } from "node:fs";
import path from "node:path";

import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createAuditLogger } from "./audit-log.js";
import { loadRegistry } from "./config.js";
import { PoolManager } from "./pool-manager.js";
import { registerDatabaseTools } from "./tools.js";
import { serverInstructions } from "./untrusted-data.js";

const registry = loadRegistry();
const pools = new PoolManager(registry);
const auditFile = process.env.DATABASE_AUDIT_LOG ? path.resolve(process.env.DATABASE_AUDIT_LOG) : undefined;
if (auditFile) mkdirSync(path.dirname(auditFile), { recursive: true });
const audit = createAuditLogger(auditFile);

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "postgres-router", version: "0.1.0" },
    { instructions: serverInstructions },
  );
  registerDatabaseTools(server, pools, audit);
  return server;
}

const handle = serveStdio(buildServer);
console.error(`[postgres-router] MCP iniciado com ${registry.enabledDatabases.length} banco(s) habilitado(s).`);

async function shutdown(): Promise<void> {
  await handle.close();
  await pools.close();
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
