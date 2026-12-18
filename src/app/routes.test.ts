import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { router } from "./router";

/** F-04 guard: every literal internal link/navigate target in src must
 *  match a real route in router.tsx (no dead destinations like /app/menu). */
const SRC = join(process.cwd(), "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx|ts)$/.test(name) && !name.includes(".test.") ? [p] : [];
  });
}

function routePatterns(): string[][] {
  const router = readFileSync(join(SRC, "app/router.tsx"), "utf8");
  const paths = [...router.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1] as string);
  const patterns: string[][] = [[]];
  // Expand nested children under /app and /platform by prefixing relative paths.
  let prefix = "";
  for (const p of paths) {
    if (p === "*") continue;
    if (p.startsWith("/")) {
      prefix = p === "/app" || p === "/platform" ? p : "";
      patterns.push(p.split("/").filter(Boolean));
    } else {
      patterns.push(`${prefix}/${p}`.split("/").filter(Boolean));
      patterns.push(p.split("/").filter(Boolean)); // public children are root-level
    }
  }
  return patterns;
}

function matches(patterns: string[][], target: string): boolean {
  const segs = target.split("?")[0]?.split("/").filter(Boolean) ?? [];
  return patterns.some(
    (pat) =>
      pat.length === segs.length &&
      pat.every((seg, i) => seg.startsWith(":") || seg === segs[i] || (segs[i] ?? "").includes("${")),
  );
}

describe("internal link destinations (F-04)", () => {
  it("every literal to=/navigate() target resolves to a route", () => {
    const patterns = routePatterns();
    const dead: string[] = [];
    for (const file of files(SRC)) {
      const text = readFileSync(file, "utf8");
      const targets = [
        ...text.matchAll(/to=(?:"(\/[^"]*)"|\{`(\/[^`]*)`\})/g),
        ...text.matchAll(/navigate\((?:"(\/[^"]*)"|`(\/[^`]*)`)/g),
      ].map((m) => (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, "${x}"));
      for (const target of targets) {
        if (target && !matches(patterns, target)) dead.push(`${target} in ${file.replace(SRC, "src")}`);
      }
    }
    expect(dead).toEqual([]);
  });
});

/** FA-FE-02: a failed lazy chunk on any top-level route (onboarding and
 *  platform login were the gaps) must land on the shared reload page,
 *  never a blank screen. */
describe("top-level route error elements (FA-FE-02)", () => {
  // router.routes is typed agnostic (no errorElement); the runtime
  // objects carry it.
  const routes = router.routes as Array<{ path?: string; errorElement?: unknown }>;

  it("every top-level route has an errorElement", () => {
    const missing = routes.filter((route) => !route.errorElement).map((route) => route.path ?? "(shell)");
    expect(missing).toEqual([]);
  });

  it.each(["/onboarding", "/platform/login"])("%s has an errorElement", (path) => {
    const route = routes.find((r) => r.path === path);
    expect(route?.errorElement).toBeTruthy();
  });
});
