import { describe, expect, it } from "vitest";
import { xlsxGuardProblem } from "./spreadsheetGuard";

function zip(entries: { name: string; compressed: number; uncompressed: number }[]): ArrayBuffer {
  const enc = new TextEncoder();
  const parts: number[] = [];
  const push32 = (v: number) => parts.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255);
  const push16 = (v: number) => parts.push(v & 255, (v >> 8) & 255);
  for (const e of entries) {
    push32(0x02014b50); push16(20); push16(20); push16(0); push16(8); push16(0); push16(0);
    push32(0); push32(e.compressed); push32(e.uncompressed);
    const name = enc.encode(e.name);
    push16(name.length); push16(0); push16(0); push16(0); push16(0); push32(0); push32(0);
    parts.push(...name);
  }
  const cdSize = parts.length;
  push32(0x06054b50); push16(0); push16(0); push16(entries.length); push16(entries.length);
  push32(cdSize); push32(0); push16(0);
  return new Uint8Array(parts).buffer;
}

describe("xlsxGuardProblem", () => {
  it("accepts a normal workbook directory", () => {
    expect(xlsxGuardProblem(zip([{ name: "xl/worksheets/sheet1.xml", compressed: 1000, uncompressed: 5000 }]))).toBeNull();
  });
  it("refuses zip-bomb ratio, macros, and non-zip files", () => {
    expect(xlsxGuardProblem(zip([{ name: "xl/worksheets/sheet1.xml", compressed: 1000, uncompressed: 5_000_000 }]))).toContain("unsafe");
    expect(xlsxGuardProblem(zip([{ name: "xl/vbaProject.bin", compressed: 100, uncompressed: 200 }]))).toContain("macros");
    expect(xlsxGuardProblem(new Uint8Array([1, 2, 3]).buffer)).toContain("does not look like");
  });
});
