import "server-only";
import { cookies } from "next/headers";
import { calendarEntrySchema, toCalendarEntry } from "@/lib/attendance/calendar-schema";
import type { CalendarEntry } from "@/lib/attendance/jornada";

/** Cambios del calendario hechos en la DEMOSTRACIÓN: viven solo en una cookie del navegador. */
export const DEMO_COOKIE = "jc_demo_calendario";
export const DEMO_MAX_CHANGES = 10;

export async function readDemoOverrides(): Promise<CalendarEntry[]> {
  const raw = (await cookies()).get(DEMO_COOKIE)?.value;
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown[];
    if (!Array.isArray(list)) return [];
    const out: CalendarEntry[] = [];
    for (const item of list.slice(0, DEMO_MAX_CHANGES)) {
      const id = (item as { id?: unknown })?.id;
      if (typeof id !== "string" || !/^demo-[\w-]{1,60}$|^feriado-\d{4}-\d{2}-\d{2}$/.test(id)) continue;
      // Se vuelve a validar todo lo que viene del navegador.
      const parsed = calendarEntrySchema.safeParse({ ...(item as object), id: null });
      if (parsed.success) out.push(toCalendarEntry(parsed.data, id));
    }
    return out;
  } catch {
    return [];
  }
}

export async function writeDemoOverrides(list: CalendarEntry[]): Promise<void> {
  (await cookies()).set(DEMO_COOKIE, JSON.stringify(list.slice(-DEMO_MAX_CHANGES)), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/demo",
    maxAge: 60 * 60 * 24,
  });
}

export async function clearDemoOverrides(): Promise<void> {
  (await cookies()).delete({ name: DEMO_COOKIE, path: "/demo" });
}
