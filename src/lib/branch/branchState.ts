/**
 * Selected-branch state (branch access, 2026-12-12). One small module so the
 * API client can send X-Branch-Id and permission checks can union the
 * selected branch's permissions without a React context cycle.
 *
 * The selection is a UX hint only: the server validates the branch on every
 * call and never trusts this value. It is persisted per tenant+user (shared
 * shop phones) and cleared on sign-out / tenant switch.
 */

let selectedBranchId: string | null = null;
const listeners = new Set<() => void>();
const forbiddenListeners = new Set<() => void>();

export function getSelectedBranchId(): string | null {
  return selectedBranchId;
}

export function setSelectedBranchId(branchId: string | null): void {
  if (selectedBranchId === branchId) return;
  selectedBranchId = branchId;
  listeners.forEach((l) => l());
}

export function subscribeBranch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A 403 while a branch was selected may mean the branch access was revoked:
 *  the branch provider listens and refreshes /access/me + my-branches. */
export function notifyBranchForbidden(): void {
  forbiddenListeners.forEach((l) => l());
}

export function subscribeBranchForbidden(listener: () => void): () => void {
  forbiddenListeners.add(listener);
  return () => forbiddenListeners.delete(listener);
}

const KEY_PREFIX = "dk-branch:";

export function branchStorageKey(tenantId: string, userId: string): string {
  return `${KEY_PREFIX}${tenantId}:${userId}`;
}

export function readPersistedBranch(tenantId: string, userId: string): string | null {
  try {
    return localStorage.getItem(branchStorageKey(tenantId, userId)) || null;
  } catch {
    return null;
  }
}

export function persistBranch(tenantId: string, userId: string, branchId: string | null): void {
  try {
    if (branchId) localStorage.setItem(branchStorageKey(tenantId, userId), branchId);
    else localStorage.removeItem(branchStorageKey(tenantId, userId));
  } catch {
    /* storage unavailable: selection simply will not survive reload */
  }
}

/** Sign-out hygiene: every persisted branch selection plus the old unkeyed
 *  kitchen branch key (which leaked across users/tenants on shared phones). */
export function clearPersistedBranches(): void {
  setSelectedBranchId(null);
  try {
    const drop: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(KEY_PREFIX) || k === "dk-kitchen-branch")) drop.push(k);
    }
    drop.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage unavailable */
  }
}
