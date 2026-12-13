import ExcelJS from "exceljs";

export const HEADER_ROW = 5;

export async function loadWorkbook(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

/** Acceso por nombre de columna (fila de encabezados = 5). */
export function table(ws: ExcelJS.Worksheet) {
  const headers = (ws.getRow(HEADER_ROW).values as unknown[]).slice(1).map((v) => String(v ?? ""));
  const col = (name: string) => {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`Columna no encontrada: ${name} (hay: ${headers.join(" | ")})`);
    return i + 1;
  };
  const cell = (row: number, name: string) => ws.getRow(row).getCell(col(name));
  /** Filas de datos (hasta la primera fila vacía en la columna 1..3). */
  const dataRows: number[] = [];
  for (let r = HEADER_ROW + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const any = [1, 2, 3].some((c) => row.getCell(c).value !== null && row.getCell(c).value !== undefined && row.getCell(c).value !== "");
    if (!any) break;
    dataRows.push(r);
  }
  return { headers, col, cell, dataRows };
}

/** Duración de Excel (días) → minutos. */
export const minutes = (v: unknown): number => {
  if (v instanceof Date) return Math.round(v.getTime() / 60000 + 2209161600000 / 60000);
  return Math.round(Number(v ?? 0) * 1440);
};
