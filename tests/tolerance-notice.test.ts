import { describe, expect, it } from "vitest";
import { toleranceNoticeFor } from "@/lib/attendance/tolerance-notice";
import { toleranceFor } from "@/lib/attendance/tolerance";
import { todayInTz } from "@/lib/time";

const PERIODS = [
  { starts_on: "2000-01-01", entry_tolerance_minutes: 10, lunch_tolerance_minutes: 10 },
  { starts_on: "2026-10-30", entry_tolerance_minutes: 5, lunch_tolerance_minutes: 5 },
  { starts_on: "2027-01-01", entry_tolerance_minutes: 7, lunch_tolerance_minutes: 5 },
  { starts_on: "2027-01-04", entry_tolerance_minutes: 3, lunch_tolerance_minutes: 5 },
];
const FALLBACK = { entry: 5, lunch: 5 };

describe("aviso del cambio de tolerancia", () => {
  it("solo sale el 1, 2 y 3 de enero de 2027", () => {
    expect(toleranceNoticeFor("2026-12-31")).toBeNull();
    expect(toleranceNoticeFor("2027-01-01")).toEqual({ from: 5, to: 7, next: 3 });
    expect(toleranceNoticeFor("2027-01-02")).toEqual({ from: 5, to: 7, next: 3 });
    expect(toleranceNoticeFor("2027-01-03")).toEqual({ from: 5, to: 7, next: 3 });
    expect(toleranceNoticeFor("2027-01-04")).toBeNull();
    expect(toleranceNoticeFor("2028-01-01")).toBeNull();
  });

  it("el 31 de diciembre sale por adelantado, solo en la salida y el regreso del almuerzo", () => {
    const early = { from: 5, to: 7, next: 3, early: true };
    expect(toleranceNoticeFor("2026-12-31", "SALIDA_ALMUERZO")).toEqual(early);
    expect(toleranceNoticeFor("2026-12-31", "REGRESO_ALMUERZO")).toEqual(early);
    expect(toleranceNoticeFor("2026-12-31", "ENTRADA")).toBeNull();
    expect(toleranceNoticeFor("2026-12-31", "SALIDA_FINAL")).toBeNull();
    expect(toleranceNoticeFor("2026-12-30", "SALIDA_ALMUERZO")).toBeNull();
  });

  it("usa la fecha de Ecuador en los bordes del día", () => {
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-01T04:59:59Z")))).toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-01T05:00:00Z")))).not.toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-04T04:59:59Z")))).not.toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-04T05:00:00Z")))).toBeNull();
  });

  it("la entrada tiene 7 minutos del 1 al 3 de enero y 3 desde el 4; antes y el almuerzo quedan en 5", () => {
    expect(toleranceFor(PERIODS, "2026-12-31", FALLBACK)).toEqual({ entry: 5, lunch: 5 });
    expect(toleranceFor(PERIODS, "2027-01-01", FALLBACK)).toEqual({ entry: 7, lunch: 5 });
    expect(toleranceFor(PERIODS, "2027-01-03", FALLBACK)).toEqual({ entry: 7, lunch: 5 });
    expect(toleranceFor(PERIODS, "2027-01-04", FALLBACK)).toEqual({ entry: 3, lunch: 5 });
  });
});
