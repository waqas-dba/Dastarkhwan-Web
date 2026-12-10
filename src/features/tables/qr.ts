/**
 * Minimal QR Code encoder (byte mode, error-correction level M) so a table's
 * QR link can be printed as a real scannable code without adding a runtime
 * dependency. Implements the standard QR construction (ISO/IEC 18004):
 * Reed–Solomon error correction, block interleaving, mask evaluation by the
 * four penalty rules, format/version BCH bits. Verified by decoding the
 * produced matrix with an independent decoder (jsQR) during development.
 *
 * Only what table links need: UTF-8 byte segments, versions 1–15
 * (level M byte capacity at v15 is 415 bytes — a table URL is ~90).
 */

const ECC_CODEWORDS_PER_BLOCK_M = [
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24,
];
const NUM_EC_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
const ALIGNMENT_POSITIONS: Record<number, number[]> = {
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66],
  15: [6, 26, 48, 70],
};
const MAX_VERSION = 15;

function getNumRawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(ver: number): number {
  return (
    Math.floor(getNumRawDataModules(ver) / 8) -
    ECC_CODEWORDS_PER_BLOCK_M[ver]! * NUM_EC_BLOCKS_M[ver]!
  );
}

/* Reed–Solomon over GF(2^8) with primitive polynomial x^8+x^4+x^3+x^2+1. */
function reedSolomonMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z;
}

function reedSolomonComputeDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = reedSolomonMultiply(result[j]!, root);
      if (j + 1 < result.length) result[j]! ^= result[j + 1]!;
    }
    root = reedSolomonMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonComputeRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i]! ^= reedSolomonMultiply(coef, factor);
    });
  }
  return result;
}

class BitBuffer {
  bits: number[] = [];
  appendBits(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
}

function encodeDataCodewords(data: Uint8Array, ver: number): number[] {
  const bb = new BitBuffer();
  bb.appendBits(0x4, 4); // byte mode
  bb.appendBits(data.length, ver <= 9 ? 8 : 16);
  for (const b of data) bb.appendBits(b, 8);
  const capacityBits = getNumDataCodewords(ver) * 8;
  bb.appendBits(0, Math.min(4, capacityBits - bb.bits.length));
  bb.appendBits(0, (8 - (bb.bits.length % 8)) % 8);
  for (let pad = 0xec; bb.bits.length < capacityBits; pad ^= 0xec ^ 0x11) {
    bb.appendBits(pad, 8);
  }
  const bytes: number[] = [];
  for (let i = 0; i < bb.bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bb.bits[i + j]!;
    bytes.push(byte);
  }
  return bytes;
}

function addErrorCorrectionAndInterleave(data: number[], ver: number): number[] {
  const numBlocks = NUM_EC_BLOCKS_M[ver]!;
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK_M[ver]!;
  const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const divisor = reedSolomonComputeDivisor(blockEccLen);
  const blocks: number[][] = [];
  let k = 0;
  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const block = data.slice(k, k + datLen);
    k += datLen;
    const ecc = reedSolomonComputeRemainder(block, divisor);
    if (i < numShortBlocks) block.push(0); // padding placeholder, skipped below
    blocks.push([...block, ...ecc]);
  }
  const result: number[] = [];
  for (let i = 0; i < blocks[0]!.length; i++) {
    blocks.forEach((block, j) => {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        result.push(block[i]!);
      }
    });
  }
  return result;
}

export interface QrMatrix {
  size: number;
  /** modules[y][x], true = dark. No quiet zone included. */
  modules: boolean[][];
}

class QrCanvas {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
  constructor(private ver: number) {
    this.size = ver * 4 + 17;
    this.modules = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.isFunction = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.drawFunctionPatterns();
  }

  private setFunction(x: number, y: number, dark: boolean): void {
    if (0 <= x && x < this.size && 0 <= y && y < this.size) {
      this.modules[y]![x] = dark;
      this.isFunction[y]![x] = true;
    }
  }

  private drawFunctionPatterns(): void {
    const { size } = this;
    // Timing patterns
    for (let i = 0; i < size; i++) {
      this.setFunction(6, i, i % 2 === 0);
      this.setFunction(i, 6, i % 2 === 0);
    }
    // Finder patterns with separators
    this.drawFinder(3, 3);
    this.drawFinder(size - 4, 3);
    this.drawFinder(3, size - 4);
    // Alignment patterns
    const align = ALIGNMENT_POSITIONS[this.ver] ?? [];
    for (const y of align) {
      for (const x of align) {
        const corner =
          (x === align[0] && y === align[0]) ||
          (x === align[0] && y === align[align.length - 1]) ||
          (x === align[align.length - 1] && y === align[0]);
        if (!corner) this.drawAlignment(x, y);
      }
    }
    // Reserve format bits (drawn later with the chosen mask); version info now.
    this.drawFormatBits(0);
    this.drawVersion();
  }

  private drawFinder(x: number, y: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        this.setFunction(x + dx, y + dy, dist !== 2 && dist !== 4);
      }
    }
  }

  private drawAlignment(x: number, y: number): void {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        this.setFunction(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  drawFormatBits(mask: number): void {
    const { size } = this;
    const data = mask; // level M format bits are 00, so data = 0b00<<3 | mask
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const getBit = (i: number) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) this.setFunction(8, i, getBit(i));
    this.setFunction(8, 7, getBit(6));
    this.setFunction(8, 8, getBit(7));
    this.setFunction(7, 8, getBit(8));
    for (let i = 9; i < 15; i++) this.setFunction(14 - i, 8, getBit(i));
    for (let i = 0; i < 8; i++) this.setFunction(size - 1 - i, 8, getBit(i));
    for (let i = 8; i < 15; i++) this.setFunction(8, size - 15 + i, getBit(i));
    this.setFunction(8, size - 8, true); // dark module
  }

  private drawVersion(): void {
    if (this.ver < 7) return;
    let rem = this.ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      this.setFunction(this.size - 11 + (i % 3), Math.floor(i / 3), dark);
      this.setFunction(Math.floor(i / 3), this.size - 11 + (i % 3), dark);
    }
  }

  drawCodewords(data: number[]): void {
    const { size } = this;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!this.isFunction[y]![x] && i < data.length * 8) {
            this.modules[y]![x] = ((data[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  applyMask(mask: number): void {
    const { size } = this;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (this.isFunction[y]![x]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (invert) this.modules[y]![x] = !this.modules[y]![x];
      }
    }
  }

  penaltyScore(): number {
    const { size, modules } = this;
    let result = 0;
    // Adjacent modules in row/column having same colour
    for (let y = 0; y < size; y++) {
      let runColor = false;
      let runX = 0;
      const runHistory = new Array<number>(7).fill(0);
      for (let x = 0; x < size; x++) {
        if (modules[y]![x] === runColor) {
          runX++;
          if (runX === 5) result += 3;
          else if (runX > 5) result++;
        } else {
          this.finderPenaltyAddHistory(runX, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * 40;
          runColor = modules[y]![x]!;
          runX = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * 40;
    }
    for (let x = 0; x < size; x++) {
      let runColor = false;
      let runY = 0;
      const runHistory = new Array<number>(7).fill(0);
      for (let y = 0; y < size; y++) {
        if (modules[y]![x] === runColor) {
          runY++;
          if (runY === 5) result += 3;
          else if (runY > 5) result++;
        } else {
          this.finderPenaltyAddHistory(runY, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * 40;
          runColor = modules[y]![x]!;
          runY = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * 40;
    }
    // 2x2 blocks of same colour
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y]![x];
        if (c === modules[y]![x + 1] && c === modules[y + 1]![x] && c === modules[y + 1]![x + 1]) {
          result += 3;
        }
      }
    }
    // Balance of dark and light modules
    let dark = 0;
    for (const row of modules) for (const c of row) if (c) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * 10;
    return result;
  }

  private finderPenaltyCountPatterns(runHistory: number[]): number {
    const n = runHistory[1]!;
    const core =
      n > 0 &&
      runHistory[2] === n &&
      runHistory[3] === n * 3 &&
      runHistory[4] === n &&
      runHistory[5] === n;
    return (
      (core && runHistory[0]! >= n * 4 && runHistory[6]! >= n ? 1 : 0) +
      (core && runHistory[6]! >= n * 4 && runHistory[0]! >= n ? 1 : 0)
    );
  }

  private finderPenaltyTerminateAndCount(
    currentRunColor: boolean,
    currentRunLength: number,
    runHistory: number[],
  ): number {
    if (currentRunColor) {
      this.finderPenaltyAddHistory(currentRunLength, runHistory);
      currentRunLength = 0;
    }
    currentRunLength += this.size;
    this.finderPenaltyAddHistory(currentRunLength, runHistory);
    return this.finderPenaltyCountPatterns(runHistory);
  }

  private finderPenaltyAddHistory(currentRunLength: number, runHistory: number[]): void {
    if (runHistory[0] === 0) currentRunLength += this.size;
    runHistory.pop();
    runHistory.unshift(currentRunLength);
  }
}

/** Encode text as a QR matrix. Throws when the text is too long. */
export function encodeQr(text: string): QrMatrix {
  const data = new TextEncoder().encode(text);
  let ver = 1;
  for (;;) {
    const capacityBits = getNumDataCodewords(ver) * 8;
    const usedBits = 4 + (ver <= 9 ? 8 : 16) + data.length * 8;
    if (usedBits <= capacityBits) break;
    ver++;
    if (ver > MAX_VERSION) throw new Error("This link is too long for a QR code.");
  }
  const codewords = addErrorCorrectionAndInterleave(encodeDataCodewords(data, ver), ver);
  let best: QrCanvas | null = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const canvas = new QrCanvas(ver);
    canvas.drawCodewords(codewords);
    canvas.applyMask(mask);
    canvas.drawFormatBits(mask);
    const penalty = canvas.penaltyScore();
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = canvas;
    }
  }
  return { size: best!.size, modules: best!.modules };
}

/** SVG path for the dark modules, with a 4-module quiet zone built in. */
export function qrSvgPath(text: string): { viewBox: string; path: string } {
  const { size, modules } = encodeQr(text);
  const quiet = 4;
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y]![x]) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }
  }
  const total = size + quiet * 2;
  return { viewBox: `0 0 ${total} ${total}`, path };
}
