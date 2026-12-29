import { defineConfig } from "vitest/config";
import path from "node:path";

// The real-browser test (npm run test:browser). Needs `npm run build:fake`
// first; kept apart from the unit tests so those stay fast.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  test: { environment: "node", include: ["e2e/**/*.browser.ts"], testTimeout: 300_000, hookTimeout: 120_000 },
});
