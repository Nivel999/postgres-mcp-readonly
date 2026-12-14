export type TruncationReason = "maxRows" | "maxBytes";

export interface LimitedRows {
  rows: unknown[][];
  bytes: number;
  truncatedReason: TruncationReason | null;
}

/**
 * Corta o resultado em linhas inteiras: primeiro em maxRows, depois quando o
 * tamanho do JSON compacto das linhas passaria de maxBytes.
 */
export function limitRows(rows: unknown[][], maxRows: number, maxBytes: number): LimitedRows {
  const kept: unknown[][] = [];
  let bytes = 2; // "[]"

  for (const row of rows) {
    if (kept.length >= maxRows) return { rows: kept, bytes, truncatedReason: "maxRows" };

    const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8") + (kept.length > 0 ? 1 : 0);
    if (bytes + rowBytes > maxBytes) return { rows: kept, bytes, truncatedReason: "maxBytes" };

    kept.push(row);
    bytes += rowBytes;
  }
  return { rows: kept, bytes, truncatedReason: null };
}
