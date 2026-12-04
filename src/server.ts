import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { loadRegistry } from "./config.js";
import { PoolManager } from "./pool-manager.js";
import { registerDatabaseTools } from "./tools.js";

const registry = loadRegistry();
const pools = new PoolManager(registry);

function buildServer(): McpServer {
  const server = new McpServer({ name: "postgres-router", version: "0.1.0" });
  registerDatabaseTools(server, pools);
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
