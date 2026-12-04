const allowedFirstKeywords = new Set(["select", "with", "values", "table"]);

export interface GuardedQuery {
  sql: string;
  firstKeyword: string;
}

/**
 * Performs a conservative lexical check. PostgreSQL's READ ONLY transaction and
 * the database role remain the actual security boundaries.
 */
export function guardReadOnlyQuery(input: string): GuardedQuery {
  const sql = input.trim();
  if (!sql) throw new Error("A consulta SQL está vazia.");

  let state: "normal" | "single" | "double" | "line-comment" | "block-comment" | "dollar" =
    "normal";
  let blockDepth = 0;
  let dollarTag = "";
  const visible: string[] = [];
  const semicolons: number[] = [];

  for (let index = 0; index < sql.length; index += 1) {
    const current = sql[index] ?? "";
    const next = sql[index + 1] ?? "";

    if (state === "single") {
      visible.push(" ");
      if (current === "'" && next === "'") {
        visible.push(" ");
        index += 1;
      } else if (current === "'") {
        state = "normal";
      }
      continue;
    }
    if (state === "double") {
      visible.push(" ");
      if (current === '"' && next === '"') {
        visible.push(" ");
        index += 1;
      } else if (current === '"') {
        state = "normal";
      }
      continue;
    }
    if (state === "line-comment") {
      visible.push(current === "\n" ? "\n" : " ");
      if (current === "\n") state = "normal";
      continue;
    }
    if (state === "block-comment") {
      visible.push(" ");
      if (current === "/" && next === "*") {
        blockDepth += 1;
        visible.push(" ");
        index += 1;
      } else if (current === "*" && next === "/") {
        blockDepth -= 1;
        visible.push(" ");
        index += 1;
        if (blockDepth === 0) state = "normal";
      }
      continue;
    }
    if (state === "dollar") {
      visible.push(" ");
      if (sql.startsWith(dollarTag, index)) {
        for (let offset = 1; offset < dollarTag.length; offset += 1) visible.push(" ");
        index += dollarTag.length - 1;
        state = "normal";
      }
      continue;
    }

    if (current === "'") {
      state = "single";
      visible.push(" ");
    } else if (current === '"') {
      state = "double";
      visible.push(" ");
    } else if (current === "-" && next === "-") {
      state = "line-comment";
      visible.push(" ", " ");
      index += 1;
    } else if (current === "/" && next === "*") {
      state = "block-comment";
      blockDepth = 1;
      visible.push(" ", " ");
      index += 1;
    } else if (current === "$") {
      const tagMatch = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(index));
      if (tagMatch) {
        dollarTag = tagMatch[0];
        state = "dollar";
        for (let offset = 0; offset < dollarTag.length; offset += 1) visible.push(" ");
        index += dollarTag.length - 1;
      } else {
        visible.push(current);
      }
    } else {
      if (current === ";") semicolons.push(index);
      visible.push(current);
    }
  }

  if (state !== "normal" && state !== "line-comment") {
    throw new Error("A consulta possui uma string ou comentário SQL não finalizado.");
  }

  const masked = visible.join("");
  if (semicolons.length > 1) throw new Error("Apenas uma instrução SQL é permitida por chamada.");
  if (semicolons.length === 1) {
    const position = semicolons[0];
    if (masked.slice((position ?? 0) + 1).trim()) {
      throw new Error("Apenas uma instrução SQL é permitida por chamada.");
    }
  }

  const withoutTrailingSemicolon =
    semicolons.length === 1 ? sql.slice(0, semicolons[0]).trim() : sql;
  const firstKeyword = /^\s*([A-Za-z]+)/.exec(masked)?.[1]?.toLocaleLowerCase("en-US");
  if (!firstKeyword || !allowedFirstKeywords.has(firstKeyword)) {
    throw new Error("Somente consultas SELECT, WITH, VALUES ou TABLE são aceitas.");
  }

  return { sql: withoutTrailingSemicolon, firstKeyword };
}
