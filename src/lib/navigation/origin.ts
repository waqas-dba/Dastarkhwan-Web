/** NAV contextual Back: where the person came from, carried in router
 *  state (never the URL, never storage). Origin = exact path+query
 *  (queue group, filters, search, branch, page) + scroll position +
 *  plain label. Back is always a real Link to that origin — never a
 *  blind navigate(-1), which on direct entry would leave the app.
 *  Direct entry / refresh / shared link has no origin: the page's
 *  safe fallback parent is used instead. Origin targets are
 *  allowlisted to in-app /app paths so state can never become an
 *  open redirect. */
export interface NavOrigin {
  to: string;
  label: string;
  scrollY?: number;
}

interface OriginState {
  origin?: unknown;
  parentOrigin?: unknown;
  restoreScroll?: unknown;
}

function validOrigin(raw: unknown): NavOrigin | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const to = typeof o.to === "string" ? o.to : "";
  const label = typeof o.label === "string" ? o.label.trim() : "";
  if (!to.startsWith("/app") || to.startsWith("//") || to.includes("\\")) return null;
  if (to !== "/app" && !to.startsWith("/app/") && !to.startsWith("/app?")) return null;
  if (!label || label.length > 60) return null;
  const scrollY =
    typeof o.scrollY === "number" && Number.isFinite(o.scrollY) && o.scrollY >= 0
      ? o.scrollY
      : undefined;
  return { to, label, scrollY };
}

export function readOrigin(state: unknown): NavOrigin | null {
  return validOrigin((state as OriginState | null)?.origin);
}
export function readParentOrigin(state: unknown): NavOrigin | null {
  return validOrigin((state as OriginState | null)?.parentOrigin);
}
export function readRestoreScroll(state: unknown): number | null {
  const v = (state as OriginState | null)?.restoreScroll;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** State to attach to a Link leaving `to` (the current screen).
 *  scrollY is a lazy getter: Link state is built at render, but the
 *  position that matters is where the person had scrolled to when
 *  they CLICKED. The router clones state into history at navigation,
 *  which evaluates the getter then — capturing render-time scroll
 *  restored the top of the queue instead of the tapped row. */
export function originState(
  to: string,
  label: string,
  parentOrigin?: NavOrigin | null,
): { origin: NavOrigin; parentOrigin?: NavOrigin } {
  const origin: NavOrigin = { to, label };
  Object.defineProperty(origin, "scrollY", {
    enumerable: true,
    get: () => (typeof window !== "undefined" ? window.scrollY : undefined),
  });
  return {
    origin,
    ...(parentOrigin ? { parentOrigin } : {}),
  };
}

export interface BackTarget {
  to: string;
  label: string;
  /** Router state for the Back link: restores scroll and re-arms the
   *  grandparent origin (receipt -> order -> queue chain). */
  state: { restoreScroll?: number; origin?: NavOrigin };
}

/** The Back target for a detail screen: its origin when present and
 *  not itself, else the safe fallback parent. */
export function resolveBack(
  state: unknown,
  currentPath: string,
  fallback: { to: string; label: string },
): BackTarget {
  const origin = readOrigin(state);
  const parent = readParentOrigin(state);
  if (origin && origin.to.split("?")[0] !== currentPath) {
    return {
      to: origin.to,
      label: origin.label,
      state: {
        ...(origin.scrollY !== undefined ? { restoreScroll: origin.scrollY } : {}),
        ...(parent ? { origin: parent } : {}),
      },
    };
  }
  return { to: fallback.to, label: fallback.label, state: {} };
}
