#!/usr/bin/env node
/** Bundle budget gate (G-17/H-10): fail CI when the customer first
 *  load grows past budget. Budgets are gzip sizes; raise only with a
 *  recorded reason.
 *
 *  First load is measured from dist/index.html itself — the entry
 *  script, its modulepreload chunks and the classic boot scripts —
 *  i.e. exactly the JS a browser downloads before first paint.
 *  (2026-12-26 correction: the previous name-regex measurement,
 *  /^(index|vendor-)/ over dist/assets, also counted lazy chunks
 *  that merely share those names — vendor-forms (39.0 KB gzip, only
 *  loaded by lazy form pages) and two barrel-named shared "index"
 *  chunks (map editor 12.1 KB, shared components 4.9 KB) — none of
 *  which a customer downloads on first load. It read 170.0 KB
 *  against the 170 KB budget with 17 bytes of headroom locally and
 *  tipped over in CI on gzip variance, while the real first load
 *  was 115.2 KB. The budget below is tightened to match the real
 *  measurement so management code still cannot creep back in: the
 *  tenant shell alone is ~9.9 KB gzip and would trip it.) */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";

const FIRST_LOAD_BUDGET_KB = 122;
const BUDGETS = [
  { name: "storefront menu chunk", match: /^StorefrontPage-/, maxGzipKb: 16 },
  { name: "any single chunk", match: /.*/, maxGzipKb: 320 },
];

const distDir = path.resolve("dist");
const assetsDir = path.join(distDir, "assets");
const indexHtml = path.join(distDir, "index.html");
if (!existsSync(assetsDir) || !existsSync(indexHtml)) {
  console.error("dist missing — run npm run build first");
  process.exit(1);
}

const gzipKb = (file) => gzipSync(readFileSync(file)).length / 1024;
let failed = false;

// --- Customer first load: JS referenced by index.html ---
const html = readFileSync(indexHtml, "utf8");
const firstLoadRefs = [
  ...html.matchAll(/<script[^>]+src="([^"]+\.js)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+\.js)"/g),
  ...html.matchAll(/<link[^>]+href="([^"]+\.js)"[^>]+rel="modulepreload"/g),
].map((m) => m[1]);
const firstLoadFiles = [...new Set(firstLoadRefs)]
  .filter((ref) => ref.startsWith("/"))
  .map((ref) => path.join(distDir, ref));
if (firstLoadFiles.length === 0 || firstLoadFiles.some((f) => !existsSync(f))) {
  console.error("could not resolve first-load JS from dist/index.html — refusing to pass blind");
  process.exit(1);
}
const firstLoadSizes = firstLoadFiles
  .map((f) => ({ f: path.relative(distDir, f), kb: gzipKb(f) }))
  .sort((a, b) => b.kb - a.kb);
const firstLoadTotal = firstLoadSizes.reduce((n, s) => n + s.kb, 0);
console.log(
  `entry+vendor (customer first load): ${firstLoadTotal.toFixed(1)} KB gzip (budget ${FIRST_LOAD_BUDGET_KB} KB) — ${firstLoadSizes.length} chunks`,
);
for (const s of firstLoadSizes) console.log(`  ${s.f} ${s.kb.toFixed(1)}KB`);
if (firstLoadTotal > FIRST_LOAD_BUDGET_KB) {
  failed = true;
  console.error("  OVER BUDGET: first-load JS grew — lazy-split it or record a reason to raise");
}

// --- Chunk-family budgets over dist/assets ---
const files = readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
for (const budget of BUDGETS) {
  const matched = files.filter((f) => budget.match.test(f));
  const sizes = matched.map((f) => ({ f, kb: gzipKb(path.join(assetsDir, f)) }));
  const total = budget.name.startsWith("any") ? Math.max(0, ...sizes.map((s) => s.kb)) : sizes.reduce((n, s) => n + s.kb, 0);
  console.log(`${budget.name}: ${total.toFixed(1)} KB gzip (budget ${budget.maxGzipKb} KB) — ${matched.length} chunks`);
  if (total > budget.maxGzipKb) { failed = true; console.error(`  OVER BUDGET: ${sizes.sort((a,b)=>b.kb-a.kb).slice(0,5).map(s=>`${s.f} ${s.kb.toFixed(1)}KB`).join(", ")}`); }
}
process.exit(failed ? 1 : 0);
