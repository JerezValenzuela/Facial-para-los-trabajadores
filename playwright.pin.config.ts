import { defineConfig } from "@playwright/test";

/**
 * Pruebas E2E del PIN de respaldo contra el Supabase de pruebas LOCAL (tests/db/supabase-local.ts).
 * Estas variables tienen prioridad sobre .env.local: nunca se conecta a producción.
 *   npx playwright test -c playwright.pin.config.ts
 */
export default defineConfig({
  testDir: "./e2e/pin",
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3100", channel: "chrome", viewport: { width: 1366, height: 768 }, bypassCSP: true },
  webServer: {
    command: "npx next dev -p 3100",
    url: "http://localhost:3100/api/kiosk/time",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54399",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_pruebas_locales",
      SUPABASE_SECRET_KEY: "sb_secret_pruebas_locales",
      DEV_MODE: "true",
      CRON_SECRET: "solo-para-pruebas-locales-solo-para-pruebas",
      PIN_PEPPER: "solo-para-pruebas-locales-solo-para-pruebas",
      ALERTS_ENABLED: "false",
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_CHAT_ID: "",
    },
  },
});
