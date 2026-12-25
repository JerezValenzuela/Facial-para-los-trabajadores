import { defineConfig, devices } from "@playwright/test";

/**
 * Pruebas E2E del modo demostración (datos simulados, sin base de datos real).
 * Usa el Chrome instalado en el equipo (no descarga navegadores).
 *   npx playwright test
 */
export default defineConfig({
  testDir: "./e2e",
  // Las del PIN de respaldo usan su propio servidor de pruebas (playwright.pin.config.ts).
  testIgnore: "pin/**",
  timeout: 60_000,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    channel: "chrome",
    trace: "off",
  },
  projects: [
    { name: "escritorio", use: { viewport: { width: 1366, height: 900 } } },
    // Android (Samsung Galaxy S-series aprox.): pantalla táctil y ancho de teléfono.
    { name: "android", use: { ...devices["Galaxy S9+"], channel: "chrome" } },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000/demo",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
