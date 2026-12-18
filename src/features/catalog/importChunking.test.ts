import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IMPORT_CHUNK_MAX_BYTES,
  ImportSendError,
  MAX_IMPORT_ROWS,
  planImportChunks,
} from "./importLogic";
import type { ImportStageRow } from "./api";

/**
 * CTO-01 boundary: the page advertises 10 MB / 10,000 rows read on-device,
 * but each request body must stay under the server's 1 MB ceiling. These
 * tests pin that a full-size list is planned into parts that each fit, in
 * order, and that the send orchestration appends parts to one staged list
 * (throwing a half-sent list away if a part fails) instead of one oversize
 * body failing generically at transport.
 */

const SERVER_BODY_CEILING = 1_048_576;

const stageRow = (i: number, over: Partial<ImportStageRow> = {}): ImportStageRow => ({
  sheetName: "Sheet1",
  sectionName: "Burgers",
  productName: `Chicken Burger ${i}`,
  description: "Crispy chicken with cheese and house sauce",
  price: 450,
  priceIsFormula: false,
  variantCandidates: [
    { columnName: "Small", price: 350 },
    { columnName: "Large", price: 550 },
  ],
  imageUrl: null,
  modifierGroups: null,
  prepNotes: null,
  ...over,
});

const bodyBytes = (rows: unknown) =>
  new TextEncoder().encode(JSON.stringify({ sourceLabel: "menu.xlsx", rows })).length;

describe("planImportChunks", () => {
  it("a full 10,000-row list plans into parts that each fit the 1 MB ceiling, order preserved", () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => stageRow(i));
    // The unchunked body is the original defect: far over the ceiling.
    expect(bodyBytes(rows)).toBeGreaterThan(SERVER_BODY_CEILING);

    const chunks = planImportChunks(rows);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(bodyBytes(chunk)).toBeLessThanOrEqual(IMPORT_CHUNK_MAX_BYTES);
      expect(bodyBytes(chunk)).toBeLessThan(SERVER_BODY_CEILING);
    }
    expect(chunks.flat().map((r) => r.productName)).toEqual(rows.map((r) => r.productName));
  });

  it("counts UTF-8 bytes, not characters, for non-ASCII names", () => {
    // Each row is ~200 chars but far more bytes; a char-count planner would
    // pack parts that overflow the ceiling on the wire.
    const rows = Array.from({ length: 2_000 }, (_, i) =>
      stageRow(i, { productName: `چکن برگر ${"🍔".repeat(40)} ${i}` }),
    );
    for (const chunk of planImportChunks(rows)) {
      expect(bodyBytes(chunk)).toBeLessThan(SERVER_BODY_CEILING);
    }
  });

  it("one row too big for any part is refused plainly, naming the row, before sending", () => {
    const rows = [stageRow(0), stageRow(1, { prepNotes: "x".repeat(1_000_000) })];
    expect(() => planImportChunks(rows)).toThrow(ImportSendError);
    expect(() => planImportChunks(rows)).toThrow(/Row 2 is too big to send/);
    expect(() => planImportChunks(rows)).toThrow(/Nothing has been sent yet/);
  });

  it("a small list stays one part; an empty list plans no parts", () => {
    expect(planImportChunks([stageRow(0), stageRow(1)])).toHaveLength(1);
    expect(planImportChunks([])).toEqual([]);
  });
});

const calls = vi.hoisted(() => [] as { path: string; method: string; rows?: number }[]);
const behaviour = vi.hoisted(() => ({ failAppend: false, rateLimitAppends: 0 }));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: { rows?: unknown[] } }) => {
    calls.push({ path, method: opts?.method ?? "GET", rows: opts?.body?.rows?.length });
    if (path === "/catalog/import/rows")
      return { session: { id: "s1", fileName: "menu.xlsx", status: "Staged", rowCount: opts?.body?.rows?.length ?? 0, appliedCount: 0 }, rows: [] };
    if (path === "/catalog/import/s1/rows") {
      if (behaviour.rateLimitAppends > 0) {
        behaviour.rateLimitAppends -= 1;
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(429, "http.429", "Too many tries. Please wait a moment and try again.");
      }
      if (behaviour.failAppend) throw new Error("connection lost");
      return { id: "s1", rowCount: 0 };
    }
    if (path === "/catalog/import/s1" && (opts?.method ?? "GET") === "GET")
      return { session: { id: "s1", fileName: "menu.xlsx", status: "Staged", rowCount: 2500, appliedCount: 0 }, rows: [] };
    return {};
  }),
  apiDownload: vi.fn(),
}));

import { catalogApi } from "./api";

describe("catalogApi.stageRows chunked send", () => {
  beforeEach(() => {
    calls.length = 0;
    behaviour.failAppend = false;
    behaviour.rateLimitAppends = 0;
  });

  it("sends first part, appends the rest to the same list, reads it back once, reports progress", async () => {
    const rows = Array.from({ length: 2_500 }, (_, i) => stageRow(i));
    const progress: [number, number][] = [];
    const detail = await catalogApi.stageRows(
      { sourceLabel: "menu.xlsx", rows },
      (done, total) => progress.push([done, total]),
    );
    expect(detail.session.id).toBe("s1");
    expect(calls[0]).toEqual({ path: "/catalog/import/rows", method: "POST", rows: 2_000 });
    expect(calls.filter((c) => c.path === "/catalog/import/s1/rows").map((c) => c.rows)).toEqual([500]);
    expect(calls.at(-1)).toEqual({ path: "/catalog/import/s1", method: "GET", rows: undefined });
    expect(progress).toEqual([
      [2_000, 2_500],
      [2_500, 2_500],
    ]);
  });

  it("a failed part throws the half-sent list away and says so plainly", async () => {
    behaviour.failAppend = true;
    const rows = Array.from({ length: 2_500 }, (_, i) => stageRow(i));
    await expect(catalogApi.stageRows({ sourceLabel: "menu.xlsx", rows })).rejects.toThrow(
      /half-sent list was thrown away/,
    );
    expect(calls).toContainEqual({ path: "/catalog/import/s1", method: "DELETE", rows: undefined });
  });

  it("a part refused by the per-minute write limit is waited out and retried, not discarded", async () => {
    behaviour.rateLimitAppends = 2;
    const rows = Array.from({ length: 2_500 }, (_, i) => stageRow(i));
    const waiting: boolean[] = [];
    const detail = await catalogApi.stageRows(
      { sourceLabel: "menu.xlsx", rows },
      (_done, _total, w) => waiting.push(!!w),
      1, // test seam: 1ms instead of the real 15s wait
    );
    expect(detail.session.id).toBe("s1");
    expect(waiting).toContain(true);
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("over the 10,000-row cap is refused before anything is sent", async () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => stageRow(i));
    await expect(catalogApi.stageRows({ sourceLabel: "menu.xlsx", rows })).rejects.toThrow(
      /Nothing has been sent yet/,
    );
    expect(calls).toEqual([]);
  });
});
