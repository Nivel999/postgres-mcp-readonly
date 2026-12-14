# Configuração do agente

O MCP é só leitura, mas os dados que ele devolve podem conter texto escrito por terceiros (nome de cliente, comentário, ticket). Um texto desses pode tentar dar ordens à IA: é o *prompt injection*. O vazamento acontece quando a mesma sessão junta três coisas:

1. dados privados (o banco, o `.env`, o código);
2. texto escrito por terceiros (campos livres do banco);
3. um canal de saída (shell com rede, busca na web, e-mail, `git push`).

O MCP cuida do que dá para cuidar do lado dele: corta textos longos, marca os dados com `<dados_do_banco>` e manda instruções ao agente. **O canal de saída só pode ser fechado na configuração do agente**, e é isso que os arquivos desta pasta fazem.

| Agente | Arquivo | Onde colocar |
| --- | --- | --- |
| Claude Code | `claude-code.settings.json` | `.claude/settings.json` do projeto que usa o MCP, ou `~/.claude/settings.json` para todos os projetos |
| Codex CLI | `codex.config.toml` | Juntar em `~/.codex/config.toml` |
| Gemini CLI / Antigravity CLI | `gemini.policy.toml` | `~/.gemini/policies/postgres-mcp.toml` (política de projeto não tem efeito) |
| Gemini CLI / Antigravity CLI | `gemini.settings.json` | Juntar o bloco `mcpServers` em `~/.gemini/settings.json` |

Nos três casos, a regra é a mesma:

- **negar** busca e leitura de páginas web, e os comandos de rede conhecidos (`curl`, `wget`, `ssh`, `scp`, `git push`, `Invoke-WebRequest`);
- **pedir confirmação** para todo comando de shell, porque bloquear por prefixo é fácil de contornar (`python -c "urllib..."`, `bash -c`, aliases);
- no Codex, **desligar a rede do sandbox** (`network_access = false`). É a proteção mais forte: o comando não alcança a internet mesmo que a IA seja enganada.

## Escopo: global ou por projeto

Pedir confirmação para todo comando de shell deixa o trabalho mais lento. Se você usa o MCP só em alguns projetos, aplique as regras só neles. No Claude Code, isso é o `.claude/settings.json` do projeto. No Codex, use um perfil (`[profiles.banco]` e `codex --profile banco`). No Gemini, as políticas só funcionam no nível do usuário.

## Limites

- Nenhuma dessas regras impede a IA de **ler** um texto malicioso. Elas impedem que ela **aja** sobre ele sem você ver.
- Se você aprovar um comando sem ler, a proteção some. Leia o que a IA quer rodar quando a conversa envolve dados do banco.
- Os nomes das opções mudam entre versões dos agentes. Se uma regra não fizer efeito, confira a documentação da versão instalada.
