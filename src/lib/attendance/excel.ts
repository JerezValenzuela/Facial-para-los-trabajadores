import ExcelJS from "exceljs";
import { annulmentLabel, STATUS_LABEL, summarizeByEmployee, type EmployeeTotals, type ReportRow } from "./calc";
import { formatPermission } from "./permissions";
import type { ReportData } from "./report-data";
import { DAY_TYPE_FILTER_LABEL, STATE_FILTER_LABEL, type ReportFilters } from "./filters";
import { formatDateTime, isoWeekday, TZ } from "@/lib/time";
import { describeTolerance } from "./tolerance";

/**
 * Excel del calendario laboral v2: seis hojas con los MISMOS números del dashboard
 * (salen de las mismas filas y de summarizeByEmployee).
 *
 *  1 Resumen general · 2 Marcaciones detalladas · 3 Horas suplementarias
 *  4 Sábados · 5 Domingos · 6 Feriados
 *
 * Fechas y horas son valores reales de Excel; las duraciones usan [h]:mm (más de 24 h).
 * Los saldos con signo (suplementarias) van como texto "-1:30" (Excel muestra ##### con
 * horas negativas) y SIEMPRE con una columna auxiliar en minutos para sumar y conciliar.
 */

const HEADER_FILL = "FFEA580C";
const TITLE_TEXT = "FF0F172A";
const MUTED_TEXT = "FF64748B";
const RED_TEXT = "FFB91C1C";
const GREEN_TEXT = "FF047857";
const RED_FILL = "FFFDE2E2";
const YELLOW_FILL = "FFFEF3C7";
const BLUE_FILL = "FFE0F2FE";
const GRAY_FILL = "FFF1F5F9";
const TOTAL_FILL = "FFFFEDD5";
const STRUCK_TEXT = "FF94A3B8";
const BORDER = { style: "thin" as const, color: { argb: "FFE2E8F0" } };
const HEADER_ROW = 5;

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const WEEKDAYS = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

// ---------------------------------------------------------------- utilidades (exportadas para pruebas)

/** Texto seguro: lo que empiece como fórmula (= + - @ tab CR) se antepone con ' (inyección de fórmulas). */
export function safeText(v: string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

/** Minutos con signo como "h:mm": 90 → "1:30", -90 → "-1:30", 0 → "0:00". */
export function signedHM(min: number | null | undefined): string | null {
  if (min === null || min === undefined) return null;
  const abs = Math.abs(Math.round(min));
  return `${min < 0 ? "-" : ""}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
}

/** Hora local de Ecuador como fracción de día (valor de hora nativo de Excel). */
function excelTime(d: Date | null): number | null {
  if (!d) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (n("hour") * 3600 + n("minute") * 60 + n("second")) / 86400;
}

/** "07:00" → fracción de día. */
function clockTime(t: string | null | undefined): number | null {
  if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null;
  const [h, m] = t.split(":").map(Number);
  return (h * 60 + m) / 1440;
}

function excelDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Duración en minutos enteros → días de Excel (sin errores de redondeo: siempre minutos enteros). */
const dur = (min: number | null | undefined) => (min === null || min === undefined ? null : Math.round(min) / 1440);

const ddmmyyyy = (d: string) => d.split("-").reverse().join("/");

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Período legible para el nombre del archivo: "Diciembre_2026", "2027", "13-12-2026" o "01-12-2026_al_15-12-2026". */
export function periodSlug(from: string, to: string): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (fy === ty && fm === 1 && fd === 1 && tm === 12 && td === 31) return String(fy);
  if (fy === ty && fm === tm && fd === 1 && td === lastDayOfMonth(ty, tm)) return `${MONTHS[fm - 1]}_${fy}`;
  const f = from.split("-").reverse().join("-");
  const t = to.split("-").reverse().join("-");
  return from === to ? f : `${f}_al_${t}`;
}

/**
 * Nombre del archivo: JerezCons_Asistencia_Diciembre_2026.xlsx
 * (+ sucursal, trabajador, tipo de jornada y estado si se filtraron).
 */
export function excelFileName(report: Pick<ReportData, "employees" | "branchName">, filters: ReportFilters): string {
  const parts = ["JerezCons", "Asistencia", periodSlug(filters.from, filters.to)];
  if (filters.branchId) parts.push(report.branchName.get(filters.branchId) ?? "");
  if (filters.employeeId) parts.push(report.employees.find((e) => e.id === filters.employeeId)?.full_name ?? "");
  if (filters.dayType && filters.dayType !== "todas") parts.push(DAY_TYPE_FILTER_LABEL[filters.dayType]);
  if (filters.state && filters.state !== "todos") parts.push(STATE_FILTER_LABEL[filters.state]);
  if (filters.onlyIssues) parts.push("solo novedades");
  const name = parts
    .filter(Boolean)
    .join("_")
    .replace(/[\\/:*?"<>|]/g, "") // caracteres que Windows no acepta
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_");
  return `${name}.xlsx`;
}

/**
 * Cabecera Content-Disposition que conserva tildes y ñ: filename* lleva el nombre exacto
 * y filename una copia sin tildes por si acaso.
 */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]|["\\]/g, "_");
  const utf8 = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

// ---------------------------------------------------------------- textos de cada fila

/** Tipo de jornada legible: "Lunes a viernes", "Sábado", "Domingo (rotativo)", "Feriado: Navidad"… */
export function dayTypeLabel(r: ReportRow): string {
  const mode = r.attendanceMode === "rotativa" ? " (rotativo)" : r.attendanceMode === "seleccionado" ? " (personal seleccionado)" : "";
  switch (r.dayCategory) {
    case "feriado":
      return `Feriado${r.dayName ? `: ${r.dayName}` : ""}${mode}`;
    case "especial":
      return `Jornada especial${r.dayName ? `: ${r.dayName}` : ""}${mode}`;
    case "sabado":
      return `Sábado${mode}`;
    case "domingo":
      return `Domingo${mode}`;
    default:
      return "Lunes a viernes";
  }
}

export function statusLabel(r: ReportRow): string {
  if (r.annulment) return `${annulmentLabel(r.annulment, true)} · no cuenta`;
  if (r.absent) return "Ausencia (debía asistir)";
  let s = STATUS_LABEL[r.status];
  if (r.leftAtLunch) s += " · salió al almuerzo y no volvió a marcar";
  else if (r.assumedExit || r.assumedLunch) s += " · no marcó bien: horas asumidas";
  if (r.earlyExitMinutes > 0) s += ` · salida anticipada ${r.earlyExitMinutes} min`;
  if (r.permission && r.status !== "permiso") s += ` · permiso ${formatPermission(r.permission)}`;
  return s;
}

const branchOf = (r: ReportRow) => r.effectiveBranchId ?? r.branchId;

// ---------------------------------------------------------------- constructor de hojas

type Kind = "text" | "wrap" | "date" | "time" | "dur" | "int" | "hm";
type Col = { header: string; width: number; kind: Kind; note?: string };
type Cell = string | number | Date | null | undefined;
type RowStyle = { fill?: string; struck?: boolean; bold?: boolean; italic?: boolean };

const FMT: Record<Kind, string | undefined> = {
  text: undefined,
  wrap: undefined,
  date: "dd/mm/yyyy",
  time: "hh:mm",
  dur: "[h]:mm",
  int: "0",
  hm: undefined,
};

class SheetWriter {
  ws: ExcelJS.Worksheet;
  next = HEADER_ROW + 1;
  constructor(
    wb: ExcelJS.Workbook,
    name: string,
    private cols: Col[],
    title: string,
    info: string[],
    freezeCols = 0,
  ) {
    this.ws = wb.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: HEADER_ROW, xSplit: freezeCols }],
      pageSetup: {
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        paperSize: 9,
        printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
      },
      headerFooter: { oddFooter: `&L${name}&RPágina &P de &N` },
    });
    this.ws.columns = cols.map((c) => ({ width: c.width }));
    const last = cols.length;
    this.ws.mergeCells(1, 1, 1, last);
    this.ws.getCell(1, 1).value = "JerezCons";
    this.ws.getCell(1, 1).font = { size: 18, bold: true, color: { argb: HEADER_FILL } };
    this.ws.mergeCells(2, 1, 2, last);
    this.ws.getCell(2, 1).value = title;
    this.ws.getCell(2, 1).font = { size: 13, bold: true, color: { argb: TITLE_TEXT } };
    this.ws.mergeCells(3, 1, 3, last);
    this.ws.getCell(3, 1).value = info[0] ?? "";
    this.ws.getCell(3, 1).font = { size: 10, color: { argb: "FF475569" } };
    this.ws.mergeCells(4, 1, 4, last);
    this.ws.getCell(4, 1).value = info[1] ?? "";
    this.ws.getCell(4, 1).font = { size: 9, color: { argb: MUTED_TEXT } };
    const header = this.ws.getRow(HEADER_ROW);
    cols.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (c.note) cell.note = c.note;
    });
    header.height = 36;
  }

  col(header: string): number {
    return this.cols.findIndex((c) => c.header === header) + 1;
  }

  add(values: Cell[], style: RowStyle = {}): ExcelJS.Row {
    const row = this.ws.getRow(this.next++);
    this.cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      let v = values[i];
      if (typeof v === "string" && (c.kind === "text" || c.kind === "wrap")) v = safeText(v);
      cell.value = (v ?? null) as ExcelJS.CellValue;
      const fmt = FMT[c.kind];
      if (fmt) cell.numFmt = fmt;
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      cell.alignment =
        c.kind === "wrap"
          ? { vertical: "middle", horizontal: "left", wrapText: true }
          : { vertical: "middle", horizontal: c.kind === "text" ? "left" : c.kind === "hm" ? "right" : "center" };
      if (style.fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: style.fill } };
      const font: Partial<ExcelJS.Font> = {};
      if (style.bold) font.bold = true;
      if (style.italic) font.italic = true;
      if (style.struck) Object.assign(font, { strike: true, color: { argb: STRUCK_TEXT } });
      if (c.kind === "hm" && typeof v === "string" && !style.struck) {
        font.bold = true;
        font.color = { argb: v.startsWith("-") ? RED_TEXT : v === "0:00" ? MUTED_TEXT : GREEN_TEXT };
      }
      if (Object.keys(font).length) cell.font = font;
    });
    return row;
  }

  /** Cierra la tabla: autofiltro sobre los datos y fila TOTAL destacada debajo (fuera del filtro). */
  finish(total?: Cell[]): number {
    const lastData = Math.max(this.next - 1, HEADER_ROW + 1);
    this.ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: lastData, column: this.cols.length } };
    if (total) {
      const row = this.add(total, { bold: true, fill: TOTAL_FILL });
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = { top: { style: "medium", color: { argb: HEADER_FILL } }, bottom: BORDER, left: BORDER, right: BORDER };
      });
      row.height = 22;
    }
    return this.next;
  }

  /** Bloque de totales por trabajador (debajo de la tabla, fuera del autofiltro). */
  block(title: string, headers: { header: string; kind: Kind }[], rows: Cell[][]): void {
    let r = this.next + 1;
    this.ws.getCell(r, 1).value = title;
    this.ws.getCell(r, 1).font = { bold: true, size: 12, color: { argb: TITLE_TEXT } };
    r += 1;
    headers.forEach((h, i) => {
      const cell = this.ws.getCell(r, i + 1);
      cell.value = h.header;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF9A3412" } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });
    this.ws.getRow(r).height = 30;
    for (const values of rows) {
      r += 1;
      headers.forEach((h, i) => {
        const cell = this.ws.getCell(r, i + 1);
        let v = values[i];
        if (typeof v === "string" && h.kind === "text") v = safeText(v);
        cell.value = (v ?? null) as ExcelJS.CellValue;
        const fmt = FMT[h.kind];
        if (fmt) cell.numFmt = fmt;
        cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
        cell.alignment = { vertical: "middle", horizontal: h.kind === "text" ? "left" : h.kind === "hm" ? "right" : "center" };
        if (values === rows[rows.length - 1] && values[0] === "TOTAL") {
          cell.font = { bold: true };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
        }
      });
    }
    this.next = r + 1;
  }

  notes(lines: string[]): void {
    let r = this.next + 1;
    for (const text of lines) {
      this.ws.mergeCells(r, 1, r, this.cols.length);
      const cell = this.ws.getCell(r, 1);
      cell.value = text;
      cell.font = { italic: true, size: 9, color: { argb: MUTED_TEXT } };
      cell.alignment = { wrapText: true, vertical: "top" };
      this.ws.getRow(r).height = Math.max(15, Math.ceil(text.length / 160) * 13);
      r += 1;
    }
    this.next = r;
  }
}

/** Una fila por trabajador con el total de un grupo de filas (para los bloques "Total por trabajador"). */
function perEmployee<T>(rows: ReportRow[], reduce: (rs: ReportRow[]) => T): { name: string; branch: string; value: T }[] {
  const by = new Map<string, ReportRow[]>();
  for (const r of rows) by.set(r.employeeId, [...(by.get(r.employeeId) ?? []), r]);
  return [...by.values()]
    .map((rs) => ({ name: rs[0].employeeName, branch: rs[0].branchId, value: reduce(rs) }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

const sum = (rs: ReportRow[], f: (r: ReportRow) => number | null | undefined) => rs.reduce((a, r) => a + (f(r) ?? 0), 0);

const PHOTO_PX = 56;
const PHOTO_ROW_HEIGHT = 46;

// ---------------------------------------------------------------- libro

/**
 * Libro Excel con los filtros del dashboard. `photos`: miniaturas JPEG de la marcación
 * (evidencia, NO datos biométricos: las plantillas faciales nunca se exportan).
 * `openSummary`: abre en "Resumen general"; si no, en "Marcaciones detalladas".
 */
export async function buildAttendanceWorkbook(
  report: ReportData,
  filters: ReportFilters,
  photos: Map<string, Buffer> = new Map(),
  options: { openSummary?: boolean; demo?: boolean } = {},
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "JerezCons Asistencia";
  wb.created = new Date();

  const bName = (id: string | null | undefined) => (id ? report.branchName.get(id) ?? "" : "");
  const branchFilter = filters.branchId ? bName(filters.branchId) || "—" : "Ambas sucursales";
  const employeeFilter = filters.employeeId
    ? report.employees.find((e) => e.id === filters.employeeId)?.full_name ?? "—"
    : "Todos los trabajadores";
  const tol = { entry: report.settings.entry_tolerance_minutes, lunch: report.settings.lunch_tolerance_minutes };
  const demo = options.demo ? "DATOS SIMULADOS (MODO DEMOSTRACIÓN) · " : "";
  const info = [
    `${demo}Período: ${ddmmyyyy(filters.from)} al ${ddmmyyyy(filters.to)}  ·  Sucursal: ${branchFilter}  ·  Trabajador: ${employeeFilter}` +
      `  ·  Jornada: ${DAY_TYPE_FILTER_LABEL[filters.dayType ?? "todas"]}` +
      (filters.state && filters.state !== "todos" ? `  ·  ${STATE_FILTER_LABEL[filters.state]}` : "") +
      (filters.onlyIssues ? "  ·  Solo novedades" : ""),
    `Generado: ${formatDateTime(new Date())} (hora de Ecuador)  ·  Tolerancia de entrada: ${describeTolerance(report.tolerancePeriods, filters.from, filters.to, tol, "entry")}` +
      `  ·  Almuerzo permitido: ${report.settings.lunch_allowed_minutes} min  ·  Horas en America/Guayaquil`,
  ];

  const rows = report.rows;
  const counted = rows.filter((r) => !r.annulment);
  const { employees: totalsByEmployee, total } = summarizeByEmployee(rows);

  // ============================================================ 1. Resumen general
  {
    const s = new SheetWriter(
      wb,
      "Resumen general",
      [
        { header: "Trabajador", width: 30, kind: "text" },
        { header: "Sucursal habitual", width: 14, kind: "text" },
        { header: "Días trabajados", width: 10, kind: "int" },
        { header: "Horas ordinarias", width: 11, kind: "dur", note: "Lunes a viernes y jornadas especiales (incluye horas asumidas si no marcó bien)." },
        { header: "Horas suplementarias", width: 13, kind: "hm", note: "Lunes a viernes, lógica actual del sistema. Negativo = debe tiempo." },
        { header: "Suplementarias (min)", width: 12, kind: "int", note: "Columna auxiliar para sumar y conciliar." },
        { header: "Horas sábados", width: 10, kind: "dur" },
        { header: "Horas domingos", width: 10, kind: "dur" },
        { header: "Horas feriados", width: 10, kind: "dur" },
        { header: "Total horas efectivamente trabajadas", width: 14, kind: "dur", note: "Tiempo real entre marcaciones (sin horas asumidas)." },
        { header: "Total horas contables", width: 12, kind: "dur", note: "= «Horas trabajadas» del dashboard (incluye horas asumidas)." },
        { header: "Minutos de atraso", width: 10, kind: "int" },
        { header: "Exceso de almuerzo (min)", width: 11, kind: "int" },
        { header: "Salidas anticipadas (min)", width: 11, kind: "int" },
        { header: "Faltas justificadas", width: 10, kind: "int" },
        { header: "Faltas injustificadas", width: 11, kind: "int" },
        { header: "Jornadas incompletas", width: 11, kind: "int" },
      ],
      "Resumen general por trabajador",
      info,
      1,
    );
    const line = (t: EmployeeTotals | typeof total, name: string, branch: string): Cell[] => [
      name,
      branch,
      t.daysWorked,
      dur(t.ordinaryMinutes),
      signedHM(t.supplementaryMinutes),
      t.supplementaryMinutes,
      dur(t.saturdayMinutes),
      dur(t.sundayMinutes),
      dur(t.holidayMinutes),
      dur(t.realWorkedMinutes),
      dur(t.workedMinutes),
      t.lateMinutes,
      t.lunchExcessMinutes,
      t.earlyExitMinutes,
      t.justifiedAbsences,
      t.unjustifiedAbsences,
      t.incompleteDays,
    ];
    for (const e of totalsByEmployee) s.add(line(e, e.employeeName, bName(e.branchId)));
    s.finish(line(total, `TOTAL (${totalsByEmployee.length} ${totalsByEmployee.length === 1 ? "trabajador" : "trabajadores"})`, ""));
    s.notes([
      "Cada hora se cuenta en UN solo acumulador: un feriado que cae en sábado va a «Horas feriados» (no a sábados); las horas de sábados, domingos y feriados NO se suman a las suplementarias de lunes a viernes.",
      "Horas suplementarias (lunes a viernes) = tiempo contable de cada día − 8 h, con la lógica actual del sistema. Se muestran como h:mm (ej. -1:30 = debe 1 h 30 min) y en minutos en la columna auxiliar.",
      "Total horas efectivamente trabajadas = tiempo real entre marcaciones; no se inventan salidas que faltan. Total horas contables = lo que muestra el dashboard (incluye horas asumidas cuando no marcó bien).",
      "Días anulados o feriados manuales: no cuentan para nada. Este reporte no incluye datos biométricos ni pagos o recargos.",
    ]);
  }

  // ============================================================ 2. Marcaciones detalladas
  {
    const s = new SheetWriter(
      wb,
      "Marcaciones detalladas",
      [
        { header: "Fecha", width: 11, kind: "date" },
        { header: "Día de la semana", width: 11, kind: "text" },
        { header: "Trabajador", width: 28, kind: "text" },
        { header: "Sucursal donde marcó", width: 13, kind: "text" },
        { header: "Tipo de jornada", width: 24, kind: "text" },
        { header: "Entrada programada", width: 10, kind: "time" },
        { header: "Entrada real", width: 10, kind: "time" },
        { header: "Salida a almuerzo", width: 10, kind: "time" },
        { header: "Regreso de almuerzo", width: 10, kind: "time" },
        { header: "Salida programada", width: 10, kind: "time" },
        { header: "Salida real", width: 10, kind: "time", note: "Solo la salida marcada. Si falta, queda vacía (no se inventa)." },
        { header: "Tiempo de almuerzo", width: 10, kind: "dur" },
        { header: "Tiempo efectivamente trabajado", width: 12, kind: "dur", note: "Tiempo real entre marcaciones." },
        { header: "Tiempo contable", width: 10, kind: "dur", note: "El del dashboard (incluye horas asumidas)." },
        { header: "Horas suplementarias", width: 12, kind: "hm" },
        { header: "Suplementarias (min)", width: 11, kind: "int" },
        { header: "Minutos de atraso", width: 9, kind: "int" },
        { header: "Salida anticipada (min)", width: 10, kind: "int" },
        { header: "Estado de asistencia", width: 30, kind: "wrap" },
        { header: "Observaciones", width: 40, kind: "wrap" },
        { header: "Foto", width: 10, kind: "text" },
      ],
      "Marcaciones detalladas (una fila por trabajador y jornada)",
      info,
      3,
    );
    const photoCol = s.col("Foto");
    for (const r of rows) {
      const incomplete = r.status === "incompleto" || r.status === "sin_marcaciones";
      const fill = r.annulment ? GRAY_FILL : r.flagged || r.absent ? RED_FILL : incomplete ? YELLOW_FILL : r.status === "permiso" ? BLUE_FILL : undefined;
      const row = s.add(
        [
          excelDate(r.date),
          WEEKDAYS[isoWeekday(r.date)],
          r.employeeName,
          bName(branchOf(r)),
          dayTypeLabel(r),
          clockTime(r.dayOff ? null : r.entryTime),
          excelTime(r.entrada),
          excelTime(r.salidaAlmuerzo),
          excelTime(r.regresoAlmuerzo),
          clockTime(r.scheduledExit),
          excelTime(r.salidaFinal),
          r.lunchOngoing ? null : dur(r.lunchMinutes),
          dur(r.realWorkedMinutes),
          dur(r.workedMinutes),
          signedHM(r.supplementaryMinutes),
          r.supplementaryMinutes,
          r.lateMinutes,
          r.earlyExitMinutes,
          statusLabel(r),
          r.observation,
          null,
        ],
        { fill, struck: Boolean(r.annulment) },
      );
      if (r.lateMinutes > 0 && !r.annulment) row.getCell(s.col("Minutos de atraso")).font = { bold: true, color: { argb: RED_TEXT } };
      if (r.earlyExitMinutes > 0 && !r.annulment) row.getCell(s.col("Salida anticipada (min)")).font = { bold: true, color: { argb: RED_TEXT } };
      if (r.assumedExit) row.getCell(s.col("Salida real")).note = "No marcó «Salir». Para el tiempo contable se asumió la salida programada.";
      const jpeg = r.photoPath ? photos.get(r.photoPath) : undefined;
      if (jpeg) {
        row.height = PHOTO_ROW_HEIGHT;
        const imageId = wb.addImage({ buffer: jpeg as unknown as ExcelJS.Buffer, extension: "jpeg" });
        s.ws.addImage(imageId, {
          tl: { col: photoCol - 1 + 0.12, row: row.number - 1 + 0.06 },
          ext: { width: PHOTO_PX, height: PHOTO_PX },
          editAs: "oneCell",
        });
      } else if (r.photoPath) {
        row.getCell(photoCol).value = "—";
      }
    }
    s.finish([
      null,
      null,
      `TOTAL (${rows.length} ${rows.length === 1 ? "fila" : "filas"})`,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      dur(total.realWorkedMinutes),
      dur(total.workedMinutes),
      signedHM(total.supplementaryMinutes),
      total.supplementaryMinutes,
      total.lateMinutes,
      total.earlyExitMinutes,
      null,
      null,
      null,
    ]);
    s.notes([
      "Rojo: atraso, exceso de almuerzo o ausencia · Amarillo: marcaciones incompletas · Celeste: permiso todo el día · Gris tachado: día anulado o feriado manual (no cuenta).",
      "Foto: miniatura de la marcación del día (evidencia). Las plantillas faciales (datos biométricos) nunca se exportan.",
    ]);
  }

  // ============================================================ 3. Horas suplementarias
  {
    const s = new SheetWriter(
      wb,
      "Horas suplementarias",
      [
        { header: "Trabajador", width: 28, kind: "text" },
        { header: "Sucursal", width: 12, kind: "text" },
        { header: "Fecha", width: 11, kind: "date" },
        { header: "Entrada", width: 9, kind: "time" },
        { header: "Salida a almuerzo", width: 9, kind: "time" },
        { header: "Regreso de almuerzo", width: 9, kind: "time" },
        { header: "Salida final", width: 9, kind: "time" },
        { header: "Tiempo trabajado", width: 10, kind: "dur" },
        { header: "Horas suplementarias generadas", width: 12, kind: "dur", note: "Saldo a favor del día (si el saldo es positivo)." },
        { header: "Atrasos (min)", width: 9, kind: "int" },
        { header: "Excesos de almuerzo (min)", width: 10, kind: "int" },
        { header: "Otros ajustes existentes", width: 34, kind: "wrap" },
        { header: "Saldo suplementario neto", width: 12, kind: "hm" },
        { header: "Saldo neto (min)", width: 10, kind: "int" },
        { header: "Total acumulado por trabajador", width: 12, kind: "hm" },
        { header: "Acumulado (min)", width: 10, kind: "int" },
      ],
      "Horas suplementarias de lunes a viernes (lógica actual del sistema)",
      info,
      1,
    );
    const ordinary = counted
      .filter((r) => r.dayCategory === "ordinaria" && r.entrada)
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName, "es") || a.date.localeCompare(b.date));
    const acc = new Map<string, number>();
    for (const r of ordinary) {
      const supl = r.supplementaryMinutes;
      const running = (acc.get(r.employeeId) ?? 0) + (supl ?? 0);
      acc.set(r.employeeId, running);
      const adjustments = [
        r.permission && r.status !== "permiso" ? `Permiso ${formatPermission(r.permission)}` : null,
        r.assumedExit ? "Salida asumida (no marcó «Salir»)" : null,
        r.assumedLunch ? "Almuerzo asumido (no lo marcó)" : null,
        r.leftAtLunch ? "Salió al almuerzo y no volvió a marcar" : null,
        r.earlyExitMinutes > 0 ? `Salida anticipada ${r.earlyExitMinutes} min` : null,
        supl === null ? "Sin horas calculables (faltan marcaciones)" : null,
      ]
        .filter(Boolean)
        .join(" · ");
      s.add([
        r.employeeName,
        bName(branchOf(r)),
        excelDate(r.date),
        excelTime(r.entrada),
        excelTime(r.salidaAlmuerzo),
        excelTime(r.regresoAlmuerzo),
        excelTime(r.salidaFinal),
        dur(r.workedMinutes),
        supl !== null && supl > 0 ? dur(supl) : supl === null ? null : 0,
        r.lateMinutes,
        r.lunchOngoing ? 0 : r.lunchExcessMinutes,
        adjustments || null,
        signedHM(supl),
        supl,
        signedHM(running),
        running,
      ]);
    }
    const totalSupl = sum(ordinary, (r) => r.supplementaryMinutes);
    s.finish([
      "TOTAL",
      null,
      null,
      null,
      null,
      null,
      null,
      dur(sum(ordinary, (r) => r.workedMinutes)),
      dur(sum(ordinary, (r) => Math.max(0, r.supplementaryMinutes ?? 0))),
      sum(ordinary, (r) => r.lateMinutes),
      sum(ordinary, (r) => (r.lunchOngoing ? 0 : r.lunchExcessMinutes)),
      null,
      signedHM(totalSupl),
      totalSupl,
      null,
      null,
    ]);
    const per = perEmployee(ordinary, (rs) => sum(rs, (r) => r.supplementaryMinutes));
    s.block(
      "Total acumulado por trabajador",
      [
        { header: "Trabajador", kind: "text" },
        { header: "Sucursal", kind: "text" },
        { header: "Saldo neto (h:mm)", kind: "hm" },
        { header: "Saldo neto (min)", kind: "int" },
      ],
      [...per.map((p) => [p.name, bName(p.branch), signedHM(p.value), p.value]), ["TOTAL", null, signedHM(totalSupl), totalSupl]],
    );
    s.notes([
      "Saldo del día = tiempo contable − 8 h. Llegar antes o quedarse después de la salida normal no suma; el atraso y el exceso de almuerzo (pasada la tolerancia), irse antes y los permisos restan. Es la misma lógica que ya usaba el sistema.",
      "Solo lunes a viernes ordinarios: sábados, domingos, feriados y jornadas especiales tienen su propio acumulador.",
    ]);
  }

  // ============================================================ 4–5. Sábados y Domingos
  const weekend = (name: "Sábados" | "Domingos", cat: "sabado" | "domingo") => {
    const minutes = (r: ReportRow) => (cat === "sabado" ? r.saturdayMinutes : r.sundayMinutes);
    const s = new SheetWriter(
      wb,
      name,
      [
        { header: "Trabajador", width: 28, kind: "text" },
        { header: "Sucursal", width: 12, kind: "text" },
        { header: "Fecha", width: 11, kind: "date" },
        { header: "Entrada", width: 9, kind: "time" },
        { header: "Salida", width: 9, kind: "time" },
        { header: "Tiempo trabajado", width: 11, kind: "dur" },
        { header: "Atraso (min)", width: 9, kind: "int" },
        { header: "Salida anticipada (min)", width: 10, kind: "int" },
        { header: "Estado", width: 30, kind: "wrap" },
        { header: "Observaciones", width: 40, kind: "wrap" },
      ],
      name === "Sábados" ? "Jornadas de sábado (acumulador propio)" : "Jornadas de domingo (acumulador propio)",
      info,
      1,
    );
    const list = counted.filter((r) => r.dayCategory === cat).sort((a, b) => a.employeeName.localeCompare(b.employeeName, "es") || a.date.localeCompare(b.date));
    for (const r of list) {
      s.add(
        [
          r.employeeName,
          bName(branchOf(r)),
          excelDate(r.date),
          excelTime(r.entrada),
          excelTime(r.salidaFinal),
          dur(minutes(r)),
          r.lateMinutes,
          r.earlyExitMinutes,
          statusLabel(r),
          r.observation,
        ],
        { fill: r.absent || r.lateMinutes > 0 ? RED_FILL : r.status === "incompleto" ? YELLOW_FILL : undefined },
      );
    }
    s.finish(["TOTAL", null, null, null, null, dur(sum(list, minutes)), sum(list, (r) => r.lateMinutes), sum(list, (r) => r.earlyExitMinutes), null, null]);
    const per = perEmployee(list, (rs) => ({ days: rs.filter((r) => r.entrada).length, min: sum(rs, minutes) }));
    const daysHeader = name === "Sábados" ? "Sábados trabajados" : "Total de domingos trabajados";
    s.block(
      name === "Sábados" ? "Total por trabajador" : "Total por trabajador",
      [
        { header: "Trabajador", kind: "text" },
        { header: "Sucursal", kind: "text" },
        { header: daysHeader, kind: "int" },
        { header: "Total de horas", kind: "dur" },
      ],
      [
        ...per.map((p) => [p.name, bName(p.branch), p.value.days, dur(p.value.min)]),
        ["TOTAL", null, sum(list, (r) => (r.entrada ? 1 : 0)), dur(sum(list, minutes))],
      ],
    );
    s.notes([
      name === "Sábados"
        ? "Sábado: 07:00 a 13:00 sin almuerzo. Sus horas no se suman a las suplementarias de lunes a viernes. Un feriado que cae en sábado aparece en la hoja Feriados."
        : "Domingo: Pucará 08:00 a 12:00 (rotativo: no genera faltas, salvo jornadas individuales obligatorias). Rumicucho cerrado.",
    ]);
  };
  weekend("Sábados", "sabado");
  weekend("Domingos", "domingo");

  // ============================================================ 6. Feriados
  {
    const s = new SheetWriter(
      wb,
      "Feriados",
      [
        { header: "Nombre del feriado", width: 30, kind: "text" },
        { header: "Fecha", width: 11, kind: "date" },
        { header: "Trabajador", width: 28, kind: "text" },
        { header: "Sucursal", width: 12, kind: "text" },
        { header: "Entrada", width: 9, kind: "time" },
        { header: "Salida", width: 9, kind: "time" },
        { header: "Tiempo trabajado", width: 11, kind: "dur" },
        { header: "Estado", width: 30, kind: "wrap" },
        { header: "Observaciones", width: 40, kind: "wrap" },
      ],
      "Jornadas en feriados (acumulador propio)",
      info,
      1,
    );
    const list = counted.filter((r) => r.dayCategory === "feriado").sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "es"));
    for (const r of list) {
      s.add([
        `${r.dayName ?? "Feriado"}${r.weekdayCategory === "sabado" ? " (sábado)" : r.weekdayCategory === "domingo" ? " (domingo)" : ""}`,
        excelDate(r.date),
        r.employeeName,
        bName(branchOf(r)),
        excelTime(r.entrada),
        excelTime(r.salidaFinal),
        dur(r.holidayMinutes),
        statusLabel(r),
        r.observation,
      ]);
    }
    s.finish(["TOTAL", null, null, null, null, null, dur(sum(list, (r) => r.holidayMinutes)), null, null]);
    const per = perEmployee(list, (rs) => ({ days: rs.filter((r) => r.entrada).length, min: sum(rs, (r) => r.holidayMinutes) }));
    s.block(
      "Total acumulado por trabajador",
      [
        { header: "Trabajador", kind: "text" },
        { header: "Sucursal", kind: "text" },
        { header: "Feriados trabajados", kind: "int" },
        { header: "Total de horas", kind: "dur" },
      ],
      [
        ...per.map((p) => [p.name, bName(p.branch), p.value.days, dur(p.value.min)]),
        ["TOTAL", null, sum(list, (r) => (r.entrada ? 1 : 0)), dur(sum(list, (r) => r.holidayMinutes))],
      ],
    );
    s.notes([
      "Feriados del calendario laboral (nacionales y locales). Por defecto son rotativos (07:00 a 13:00, sin almuerzo): quien no asiste no tiene falta. Los días cerrados (ej. Navidad) no aparecen porque no se trabaja.",
    ]);
  }

  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: options.openSummary === false ? 1 : 0, visibility: "visible" }];
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
