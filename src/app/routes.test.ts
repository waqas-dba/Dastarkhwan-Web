import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** F-04 guard: every literal internal link/navigate target in src must
 *  match a real route in router.tsx (no dead destinations like /app/menu).
 *
 *  CI-timeout fix (2027-01-02, FE d7d9df3 red): this file used to
 *  `import { router } from "./router"` only to read errorElement off the
 *  runtime route objects. That drags the whole eager router graph
 *  (shells, customDomain, shopRoute/shopLinks, react-router) into the
 *  test worker, and the literal scan below then ran a recursive
 *  statSync-per-file walk + two regexes over every src file inside the
 *  default 5s vitest testTimeout (no testTimeout is configured in
 *  vite.config.ts). Measured 1,387ms for the scan alone on a loaded
 *  local box; under CI, where ~1,400 tests share a 2–4 vCPU runner
 *  across vitest forks, that margin is not safe. So: parse router.tsx
 *  as text (same source the route patterns already came from), walk
 *  with Dirent (no statSync), skip files with no link literal before
 *  regexing, and answer exact targets from a Set. Assertions are
 *  unchanged in strength — see the errorElement note below. */
const SRC = join(process.cwd(), "src");
const ROUTER_TEXT = readFileSync(join(SRC, "app/router.tsx"), "utf8");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) return files(p);
    return /\.(tsx|ts)$/.test(entry.name) && !entry.name.includes(".test.") ? [p] : [];
  });
}

function routePatterns(): string[][] {
  const paths = [...ROUTER_TEXT.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1] as string);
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

const PATTERNS = routePatterns();
/** Exact (parameter-free) patterns for O(1) hits; the segment scan
 *  below only runs for targets no exact pattern answers. */
const EXACT = new Set(
  PATTERNS.filter((pat) => pat.every((seg) => !seg.startsWith(":"))).map((pat) => pat.join("/")),
);
const BY_LENGTH = new Map<number, string[][]>();
for (const pat of PATTERNS) {
  const bucket = BY_LENGTH.get(pat.length) ?? [];
  bucket.push(pat);
  BY_LENGTH.set(pat.length, bucket);
}

function matches(target: string): boolean {
  const segs = target.split("?")[0]?.split("/").filter(Boolean) ?? [];
  if (EXACT.has(segs.join("/"))) return true;
  return (BY_LENGTH.get(segs.length) ?? []).some((pat) =>
    pat.every((seg, i) => seg.startsWith(":") || seg === segs[i] || (segs[i] ?? "").includes("${")),
  );
}

describe("internal link destinations (F-04)", () => {
  // Explicit ceiling, justified above: a whole-src scan is legitimately
  // slower than a unit test, and CI forks contend for CPU. 20s is a
  // hang guard, not the expected duration (well under 1s unloaded
  // after the optimisation); the assertion itself is unchanged.
  it(
    "every literal to=/navigate() target resolves to a route",
    () => {
      const dead: string[] = [];
      for (const file of files(SRC)) {
        const text = readFileSync(file, "utf8");
        if (!text.includes("to=") && !text.includes("navigate(")) continue;
        // One combined pass (was two matchAll sweeps per file). It also
        // catches to=`…` / navigate({`…`}), which are not valid syntax
        // today — a superset of the old targets, never a subset.
        const targets = [...text.matchAll(/(?:to=|navigate\()(?:"(\/[^"]*)"|\{?`(\/[^`]*)`\}?)/g)].map(
          (m) => {
            const raw = m[1] ?? m[2] ?? "";
            return raw.includes("${") ? raw.replace(/\$\{[^}]*\}/g, "${x}") : raw;
          },
        );
        for (const target of targets) {
          if (target && !matches(target)) dead.push(`${target} in ${file.replace(SRC, "src")}`);
        }
      }
      expect(dead).toEqual([]);
    },
    20_000,
  );
});

/** FA-FE-02: a failed lazy chunk on any top-level route (onboarding and
 *  platform login were the gaps) must land on the shared reload page,
 *  never a blank screen.
 *
 *  Parsed from router.tsx text instead of the imported router (see the
 *  CI-timeout note above). Top-level route objects are the entries at
 *  two-space indent inside createBrowserRouter([...]); children sit
 *  deeper. A chunk only counts as covered when `errorElement:` appears
 *  before its `children:` (or anywhere in a childless entry), so a
 *  child's errorElement can never mask a missing top-level one — at
 *  least as strong as the old runtime check, which read the same
 *  objects this text defines. If the router's formatting changes so
 *  this parse finds too few entries, the count assertion fails loudly
 *  instead of silently passing. */
function topLevelRoutes(): { path: string; hasErrorElement: boolean }[] {
  const start = ROUTER_TEXT.indexOf("createBrowserRouter([");
  expect(start, "createBrowserRouter([ not found in router.tsx").toBeGreaterThanOrEqual(0);
  const body = ROUTER_TEXT.slice(start);
  const chunks = body.split(/\n(?= {2}\{)/).slice(1);
  return chunks.map((chunk) => {
    const childrenAt = chunk.indexOf("children:");
    const head = childrenAt >= 0 ? chunk.slice(0, childrenAt) : chunk;
    return {
      path: /path:\s*"([^"]+)"/.exec(head)?.[1] ?? "(shell)",
      hasErrorElement: /errorElement:/.test(head),
    };
  });
}

describe("top-level route error elements (FA-FE-02)", () => {
  const routes = topLevelRoutes();

  it("parses every top-level route (guard against a silent empty parse)", () => {
    // Public/Auth/Storefront shells, onboarding, /app, platform login,
    // /platform, /home, catch-all — at least these nine must be found.
    expect(routes.length).toBeGreaterThanOrEqual(9);
  });

  it("every top-level route has an errorElement", () => {
    const missing = routes.filter((route) => !route.hasErrorElement).map((route) => route.path);
    expect(missing).toEqual([]);
  });

  it.each(["/onboarding", "/platform/login"])("%s has an errorElement", (path) => {
    const route = routes.find((r) => r.path === path);
    expect(route?.hasErrorElement).toBe(true);
  });
});
