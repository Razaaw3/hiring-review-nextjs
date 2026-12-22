import { defineConfig } from "@playwright/test";

// Run `npm run build` first: the tests open the built app, with a stand-in for the AI.
export default defineConfig({
  testDir: "tests/e2e",
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    channel: "chrome",
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
  },
});
