/**
 * Drift guard: this project standardizes on Base UI (@base-ui/react) via the
 * base-nova registry. Radix UI must not come back — not as a dependency, not
 * as an import, not as the configured shadcn style. See docs/ui.md.
 */

// Vite-native source read: every file under src/ as a string, no node types.
const srcFiles = import.meta.glob<string>("./**/*.{ts,tsx,css}", {
  query: "?raw",
  import: "default",
  eager: true,
});

test("no source file imports or references radix-ui", () => {
  const offenders = Object.keys(srcFiles)
    .filter((f) => !f.endsWith("radix-drift-guard.test.ts")) // this file mentions radix by design
    .filter((f) => /["'](@?radix-ui)/.test(srcFiles[f]));
  expect(offenders).toEqual([]);
});

test("package.json has no radix dependency", () => {
  const raw = import.meta.glob<string>("../package.json", {
    query: "?raw",
    import: "default",
    eager: true,
  })["../package.json"];
  const pkg = JSON.parse(raw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const deps = Object.keys({
    ...pkg.dependencies,
    ...pkg.devDependencies,
  }).filter((name) => /radix/i.test(name));
  expect(deps).toEqual([]);
});

test("components.json stays on a base-* style", () => {
  const raw = import.meta.glob<string>("../components.json", {
    query: "?raw",
    import: "default",
    eager: true,
  })["../components.json"];
  const cfg = JSON.parse(raw) as { style: string };
  expect(cfg.style).toMatch(/^base-/);
});
