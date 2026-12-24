import { beforeEach, describe, expect, it, vi } from "vitest";
import { isFrontalBranch } from "@/lib/kiosk/frontal";

describe("identificación de frente: sucursales", () => {
  it("solo Pucará identifica de frente", () => {
    expect(isFrontalBranch("pucara")).toBe(true);
    expect(isFrontalBranch("rumicucho")).toBe(false);
    expect(isFrontalBranch(null)).toBe(false);
    expect(isFrontalBranch(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Rutas /api/kiosk/frontal y /api/kiosk/mark con una BD simulada (no toca Supabase)
// ---------------------------------------------------------------------------
const EMP = "11111111-1111-4111-8111-111111111111";
const TICKET = "33333333-3333-4333-8333-333333333333";
type Ev = { event_type: string; occurred_at: string; work_date: string };
const state = {
  branchCode: "pucara" as string | null,
  matches: [] as { employee_id: string; full_name: string; distance: number }[],
  events: [] as Ev[],
  ticket: null as null | { employee_id: string | null; identified_at: string | null; marked_at: string | null; steps: unknown },
  registerCalls: 0,
  failed: [] as string[],
};
const TODAY = "2026-12-07"; // lunes

function chain(table: string) {
  let mode: "select" | "insert" | "update" = "select";
  let payload: Record<string, unknown> = {};
  const p: Record<string, unknown> = {};
  for (const m of ["eq", "is", "gt", "lt", "gte"]) p[m] = () => p;
  p.select = () => p;
  p.insert = (row: Record<string, unknown>) => {
    mode = "insert";
    payload = row;
    return p;
  };
  p.update = (row: Record<string, unknown>) => {
    mode = "update";
    payload = row;
    return p;
  };
  const result = () => {
    if (table === "kiosk_challenges") {
      if (mode === "insert") {
        state.ticket = { employee_id: null, identified_at: null, marked_at: null, steps: payload.steps };
        return { data: { id: TICKET }, error: null };
      }
      if (mode === "update" && state.ticket) Object.assign(state.ticket, payload);
      return { data: state.ticket ? { id: TICKET, employee_id: state.ticket.employee_id } : null, error: null };
    }
    if (table === "attendance_events") return { data: state.events, error: null };
    if (table === "employees") return { data: { no_lunch_days: [6] }, error: null };
    return { data: null, error: null };
  };
  p.maybeSingle = async () => result();
  p.single = async () => result();
  p.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return p;
}

const ORDER = ["ENTRADA", "SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"];
const fakeDb = {
  from: (table: string) => chain(table),
  rpc: async (fn: string, args: Record<string, unknown>) => {
    // Base SIN la migración del PIN (0022): la app debe comportarse exactamente como antes.
    if (fn === "kiosk_identify_face") return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    if (fn === "kiosk_match_face") return { data: state.matches, error: null };
    if (fn === "kiosk_employee_status") {
      const last = state.events[state.events.length - 1];
      const next = last ? (ORDER[ORDER.indexOf(last.event_type) + 1] ?? null) : "ENTRADA";
      return { data: [{ day_complete: next === null, next_event: next, seconds_since_last: last ? 3600 : null }], error: null };
    }
    if (fn === "kiosk_register_attendance") {
      // Igual que la función de BD: ticket identificado, de un solo uso, y orden obligatorio.
      state.registerCalls += 1;
      if (!state.ticket?.identified_at || !state.ticket.employee_id) return { data: null, error: { message: "TICKET_INVALIDO" } };
      if (state.ticket.marked_at) return { data: null, error: { message: "TICKET_USADO" } };
      const last = state.events[state.events.length - 1]?.event_type ?? null;
      const expected = last ? ORDER[ORDER.indexOf(last) + 1] : "ENTRADA";
      const ok = args.p_event_type === expected || (last === "ENTRADA" && args.p_event_type === "SALIDA_FINAL");
      if (!ok) return { data: null, error: { message: "FUERA_DE_ORDEN" } };
      // Horas fijas de la mañana (07:00, 12:00, 13:00, 17:00 en Ecuador): la prueba no depende del reloj.
      const at = [`${TODAY}T12:00:00Z`, `${TODAY}T17:00:00Z`, `${TODAY}T18:00:00Z`, `${TODAY}T22:00:00Z`][state.events.length];
      state.ticket.marked_at = at;
      state.events.push({ event_type: String(args.p_event_type), occurred_at: at, work_date: TODAY });
      return { data: [{ employee_id: EMP, occurred_at: at, work_date: TODAY, branch_id: "b-pucara" }], error: null };
    }
    throw new Error(`rpc inesperado ${fn}`);
  },
};

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => fakeDb }));
vi.mock("@/lib/time", async (orig) => ({ ...(await orig<typeof import("@/lib/time")>()), todayInTz: () => TODAY }));
vi.mock("@/lib/settings", () => ({
  getSettings: async () => ({
    face_match_threshold: 0.5,
    cooldown_seconds: 60,
    evidence_enabled: false,
    evidence_cleanup_enabled: true,
    no_lunch_after_time: "12:30:00",
  }),
}));
vi.mock("@/lib/kiosk/mark-result", () => ({
  markResult: async (_row: unknown, eventType: string) => ({ ok: true, eventType, firstName: "Ana", time: "07:00:00", info: null, warn: false }),
}));
vi.mock("@/lib/kiosk/guard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    kioskError: (status: number, code: string, message: string) => NextResponse.json({ ok: false, code, message }, { status }),
    readJsonBody: async (req: Request) => req.json(),
    logFailedAttempt: async (a: { reason: string }) => {
      state.failed.push(a.reason);
    },
    kioskGuard: async () => ({
      ok: true,
      ctx: {
        ip: "10.0.0.1",
        userAgent: "test",
        branchId: state.branchCode ? `b-${state.branchCode}` : null,
        branchName: null,
        branchCode: state.branchCode,
        devMode: false,
      },
    }),
  };
});

const desc = () => Array.from({ length: 128 }, () => 0.1);
async function lookAtCamera() {
  const { POST } = await import("@/app/api/kiosk/frontal/route");
  const res = await POST(new Request("http://x/api/kiosk/frontal", { method: "POST", body: JSON.stringify({ descriptors: [desc(), desc(), desc()] }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
async function press(eventType: string, ticket = TICKET) {
  const { POST } = await import("@/app/api/kiosk/mark/route");
  const res = await POST(new Request("http://x/api/kiosk/mark", { method: "POST", body: JSON.stringify({ ticket, eventType }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const options = (b: Record<string, unknown>) =>
  (b.options as { event: string; status: string }[]).map((o) => `${o.event}:${o.status}`);

describe("Pucará: mirar de frente solo identifica; el botón guarda", () => {
  beforeEach(() => {
    state.branchCode = "pucara";
    state.matches = [{ employee_id: EMP, full_name: "Ana Pérez", distance: 0.3 }];
    state.events = [];
    state.ticket = null;
    state.registerCalls = 0;
    state.failed = [];
  });

  it("al reconocer muestra el nombre y los botones, SIN guardar nada", async () => {
    const r = await lookAtCamera();
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("identified");
    expect((r.body.employee as { firstName: string }).firstName).toBe("Ana");
    expect(r.body.ticket).toBe(TICKET);
    expect(options(r.body)).toContain("ENTRADA:available");
    expect(state.registerCalls).toBe(0);
    expect(state.events).toHaveLength(0);
    // Sin reto de giros: el ticket no tiene pasos de prueba de vida.
    expect(state.ticket?.steps).toEqual([]);
  });

  it("pulsar el botón guarda UNA sola marcación (el mismo ticket no sirve dos veces)", async () => {
    await lookAtCamera();
    const first = await press("ENTRADA");
    expect(first.status).toBe(200);
    const again = await press("ENTRADA");
    expect(again.status).toBe(409);
    const other = await press("SALIDA_ALMUERZO");
    expect(other.status).toBe(409);
    expect(state.events.map((e) => e.event_type)).toEqual(["ENTRADA"]);
  });

  it("las cuatro marcaciones del día, cada una mirando de frente y pulsando su botón", async () => {
    for (const ev of ORDER) {
      const seen = await lookAtCamera();
      expect(seen.body.status).toBe("identified");
      expect(options(seen.body)).toContain(`${ev}:available`);
      expect(state.registerCalls).toBe(ORDER.indexOf(ev)); // mirar no guarda
      const r = await press(ev);
      expect(r.status).toBe(200);
    }
    expect(state.events.map((e) => e.event_type)).toEqual(ORDER);
    const done = await lookAtCamera();
    expect(done.body.status).toBe("complete");
  });

  it("se respeta el orden: tras Entrar no se puede Regresar del almuerzo", async () => {
    await lookAtCamera();
    await press("ENTRADA");
    const seen = await lookAtCamera();
    expect(options(seen.body)).toContain("REGRESO_ALMUERZO:locked");
    const r = await press("REGRESO_ALMUERZO");
    expect(r.status).toBe(409);
    expect(state.events).toHaveLength(1);
  });

  it("rostro sin coincidencia (sobre el umbral): no identifica ni guarda", async () => {
    state.matches = [{ employee_id: EMP, full_name: "Ana Pérez", distance: 0.62 }];
    const r = await lookAtCamera();
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("desconocido");
    expect(state.ticket?.employee_id).toBeNull();
    expect(state.failed).toContain("cara_desconocida");
    // Sin identificación, el botón no puede guardar nada.
    expect((await press("ENTRADA")).status).toBe(409);
    expect(state.events).toHaveLength(0);
  });

  it("dos posibles coincidencias: no identifica", async () => {
    state.matches.push({ employee_id: "otro", full_name: "Otra Persona", distance: 0.35 });
    const r = await lookAtCamera();
    expect(r.body.code).toBe("ambiguo");
    expect(state.ticket?.employee_id).toBeNull();
  });

  it("Rumicucho: no puede usar la identificación de frente", async () => {
    state.branchCode = "rumicucho";
    const r = await lookAtCamera();
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("no_aplica");
    expect(state.ticket).toBeNull();
  });
});
