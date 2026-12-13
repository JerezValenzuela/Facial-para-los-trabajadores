/**
 * Precarga del calendario laboral v2 en TypeScript: es la MISMA que inserta la
 * migración 20261214000020_calendario_laboral.sql. La usan las pruebas y el modo
 * de demostración (datos simulados). Una prueba verifica que ambas coincidan.
 */
import type { BranchScheduleRow, CalendarEntry, EmployeeDayRow } from "./jornada";

/** Feriados precargados (fechas efectivas de descanso, con traslados). */
export const HOLIDAY_SEED: Omit<CalendarEntry, "id" | "staff">[] = [
  h("2026-12-07", "Fundación de Quito (trasladado)", "feriado_local", false,
    "Feriado local de Quito, trasladado del domingo 06/12. Cargado INACTIVO: es una fecha pasada y activarlo cambia sus resultados. No figura en el calendario nacional; confirmar con la ordenanza o decreto."),
  closedDay("2026-12-25", "Navidad", "Cerrado por defecto. Se puede cambiar a feriado laborable desde Calendario laboral."),
  h("2027-01-01", "Año Nuevo", "feriado_nacional"),
  h("2027-02-08", "Carnaval", "feriado_nacional"),
  h("2027-02-09", "Carnaval", "feriado_nacional"),
  h("2027-03-26", "Viernes Santo", "feriado_nacional"),
  h("2027-04-30", "Día del Trabajo (trasladado)", "feriado_nacional", true, "Trasladado del sábado 01/05."),
  h("2027-05-24", "Batalla de Pichincha", "feriado_nacional"),
  h("2027-08-09", "Primer Grito de Independencia (trasladado)", "feriado_nacional", true, "Trasladado del martes 10/08."),
  h("2027-10-08", "Independencia de Guayaquil (trasladado)", "feriado_nacional", true, "Trasladado del sábado 09/10."),
  h("2027-11-01", "Independencia de Cuenca (trasladado)", "feriado_nacional", true, "Trasladado del miércoles 03/11."),
  h("2027-11-02", "Día de los Difuntos", "feriado_nacional"),
  h("2027-12-06", "Fundación de Quito", "feriado_local", true,
    "Feriado local previsto. No figura en el calendario nacional; confirmar con la ordenanza o decreto."),
  closedDay("2027-12-25", "Navidad", "Sábado. La Navidad no se traslada. Cerrado por defecto; se puede cambiar desde Calendario laboral."),
];

function h(
  date: string,
  name: string,
  kind: "feriado_nacional" | "feriado_local",
  active = true,
  notes: string | null = null,
): Omit<CalendarEntry, "id" | "staff"> {
  return {
    date, branchId: null, name, kind, entryTime: "07:00", exitTime: "13:00", lunchEnabled: false,
    lunchMinutes: null, toleranceMinutes: 5, mode: "rotativa", notes, active,
  };
}

function closedDay(date: string, name: string, notes: string): Omit<CalendarEntry, "id" | "staff"> {
  return {
    date, branchId: null, name, kind: "cerrado", entryTime: null, exitTime: null, lunchEnabled: false,
    lunchMinutes: null, toleranceMinutes: null, mode: "rotativa", notes, active: true,
  };
}

export function seedCalendar(): CalendarEntry[] {
  return HOLIDAY_SEED.map((c) => ({ ...c, id: `feriado-${c.date}`, staff: [] }));
}

/** Horario general: L–V 07–17 con almuerzo; sábado 07–13; domingo Pucará 08–12 rotativo, Rumicucho cerrado. */
export function seedBranchSchedules(b: { pucara: string; rumicucho: string }, validFrom: string): BranchScheduleRow[] {
  const rows: BranchScheduleRow[] = [];
  for (const [code, id] of [["pucara", b.pucara], ["rumicucho", b.rumicucho]] as const) {
    for (let dow = 1; dow <= 7; dow++) {
      const sunday = dow === 7;
      const open = !sunday || code === "pucara";
      rows.push({
        branchId: id,
        isoDow: dow,
        validFrom,
        isOpen: open,
        entryTime: !open ? null : sunday ? "08:00" : "07:00",
        exitTime: !open ? null : sunday ? "12:00" : dow === 6 ? "13:00" : "17:00",
        lunchEnabled: dow <= 5,
        lunchMinutes: dow <= 5 ? 60 : null,
        mode: sunday ? "rotativa" : "obligatoria",
      });
    }
  }
  return rows;
}

/** Jornada tipo "Juan Carlos Jerez": L–V no trabaja; sábado sucursal A 07–13; domingo sucursal B 08–12 (obligatorios). */
export function weekendWorkerDays(
  employeeId: string,
  saturdayBranch: string,
  sundayBranch: string,
  validFrom: string,
): EmployeeDayRow[] {
  return [1, 2, 3, 4, 5, 6, 7].map((dow) => ({
    employeeId,
    isoDow: dow,
    validFrom,
    works: dow >= 6,
    branchId: dow === 6 ? saturdayBranch : dow === 7 ? sundayBranch : null,
    entryTime: dow === 6 ? "07:00" : dow === 7 ? "08:00" : null,
    exitTime: dow === 6 ? "13:00" : dow === 7 ? "12:00" : null,
    lunchEnabled: false,
    lunchMinutes: null,
    mandatory: dow >= 6,
    active: true,
    notes: dow >= 6 ? "Asistencia obligatoria" : "No trabaja este día",
  }));
}
