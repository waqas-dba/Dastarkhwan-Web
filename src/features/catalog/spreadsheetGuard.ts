/**
 * Pre-parse guard for untrusted .xlsx (G-06/C-A10). An .xlsx is a zip:
 * read its central directory BEFORE any parser materialises cells and
 * refuse zip-bombs / macro workbooks in plain words. Caps are generous
 * for a menu file (10 MB upload cap already applies) and far below
 * anything that can freeze a low-end phone.
 */
export const MAX_XLSX_ENTRIES = 200;
export const MAX_XLSX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_XLSX_ENTRY_BYTES = 25 * 1024 * 1024;
export const MAX_XLSX_RATIO = 100;

export function xlsxGuardProblem(buf: ArrayBuffer): string | null {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // Find End Of Central Directory (signature 0x06054b50), scanning back
  // over the optional zip comment (max 64 KB).
  let eocd = -1;
  const start = Math.max(0, buf.byteLength - 22 - 65536);
  for (let i = buf.byteLength - 22; i >= start; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return "That file does not look like an Excel (.xlsx) file. Please save it as .xlsx or CSV and try again.";
  const entries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entries > MAX_XLSX_ENTRIES)
    return "That Excel file is too complicated to read here. Please copy the menu into a plain sheet and try again.";
  let offset = cdOffset;
  let totalUncompressed = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > buf.byteLength || view.getUint32(offset, true) !== 0x02014b50)
      return "That Excel file looks damaged. Please save it again as .xlsx or CSV and try again.";
    const compressed = view.getUint32(offset + 20, true);
    const uncompressed = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLen)).toLowerCase();
    if (name.includes("vbaproject") || name.endsWith(".bin") && name.includes("macro"))
      return "That Excel file contains macros, so it cannot be read here. Please save a copy without macros, or use CSV.";
    if (uncompressed > MAX_XLSX_ENTRY_BYTES)
      return "That Excel file is too big inside to read here. Please split it into smaller lists.";
    if (compressed > 0 && uncompressed / compressed > MAX_XLSX_RATIO && uncompressed > 1024 * 1024)
      return "That Excel file looks unsafe to open here. Please save it again as .xlsx or CSV and try again.";
    totalUncompressed += uncompressed;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES)
      return "That Excel file is too big inside to read here. Please split it into smaller lists.";
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}
