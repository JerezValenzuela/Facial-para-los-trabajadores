import { beforeEach, describe, expect, it, vi } from "vitest";
import { isQuickEntryBranch, quickEntryDecision } from "@/lib/kiosk/quick-entry";

// ---------------------------------------------------------------------------
// Reglas puras
// ---------------------------------------------------------------------------
describe("entrada automática: reglas", () => {
  it("solo aplica en Pucará", () => {
    expect(isQuickEntryBranch("pucara")).toBe(true);
    expect(isQuickEntryBranch("rumicucho")).toBe(false);
    expect(isQuickEntryBranch(null)).toBe(false);
    expect(isQuickEntryBranch(undefined)).toBe(false);
  });

  it("solo registra cuando todavía no marcó nada hoy", () => {
    expect(quickEntryDecision({ day_complete: false, next_event: "ENTRADA", seconds_since_last: null }, 60)).toBe("mark_entry");
    // Marcó la salida ayer hace mucho: hoy le toca la entrada.
    expect(quickEntryDecision({ day_complete: false, next_event: "ENTRADA", seconds_since_last: 50_000 }, 60)).toBe("mark_entry");
  });

  it("si sigue frente a la cámara tras marcar, no vuelve a registrar", () => {
    expect(quickEntryDecision({ day_complete: false, next_event: "SALIDA_ALMUERZO", seconds_since_last: 5 }, 60)).toBe("cooldown");
  });

  it("almuerzo, regreso y salida siguen con la prueba de vida", () => {
    for (const next of ["SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"]) {
      expect(quickEntryDecision({ day_complete: false, next_event: next, seconds_since_last: 3600 }, 60)).toBe("needs_liveness");
    }
    expect(quickEntryDecision({ day_complete: true, next_event: null, seconds_since_last: 3600 }, 60)).toBe("needs_liveness");
  });
});

// ---------------------------------------------------------------------------
// Ruta /api/kiosk/entry con una base de datos simulada (no toca Supabase)
// ---------------------------------------------------------------------------
const EMP = "11111111-1111-4111-8111-111111111111";
const state = {
  branchCode: "pucara" as string | null,
  matches: [] as { employee_id: string; full_name: string; distance: number }[],
  events: [] as { employee_id: string; event_type: string; at: number }[],
  registerCalls: 0,
  failed: [] as string[],
  inserts: [] as { table: string; row: Record<string, unknown> }[],
};

function chain(result: () => unknown, table = "") {
  const p: Record<string, unknown> = {};
  for (const m of ["select", "update", "eq", "is", "gt", "lt", "gte"]) p[m] = () => p;
  p.insert = (row: Record<string, unknown>) => {
    state.inserts.push({ table, row });
    return p;
  };
  p.maybeSingle = async () => result();
  p.single = async () => result();
  p.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return p;
}

const fakeDb = {
  from: (table: string) =>
    chain(() => (table === "kiosk_challenges" ? { data: { id: "ch-1" }, error: null } : { data: [], error: null }), table),
  rpc: async (fn: string, args: Record<string, unknown>) => {
    if (fn === "kiosk_match_face") return { data: state.matches, error: null };
    if (fn === "kiosk_employee_status") {
      const mine = state.events.filter((e) => e.employee_id === args.p_employee_id);
      const last = mine[mine.length - 1];
      const order = ["ENTRADA", "SALIDA_ALMUERZO", "REGRESO_ALMUERZO", "SALIDA_FINAL"];
      const next = last ? order[order.indexOf(last.event_type) + 1] ?? null : "ENTRADA";
      return {
        data: [{ day_complete: next === null, next_event: next, seconds_since_last: last ? (Date.now() - last.at) / 1000 : null }],
        error: null,
      };
    }
    if (fn === "kiosk_register_attendance") {
      state.registerCalls += 1;
      // Igual que la función de BD: una sola ENTRADA por día.
      if (state.events.some((e) => e.employee_id === EMP && e.event_type === "ENTRADA")) {
        return { data: null, error: { message: "FUERA_DE_ORDEN" } };
      }
      state.events.push({ employee_id: EMP, event_type: String(args.p_event_type), at: Date.now() });
      return {
        data: [{ employee_id: EMP, occurred_at: new Date().toISOString(), work_date: "2026-12-05", branch_id: "b-pucara" }],
        error: null,
      };
    }
    throw new Error(`rpc inesperado ${fn}`);
  },
};

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => fakeDb }));
vi.mock("@/lib/settings", () => ({
  getSettings: async () => ({ face_match_threshold: 0.5, cooldown_seconds: 60, evidence_enabled: false }),
}));
vi.mock("@/lib/kiosk/mark-result", () => ({
  markResult: async (_row: unknown, eventType: string) => ({ ok: true, eventType, eventLabel: "Entrada", firstName: "Ana", time: "07:00:00", info: null, warn: false }),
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

const desc = (v: number) => Array.from({ length: 128 }, () => v);
const call = async () => {
  const { POST } = await import("@/app/api/kiosk/entry/route");
  const res = await POST(
    new Request("http://x/api/kiosk/entry", {
      method: "POST",
      body: JSON.stringify({ descriptors: [desc(0.1), desc(0.1), desc(0.1)] }),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("ruta de entrada automática", () => {
  beforeEach(() => {
    state.branchCode = "pucara";
    state.matches = [{ employee_id: EMP, full_name: "Ana Pérez", distance: 0.3 }];
    state.events = [];
    state.registerCalls = 0;
    state.failed = [];
    state.inserts = [];
  });

  it("rostro reconocido sin marcaciones hoy: registra UNA entrada", async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("marked");
    expect(state.events).toHaveLength(1);
    expect(state.events[0].event_type).toBe("ENTRADA");
    // Sin reto de giros: el ticket lo crea el servidor, sin pasos de prueba de vida.
    const ticket = state.inserts.find((i) => i.table === "kiosk_challenges");
    expect(ticket?.row.steps).toEqual([]);
  });

  it("si sigue frente a la cámara, los siguientes intentos no marcan otra vez", async () => {
    await call();
    const again = await call();
    const third = await call();
    expect(again.body.status).toBe("cooldown");
    expect(third.body.status).toBe("cooldown");
    expect(state.events).toHaveLength(1);
    expect(state.registerCalls).toBe(1);
  });

  it("rostro sin coincidencia (sobre el umbral): no registra nada", async () => {
    state.matches = [{ employee_id: EMP, full_name: "Ana Pérez", distance: 0.62 }];
    const r = await call();
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("desconocido");
    expect(state.registerCalls).toBe(0);
    expect(state.failed).toContain("cara_desconocida");
  });

  it("dos posibles coincidencias: no registra nada", async () => {
    state.matches.push({ employee_id: "otro", full_name: "Otra Persona", distance: 0.35 });
    const r = await call();
    expect(r.body.code).toBe("ambiguo");
    expect(state.registerCalls).toBe(0);
  });

  it("almuerzo, regreso y salida: pide el flujo normal y no registra", async () => {
    state.events = [{ employee_id: EMP, event_type: "ENTRADA", at: Date.now() - 4 * 3600_000 }];
    const r = await call();
    expect(r.body.status).toBe("needs_liveness");
    expect(state.registerCalls).toBe(0);
  });

  it("Rumicucho (u otra sucursal): no aplica y no registra", async () => {
    state.branchCode = "rumicucho";
    const r = await call();
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("no_aplica");
    expect(state.registerCalls).toBe(0);
  });

  it("si la BD rechaza una segunda entrada (doble envío), no se marca dos veces", async () => {
    state.events = [{ employee_id: EMP, event_type: "ENTRADA", at: Date.now() - 4 * 3600_000 }];
    // Estado desactualizado: el servidor creía que le tocaba entrar.
    const spy = vi.spyOn(fakeDb, "rpc");
    spy.mockImplementationOnce(async () => ({ data: state.matches, error: null }));
    spy.mockImplementationOnce(async () => ({
      data: [{ day_complete: false, next_event: "ENTRADA", seconds_since_last: null }],
      error: null,
    }));
    const r = await call();
    spy.mockRestore();
    expect(r.body.status).toBe("cooldown");
    expect(state.events).toHaveLength(1);
  });
});
