import { isBranchClosed, orderOptions, type OrderChoice } from "./orderType";
import type { PublicBranch } from "./types";

/**
 * Saved ordering location (method + branch) for one shop, on this device.
 * City/area are never invented: the options are derived from the real
 * configured branch addresses the backend projects, and the branch code is
 * revalidated against the live profile on every visit — a saved code is a
 * preference, never proof the branch still exists or still offers the
 * method. Delivery eligibility itself is always the backend's verdict
 * (address + pin at checkout); an area label proves nothing.
 */
/** FA-RW-12: "dinein" is a gate/browse method only — a dine-in-only
 *  branch must be selectable and its menu browsable, but dine-in
 *  ordering itself happens at the table (QR session), never through
 *  storefront checkout. It is deliberately NOT an OrderChoice, so no
 *  placement path can ever receive it. */
export type LocationMethod = OrderChoice | "dinein";

export function locationMethodLabel(method: LocationMethod): string {
  return method === "delivery" ? "Delivery" : method === "pickup" ? "Pickup" : "Dine-in";
}

/** Catalog channel name for the menu read of a gate method. */
export function locationChannelName(method: LocationMethod): string {
  return method === "delivery" ? "Delivery" : method === "pickup" ? "Takeaway" : "DineIn";
}

export interface SavedLocation {
  method: LocationMethod;
  branchCode: string;
  city: string | null;
  area: string | null;
}

function storageKey(slug: string): string {
  return `dk.location.${slug}`;
}

export function loadLocation(slug: string): SavedLocation | null {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocation>;
    if (
      (parsed.method !== "delivery" && parsed.method !== "pickup" && parsed.method !== "dinein") ||
      typeof parsed.branchCode !== "string" ||
      !parsed.branchCode
    )
      return null;
    return {
      method: parsed.method,
      branchCode: parsed.branchCode,
      city: typeof parsed.city === "string" ? parsed.city : null,
      area: typeof parsed.area === "string" ? parsed.area : null,
    };
  } catch {
    return null;
  }
}

export function saveLocation(slug: string, location: SavedLocation): void {
  try {
    localStorage.setItem(storageKey(slug), JSON.stringify(location));
  } catch {
    /* storage blocked — the choice still works for this visit */
  }
}

/** Forget a saved location that no longer validates (branch gone or
 *  method withdrawn), so the mandatory gate asks again instead of
 *  trusting stale storage on the next visit. */
export function clearLocation(slug: string): void {
  try {
    localStorage.removeItem(storageKey(slug));
  } catch {
    /* storage blocked — the gate still re-asks this visit */
  }
}

const norm = (v: string | null | undefined) => (v ?? "").trim();

/** Distinct real cities from branch addresses, in branch order. */
export function citiesOf(branches: PublicBranch[]): string[] {
  const seen = new Map<string, string>();
  for (const b of branches) {
    const city = norm(b.address?.city);
    if (city && !seen.has(city.toLowerCase())) seen.set(city.toLowerCase(), city);
  }
  return [...seen.values()];
}

/** Distinct real areas (locality) within a city (or all when no city). */
export function areasOf(branches: PublicBranch[], city: string | null): string[] {
  const seen = new Map<string, string>();
  for (const b of branches) {
    if (city && norm(b.address?.city).toLowerCase() !== city.toLowerCase()) continue;
    const area = norm(b.address?.locality);
    if (area && !seen.has(area.toLowerCase())) seen.set(area.toLowerCase(), area);
  }
  return [...seen.values()];
}

/** Does this branch offer the method right now (or when it opens)? Closed
 *  branches stay selectable — the words say closed; ordering gates on it. */
export function branchOffers(branch: PublicBranch, method: LocationMethod): boolean {
  if (isBranchClosed(branch)) return true;
  if (method === "dinein") return branch.channels?.dineIn === true;
  return orderOptions(branch).some((o) => o.choice === method && o.available);
}

/** A branch the gate may offer: it can take a delivery/pickup order,
 *  or it is a real dine-in branch whose menu customers may browse
 *  (FA-RW-12 — previously dine-in-only branches were invisible). */
export function branchGateEligible(branch: PublicBranch): boolean {
  return (
    branchOffers(branch, "delivery") ||
    branchOffers(branch, "pickup") ||
    branchOffers(branch, "dinein")
  );
}

export function branchesFor(
  branches: PublicBranch[],
  method: OrderChoice,
  city: string | null,
  area: string | null,
): PublicBranch[] {
  return branches.filter((b) => {
    if (!branchOffers(b, method)) return false;
    if (city && norm(b.address?.city).toLowerCase() !== city.toLowerCase()) return false;
    if (area && norm(b.address?.locality).toLowerCase() !== area.toLowerCase()) return false;
    return true;
  });
}

export type LocationVerdict =
  | { valid: true; branch: PublicBranch }
  | { valid: false; reason: string };

/** Revalidate a saved location against the live profile. */
export function validateLocation(
  saved: SavedLocation | null,
  branches: PublicBranch[],
): LocationVerdict {
  if (!saved) return { valid: false, reason: "" };
  const branch = branches.find((b) => b.code === saved.branchCode);
  if (!branch)
    return {
      valid: false,
      reason: "The branch you ordered from before is no longer available. Please choose again.",
    };
  if (!branchOffers(branch, saved.method))
    return {
      valid: false,
      reason: `${branch.name} no longer offers ${locationMethodLabel(saved.method).toLowerCase()}. Please choose again.`,
    };
  return { valid: true, branch };
}

/** All branches associated with the store, merged from the branches
 *  endpoint and the profile copy by code (owner report 2026-12-15:
 *  branches were missing from lists). Either payload alone can be
 *  partial/stale; the union is the dynamic truth, endpoint fields win. */
export function mergeBranches(
  fromEndpoint: PublicBranch[] | undefined,
  fromProfile: PublicBranch[] | undefined,
): PublicBranch[] {
  const byCode = new Map<string, PublicBranch>();
  for (const b of fromProfile ?? []) byCode.set(b.code, b);
  for (const b of fromEndpoint ?? []) byCode.set(b.code, { ...byCode.get(b.code), ...b });
  return [...byCode.values()];
}
