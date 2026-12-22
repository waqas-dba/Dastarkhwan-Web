import type { PushPlane } from "./pushClient";

/**
 * D-02: best-effort push deregistration before logout, password
 * change, account deletion, tenant switch and platform logout.
 *
 * The push client loads lazily (bundle budget: customers never
 * download it), so this pre-step can fail or hang in ways the
 * sign-out itself must never inherit: a stale-deploy chunk that
 * fails to load, a hung chunk request, a hung deregister call.
 * Every failure is swallowed and the whole step is time-boxed —
 * the caller ALWAYS proceeds to sign out. A failed deregister
 * keeps its pending-revoke hint and is retried on the next
 * sign-in (see pushClient.revokePushBindingForOtherUser).
 *
 * This module must never statically import pushClient — that
 * would pull the push chunk into the entry bundle.
 */
export const PUSH_DEREGISTER_BUDGET_MS = 4_000;

export async function deregisterPushBestEffort(plane: PushPlane): Promise<void> {
  const work = (async () => {
    const { deregisterPushForSignOut } = await import("./pushClient");
    await deregisterPushForSignOut(plane);
  })().catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PUSH_DEREGISTER_BUDGET_MS);
  });
  try {
    await Promise.race([work, budget]);
  } catch {
    /* never block sign-out */
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
