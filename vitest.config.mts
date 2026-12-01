import { defineConfig } from "vitest/config";

// Only the pure files are tested: date arithmetic and reading what an outside service said. Those are
// the two places a wrong answer hides until it costs something. Anything that needs the database or the
// internet is checked by using the app, as the rest of Pearl OS is.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
