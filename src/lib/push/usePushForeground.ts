import { useEffect, useRef, useState } from "react";
import { claimAlertKey, type OrderToast } from "@/lib/orderAlerts";
import {
  PUSH_BINDING_EVENT,
  allowedPushPath,
  fetchPushStatus,
  onForegroundPush,
  pushBindingMatches,
  refreshPushTokenIfRegistered,
  storedBinding,
  storedIdentifier,
  storedPendingRevoke,
  type ForegroundPush,
  type PushPlane,
} from "./pushClient";

/**
 * Foreground phone alerts in the workspace shell.
 *
 * Only a phone that already turned alerts on (identifier + binding on
 * this device, permission granted) does anything: one status read,
 * a token-rotation refresh, then the FCM foreground listener. No
 * permission prompt ever originates here — that is a Settings tap.
 *
 * Dedupe vs the 5s order poll: both claim the same key
 * (`${orderId}:${status}`) in the shared registry, so a new order
 * shows exactly one toast whichever channel sees it first. Kitchen-only
 * staff (no orders.view, so no poll) still get the foreground toast.
 */

const KIND_TO_ORDER_STATUS: Record<string, string> = {
  NewOrder: "PendingConfirmation",
  OrderCancelled: "Cancelled",
};

/**
 * The dedupe key a foreground push claims — exported for tests.
 *
 * The backend payload ALWAYS carries data.dedupeKey (= eventId) plus
 * kind and, for orders, orderId. For an order kind the POLL key is
 * derived FIRST — `${orderId}:PendingConfirmation` for NewOrder,
 * exactly what orderAlerts claims (`${item.id}:${status}`) — or push
 * and poll would claim different keys and double-toast. dedupeKey /
 * eventId are the fallback for non-order alerts only.
 */
export function foregroundDedupeKey(push: ForegroundPush): string {
  const { data } = push;
  const orderId = data.orderId ?? data.order_id;
  const orderStatus = KIND_TO_ORDER_STATUS[data.kind ?? ""];
  if (orderId && orderStatus) return `${orderId}:${orderStatus}`;
  if (data.dedupeKey) return data.dedupeKey;
  if (orderId) {
    const status = data.status ?? data.kind ?? "push";
    return `${orderId}:${status}`;
  }
  if (data.eventId) return `push:${data.eventId}`;
  return `push:${data.kind ?? "alert"}:${push.title}`;
}

export function foregroundToast(push: ForegroundPush, plane: PushPlane): OrderToast | null {
  const key = foregroundDedupeKey(push);
  if (!claimAlertKey(key)) return null;
  const orderId = push.data.orderId ?? push.data.order_id ?? "";
  const path =
    allowedPushPath(push.data.deepLink ?? push.data.path ?? push.data.url) ??
    (orderId ? undefined : plane === "platform" ? "/platform" : "/app");
  return {
    id: key,
    orderId,
    title: push.title,
    body: push.body,
    path,
  };
}

export function usePushForeground(
  plane: PushPlane,
  enabled: boolean,
  addToast: (toast: OrderToast) => void,
  identity?: { userId?: string | null; tenantId?: string | null },
) {
  const addToastRef = useRef(addToast);
  addToastRef.current = addToast;
  const hasIdentity = identity !== undefined;
  const userId = identity?.userId;
  const tenantId = identity?.tenantId;
  // Turning alerts on/off in Settings changes the stored binding in
  // this same visit: restart the listener then, no reload needed.
  // The storage event covers another tab doing it.
  const [bindingNonce, setBindingNonce] = useState(0);
  useEffect(() => {
    const bump = () => setBindingNonce((n) => n + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key?.startsWith("dk.push.")) bump();
    };
    window.addEventListener(PUSH_BINDING_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PUSH_BINDING_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    // Identity known-but-empty (session user not loaded yet): wait —
    // never start the prior person's listener on a shared device.
    if (hasIdentity && !userId) return;
    const binding = storedBinding();
    const identifier = storedIdentifier();
    if (!identifier || !pushBindingMatches(binding, plane, { userId, tenantId })) return;
    // A pending revoke for this identifier means alerts were turned
    // off / signed out and the server has not confirmed yet: stay
    // silent until the retry resolves it.
    if (storedPendingRevoke()?.identifier === identifier) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let stopped = false;
    let unsubscribe: (() => void) | null = null;
    void (async () => {
      try {
        const status = await fetchPushStatus(plane, { userId, tenantId });
        if (stopped || !status.configured || !status.firebase) return;
        await refreshPushTokenIfRegistered(plane, status.firebase).catch(() => undefined);
        if (stopped) return;
        unsubscribe = await onForegroundPush(status.firebase, (push) => {
          const toast = foregroundToast(push, plane);
          if (toast) addToastRef.current(toast);
        });
        if (stopped) unsubscribe();
      } catch {
        /* push is best-effort beside the poll/inbox; never break the shell */
      }
    })();
    return () => {
      stopped = true;
      unsubscribe?.();
    };
  }, [plane, enabled, hasIdentity, userId, tenantId, bindingNonce]);
}
