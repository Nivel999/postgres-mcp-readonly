# postgres-mcp-readonly

Servidor [MCP](https://modelcontextprotocol.io) para consultar um ou mais bancos PostgreSQL **somente para leitura**, a partir de um agente como o Claude Code.

## Ferramentas

| Ferramenta | Entrada | Função |
| --- | --- | --- |
| `list_databases` | nenhuma | Lista os bancos habilitados no catálogo. Não abre conexão e não devolve credenciais. |
| `list_schemas` | `database` | Lista os schemas de usuário, com o número de tabelas e views. |
| `list_tables` | `database`, `schema?`, `limit?` | Lista tabelas e views, com filtro opcional por schema. |
| `describe_table` | `database`, `schema`, `table` | Devolve colunas, constraints e índices. |
| `execute_readonly_sql` | `database`, `sql`, `params?`, `maxRows?` | Executa uma única consulta de leitura, com parâmetros `$1`, `$2`... |

O argumento `database` aceita o id, o nome físico, o nome de exibição ou um alias do catálogo. Caixa, acentos, espaços e sublinhados são ignorados.

## Proteções

1. **Filtro da consulta:** só aceita `SELECT`, `WITH`, `VALUES` ou `TABLE`, e uma instrução por chamada. O filtro reconhece strings, comentários e blocos `$$`.
2. **Transação `READ ONLY`:** toda operação roda em `BEGIN TRANSACTION READ ONLY`.
3. **Limites:** `statement_timeout` por transação (padrão 15 s) e limite de linhas (padrão 500).

As três camadas **não substituem as permissões do banco**. Uma função chamada dentro de um `SELECT` ainda pode fazer o que a conta permitir. Use uma conta dedicada, só com leitura:

```sql
CREATE ROLE mcp_leitura LOGIN PASSWORD '...';
GRANT CONNECT ON DATABASE meu_banco TO mcp_leitura;
GRANT USAGE ON SCHEMA meu_schema TO mcp_leitura;
GRANT SELECT ON ALL TABLES IN SCHEMA meu_schema TO mcp_leitura;
```

## Instalação

Requer Node.js 22 ou mais recente.

```bash
npm install
npm run verify          # compila e roda os testes
cp config/databases.example.json config/databases.json
cp .env.example .env
```

- `config/databases.json`: catálogo dos bancos (host, porta, nome, SSL). Não guarda senha; aponta para variáveis de ambiente por `userEnv` e `passwordEnv`.
- `.env`: usuário e senha.

Os dois arquivos ficam fora do git (`.gitignore`).

### Catálogo

| Campo | Descrição |
| --- | --- |
| `id` | Identificador em minúsculas (`a-z`, `0-9`, `-`, `_`). |
| `displayName`, `description`, `aliases` | Nomes usados para achar o banco. |
| `host`, `port`, `database` | Conexão. |
| `userEnv`, `passwordEnv` | Nomes das variáveis de ambiente com o usuário e a senha. |
| `sslMode` | `disable`, `require` (criptografa sem verificar o certificado) ou `verify-full` (exige a CA em `sslCaEnv`). |
| `enabled` | `false` tira o banco do catálogo sem apagá-lo. |
| `maxPoolSize`, `statementTimeoutMs` | Sobrescrevem os `defaults` para um banco. |

Em `defaults`: `maxPoolSize` (até 10), `idleTimeoutMs`, `connectionTimeoutMs`, `statementTimeoutMs` e `maxRows` (até 10.000).

### Teste de conexão

```bash
node scripts/smoke-database.mjs <id-do-banco>
```

A saída deve trazer `"transaction_read_only": "on"`.

## Uso no Claude Code

```bash
claude mcp add postgres-readonly --scope user \
  -e DATABASE_CATALOG_PATH=/caminho/postgres-mcp-readonly/config/databases.json \
  -e DATABASE_ENV_FILE=/caminho/postgres-mcp-readonly/.env \
  -- node /caminho/postgres-mcp-readonly/dist/src/server.js
```

Reinicie o Claude Code para as ferramentas aparecerem. Em outros clientes MCP por `stdio`, o comando é o mesmo: `node dist/src/server.js`, com as duas variáveis acima.

Sem `DATABASE_CATALOG_PATH` e `DATABASE_ENV_FILE`, o servidor procura `config/databases.json` e `.env` na raiz do projeto. Variáveis já definidas no ambiente têm prioridade sobre o `.env`.

## Estrutura

```text
src/
  server.ts         inicia o servidor MCP (stdio)
  tools.ts          as cinco ferramentas
  pool-manager.ts   pools de conexão e transação READ ONLY
  query-guard.ts    filtro das consultas
  config.ts         catálogo, aliases e leitura do .env
tests/              testes do filtro e do catálogo
scripts/            teste de conexão
```
