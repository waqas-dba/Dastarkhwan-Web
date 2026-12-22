import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { LocationSheet } from "./LocationSheet";
import { whatsAppLink } from "./api";
import {
  branchGateEligible,
  clearLocation,
  loadLocation,
  saveLocation,
  validateLocation,
  type SavedLocation,
} from "./location";
import { noteBranchSwitchCart } from "./cart";
import { shopLookRootProps } from "./shopLook";
import { clearStoredCart, storedCartCount } from "./cart";
import type { PublicBranch, StoreProfile } from "./types";

/**
 * Mandatory store location gate (owner 2026-12-16, reverses the
 * Dec 13 close-to-browse ruling).
 *
 * Every normal storefront route (menu / branch / cart deep link,
 * checkout, shop info pages) renders through this gate. Until the
 * customer has a valid saved city+branch+method for THIS store —
 * revalidated against the live branch list on every visit — the
 * page content is not rendered at all (nothing for keyboard or
 * screen reader to reach, no menu behind a blur) and the location
 * popup is non-dismissible: no close X, no Cancel/skip, no backdrop
 * click, no Escape. One Continue button, enabled only with a valid
 * city+branch, is the only way in. Searchable city/branch (§18) and
 * Use My Current Location (§19) are assistance inside the popup and
 * never bypass the explicit branch pick + Continue; a single
 * eligible branch or a branch named by the opened link may
 * preselect, but Continue is still required.
 *
 * A valid selection persists per store (localStorage
 * `dk.location.<slug>`), so refresh / back navigation / deep links
 * inside the same store go straight in. A stored branch that is
 * gone, inactive or no longer offers the saved method is cleared
 * and the popup returns with a plain note. A link naming a
 * different branch than the saved one re-asks (preselecting the
 * linked branch) instead of silently switching or silently
 * ignoring the link.
 *
 * Exemptions, precisely:
 * - Dine-in table QR (`/t/:token`, `/t`) never renders through this
 *   gate — the table session itself carries the branch context.
 * - Order-status tracking is not gated (post-order, phone-and-token-verified (S-01);
 *   not a menu/cart/checkout surface).
 * - A shop with the digital menu off, or with no branch that can
 *   take a delivery/pickup order or seat dine-in guests, has nothing
 *   to select: the page
 *   renders its plain call-the-shop state instead of trapping the
 *   customer in a popup with no valid Continue.
 *
 * Changing branch later still works through each page's existing
 * change-location entry (dismissible sheet); cart revalidation on
 * branch switch is unchanged. The backend stays authoritative:
 * menu and order calls are branch-scoped
 * (`/s/{slug}/branches/{code}/…`) and the server validates
 * branch/store ownership, channel and availability — this gate is
 * the customer-journey rule, not a security boundary.
 */
export function LocationGate({
  slug,
  profile,
  branches,
  branchesLoading = false,
  branchesError = false,
  onRetryBranches,
  requiredBranchCode,
  onConfirmed,
  children,
}: {
  slug: string;
  profile: StoreProfile;
  branches: PublicBranch[];
  /** Branch list (endpoint) still loading; profile copy may already
   *  be in `branches` as fallback. */
  branchesLoading?: boolean;
  /** Branch list failed AND no fallback copy exists. */
  branchesError?: boolean;
  onRetryBranches?: () => void;
  /** Branch this route is for (branch URL / checkout ?branch=).
   *  A saved location for a different branch re-asks. */
  requiredBranchCode?: string | null;
  /** After a gate confirm (e.g. navigate to the confirmed branch). */
  onConfirmed?: (location: SavedLocation) => void;
  children: (location: SavedLocation | null) => ReactNode;
}) {
  const route = useLocation();
  const [saved, setSaved] = useState<SavedLocation | null>(() => loadLocation(slug));

  // Re-read storage whenever the store or route changes (back/forward
  // navigation, branch switch confirmed on another page, another
  // tab): the gate must never trust a stale in-memory copy.
  useEffect(() => {
    setSaved(loadLocation(slug));
  }, [slug, route.pathname, requiredBranchCode]);
  useEffect(() => {
    const reread = () => setSaved(loadLocation(slug));
    window.addEventListener("popstate", reread);
    window.addEventListener("storage", reread);
    return () => {
      window.removeEventListener("popstate", reread);
      window.removeEventListener("storage", reread);
    };
  }, [slug]);

  // FA-RW-12: dine-in-only branches are gate-eligible too — the
  // customer selects city+branch and browses the menu; ordering is
  // at the table. Exempt only when NO branch offers anything.
  const eligible = useMemo(
    () => branches.filter((b) => branchGateEligible(b)),
    [branches],
  );
  const verdict = useMemo(() => validateLocation(saved, branches), [saved, branches]);

  // A saved branch missing from a still-loading list may simply not
  // have arrived yet (profile copy partial, endpoint pending): wait
  // instead of flashing the popup or clearing a good selection.
  const savedBranchPending =
    branchesLoading &&
    !!saved &&
    !branches.some((b) => b.code === saved.branchCode);

  const exempt =
    !profile.digitalMenuEnabled ||
    (eligible.length === 0 &&
      !branchesLoading &&
      !(branchesError && branches.length === 0));
  const validForRoute =
    verdict.valid &&
    (!requiredBranchCode || saved?.branchCode === requiredBranchCode);

  // Stored selection that no longer validates is cleared once the
  // branch list is settled, so it cannot resurrect next visit.
  // Guard on what is actually stored NOW: this passive effect can
  // flush after the customer has already confirmed a replacement
  // selection in the sheet (FA-RW-12: stale pickup seed, dine-in-only
  // branch, fast Continue) — clearing unconditionally then wipes the
  // just-saved valid location, so the menu opens with no confirmed
  // method (no dine-in banner, refresh re-asks). Only clear when
  // storage still holds this same invalid selection.
  useEffect(() => {
    if (!branchesLoading && saved && !verdict.valid && branches.length > 0) {
      const stored = loadLocation(slug);
      if (
        stored &&
        stored.method === saved.method &&
        stored.branchCode === saved.branchCode
      ) {
        clearLocation(slug);
      }
    }
  }, [branchesLoading, saved, verdict.valid, branches.length, slug]);

  if (exempt) return <>{children(verdict.valid ? saved : null)}</>;
  if (validForRoute) return <>{children(saved)}</>;

  const notice =
    saved && !verdict.valid && !savedBranchPending
      ? verdict.reason
      : saved && verdict.valid && requiredBranchCode && saved.branchCode !== requiredBranchCode
        ? `You chose ${verdict.branch.name} before. Confirm this branch to continue, or pick another.`
        : null;

  return (
    <main id="main-content" tabIndex={-1} className="sf-root min-h-screen w-full outline-none" {...shopLookRootProps(profile)}>
      {/* Decorative backdrop only: shop identity, no menu content in
          the DOM for keyboard/screen-reader to reach. */}
      <div aria-hidden className="pointer-events-none select-none px-4 pt-10 text-center blur-[2px]">
        <p className="truncate text-2xl font-extrabold tracking-tight text-ink">{profile.name}</p>
        {profile.descriptionShort ? (
          <p className="mx-auto mt-1 max-w-md truncate text-sm text-muted">
            {profile.descriptionShort}
          </p>
        ) : null}
      </div>
      <LocationSheet
        open
        mandatory
        shopName={profile.name}
        branches={branches}
        current={verdict.valid ? saved : null}
        preselectBranchCode={requiredBranchCode ?? null}
        notice={notice}
        cartGuard={
          saved && storedCartCount(slug, saved.branchCode) > 0
            ? {
                branchCode: saved.branchCode,
                branchName:
                  branches.find((b) => b.code === saved.branchCode)?.name ??
                  saved.branchCode,
                itemCount: storedCartCount(slug, saved.branchCode),
                onStartFresh: () => clearStoredCart(slug, saved.branchCode),
              }
            : null
        }
        loading={branchesLoading}
        contactPhone={
          profile.phone ??
          branches.find((b) => b.isMain)?.phone ??
          branches[0]?.phone ??
          profile.whatsAppNumber ??
          null
        }
        contactWhatsAppHref={whatsAppLink(
          profile.whatsAppNumber ??
            branches.find((b) => b.isMain)?.whatsAppNumber ??
            branches[0]?.whatsAppNumber,
        )}
        loadError={branchesError && branches.length === 0}
        onRetryLoad={onRetryBranches}
        onConfirm={(next) => {
          // A confirmed switch away from a previously saved branch
          // swaps the visible (per-branch) cart: record the
          // revalidation notice for the destination page instead of
          // letting foods silently appear/disappear. A first-ever
          // selection is not a switch and records nothing.
          if (saved && saved.branchCode !== next.branchCode) {
            noteBranchSwitchCart(slug, saved.branchCode, next.branchCode);
          }
          saveLocation(slug, next);
          setSaved(next);
          onConfirmed?.(next);
        }}
        onClose={() => {
          /* mandatory: no dismissal path */
        }}
      />
    </main>
  );
}
