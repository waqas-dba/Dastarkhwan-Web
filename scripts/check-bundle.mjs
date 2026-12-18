#!/usr/bin/env node
/** Bundle budget gate (G-17/H-10): fail CI when the entry/storefront
 *  JS grows past budget. Budgets are gzip sizes of dist/assets/*.js
 *  grouped by chunk family; raise only with a recorded reason. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";

const BUDGETS = [
  // E-15: customer first load. Tenant shell split out 2026-12-17:
  // measured 166.1 -> 143.4 KB gzip; budget tightened from 260 so the
  // tenant shell (or any management code) cannot creep back in.
  { name: "entry+vendor (customer first load)", match: /^(index|vendor-)/, maxGzipKb: 170 },
  { name: "storefront menu chunk", match: /^StorefrontPage-/, maxGzipKb: 16 },
  { name: "any single chunk", match: /.*/, maxGzipKb: 320 },
];
const dir = path.resolve("dist/assets");
if (!existsSync(dir)) { console.error("dist/assets missing — run npm run build first"); process.exit(1); }
const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
let failed = false;
for (const budget of BUDGETS) {
  const matched = files.filter((f) => budget.match.test(f));
  const sizes = matched.map((f) => ({ f, kb: gzipSync(readFileSync(path.join(dir, f))).length / 1024 }));
  const total = budget.name.startsWith("any") ? Math.max(0, ...sizes.map((s) => s.kb)) : sizes.reduce((n, s) => n + s.kb, 0);
  console.log(`${budget.name}: ${total.toFixed(1)} KB gzip (budget ${budget.maxGzipKb} KB) — ${matched.length} chunks`);
  if (total > budget.maxGzipKb) { failed = true; console.error(`  OVER BUDGET: ${sizes.sort((a,b)=>b.kb-a.kb).slice(0,5).map(s=>`${s.f} ${s.kb.toFixed(1)}KB`).join(", ")}`); }
}
process.exit(failed ? 1 : 0);
