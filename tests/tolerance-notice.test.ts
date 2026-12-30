import { describe, expect, it } from "vitest";
import { toleranceNoticeFor } from "@/lib/attendance/tolerance-notice";
import { toleranceFor } from "@/lib/attendance/tolerance";
import { todayInTz } from "@/lib/time";

const PERIODS = [
  { starts_on: "2000-01-01", entry_tolerance_minutes: 10, lunch_tolerance_minutes: 10 },
  { starts_on: "2026-10-30", entry_tolerance_minutes: 5, lunch_tolerance_minutes: 5 },
  { starts_on: "2027-01-01", entry_tolerance_minutes: 3, lunch_tolerance_minutes: 5 },
];
const FALLBACK = { entry: 5, lunch: 5 };

describe("aviso del cambio de tolerancia", () => {
  it("solo sale el 1 y el 2 de enero de 2027", () => {
    expect(toleranceNoticeFor("2026-12-31")).toBeNull();
    expect(toleranceNoticeFor("2027-01-01")).toEqual({ from: 5, to: 3 });
    expect(toleranceNoticeFor("2027-01-02")).toEqual({ from: 5, to: 3 });
    expect(toleranceNoticeFor("2027-01-03")).toBeNull();
    expect(toleranceNoticeFor("2028-01-01")).toBeNull();
  });

  it("usa la fecha de Ecuador en los bordes del día", () => {
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-01T04:59:59Z")))).toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-01T05:00:00Z")))).not.toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-03T04:59:59Z")))).not.toBeNull();
    expect(toleranceNoticeFor(todayInTz(new Date("2027-01-03T05:00:00Z")))).toBeNull();
  });

  it("la entrada baja a 3 minutos desde el 1 de enero; antes y el almuerzo quedan en 5", () => {
    expect(toleranceFor(PERIODS, "2026-12-31", FALLBACK)).toEqual({ entry: 5, lunch: 5 });
    expect(toleranceFor(PERIODS, "2027-01-01", FALLBACK)).toEqual({ entry: 3, lunch: 5 });
    expect(toleranceFor(PERIODS, "2027-01-03", FALLBACK)).toEqual({ entry: 3, lunch: 5 });
  });
});
