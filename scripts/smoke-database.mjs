import { loadRegistry } from "../dist/src/config.js";
import { PoolManager } from "../dist/src/pool-manager.js";

const database = process.argv[2];
if (!database) {
  console.error("Uso: node scripts/smoke-database.mjs <database>");
  process.exitCode = 2;
} else {
  const registry = loadRegistry();
  const pools = new PoolManager(registry);
  try {
    const result = await pools.query(
      database,
      `SELECT current_database() AS database,
              current_user AS user_name,
              current_setting('transaction_read_only') AS transaction_read_only,
              (SELECT coalesce(rolconfig, '{}') FROM pg_catalog.pg_roles WHERE rolname = current_user)
                AS role_settings,
              (SELECT rolconnlimit FROM pg_catalog.pg_roles WHERE rolname = current_user)
                AS connection_limit`,
    );
    process.stdout.write(`${JSON.stringify(result.rows[0], null, 2)}\n`);
  } finally {
    await pools.close();
  }
}
