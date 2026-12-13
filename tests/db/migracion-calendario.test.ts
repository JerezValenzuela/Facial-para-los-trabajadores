import { describe, expect, it } from "vitest";
import { freshDb } from "./pglite";

describe("smoke", () => {
  it("aplica todas las migraciones", async () => {
    const db = await freshDb();
    const r = await db.query("select count(*)::int n from public.work_calendar");
    expect(r.rows).toBeDefined();
  }, 120000);
});
