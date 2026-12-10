/**
 * Pure helpers for the Your team page.
 *
 * Backend truth (verified 2026-12-10): there is no invite flow and no
 * name/email on the member list — a person signs up themselves (email +
 * mobile, email verification), then the owner adds them by their account
 * number (user GUID, shown in their Settings). Membership is shop-wide;
 * there is no staff-to-branch assignment. These helpers keep that flow
 * forgiving and honest.
 */

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Forgiving account-number entry: trims, drops spaces and surrounding
 *  braces people copy along, lower-cases. Returns null when what remains
 *  is not a GUID shape, so the page can explain instead of failing raw. */
export function normalizeAccountNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\{|\}$/g, "").replace(/\s+/g, "").toLowerCase();
  return GUID_RE.test(cleaned) ? cleaned : null;
}

/** Honest label when the backend gives no name: "Person a1b2c3d4". */
export function personLabel(userId: string): string {
  return `Person ${userId.replace(/-/g, "").slice(0, 8)}`;
}

/** Role ids from GET /access/users/{id}/roles. Backend truth (verified
 *  live 2026-12-10): it returns a BARE ARRAY of role DTOs — the object
 *  shapes below never arrive, and reading only them left every person
 *  showing "No job yet" after a successful assignment. */
export function roleIdsFromResponse(
  data:
    | { id: string }[]
    | { roleIds?: string[]; roles?: { id: string }[] }
    | null
    | undefined,
): string[] {
  if (!data) return [];
  if (Array.isArray(data)) return [...new Set(data.map((r) => r.id))];
  if (data.roleIds) return [...new Set(data.roleIds)];
  return [...new Set((data.roles ?? []).map((r) => r.id))];
}

export function toggleRoleId(selected: string[], roleId: string, on: boolean): string[] {
  return on ? [...new Set([...selected, roleId])] : selected.filter((x) => x !== roleId);
}

/** PUT /access/users/{id}/roles body: de-duplicated, stable order. */
export function setUserRolesPayload(selected: string[]): { roleIds: string[] } {
  return { roleIds: [...new Set(selected)] };
}
