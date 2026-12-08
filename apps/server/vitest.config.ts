import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    globals: true,
  },
  resolve: {
    alias: {
      "@": path.resolve("./src"),
      "@tgarchive/shared": path.resolve("../../packages/shared/src/index.ts"),
    },
  },
});
