import { clsx, type ClassValue } from "clsx";

export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

/** Backend enums arrive as numbers (default System.Text.Json) or strings.
 *  Normalize either to the canonical name from the contract's declaration order. */
export function enumName(value: unknown, names: readonly string[]): string {
  if (typeof value === "number" && names[value] !== undefined) return names[value];
  if (typeof value === "string") {
    const found = names.find((n) => n.toLowerCase() === value.toLowerCase());
    if (found) return found;
  }
  return String(value ?? "");
}

/** Paged results come in several record shapes ({items,totalCount} / {Items,...}).
 *  Normalize defensively to one shape for the UI. */
export interface Page<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export function toPage<T>(raw: unknown): Page<T> {
  if (Array.isArray(raw)) return { items: raw as T[], totalCount: raw.length, page: 1, pageSize: raw.length };
  const r = (raw ?? {}) as Record<string, unknown>;
  const items = (r.items ?? r.Items ?? []) as T[];
  return {
    items,
    totalCount: Number(r.totalCount ?? r.TotalCount ?? items.length),
    page: Number(r.page ?? r.Page ?? 1),
    pageSize: Number(r.pageSize ?? r.PageSize ?? items.length),
  };
}
