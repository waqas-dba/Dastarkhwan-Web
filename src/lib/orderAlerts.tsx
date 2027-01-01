import { useCallback, useEffect, useRef, useState } from "react";
import { SectionCard } from "@/components/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, X } from "lucide-react";
import { ordersApi, type OrderSummary } from "@/features/orders/api";
import { dineInTableLabel, orderChannelLabel, orderTypeLabel } from "@/features/orders/model";
import { ageLabel, isEscalated, unacceptedThresholdMinutes } from "@/features/orders/urgency";
import { pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ApiProblem } from "@/lib/api/problem";
import { isServerDown } from "@/lib/api/circuit";
import { ORDER_STATUS } from "@/lib/enums";

/**
 * Incremental order polling + new-order alerting.
 *
 * One shared loop for the whole workspace shell: every ~5s while the tab
 * is visible it asks GET /orders/changes for only what changed since an
 * opaque cursor (never a full list refetch, never a page refresh).
 * Changed orders invalidate just the affected caches (lists, counts,
 * kitchen, that order's detail). A genuinely new order (or a cancel)
 * raises one toast + optional beep, deduped by id+status, so reconnects
 * and overlapping cursors can never double-alert. Sound is opt-in
 * (browser autoplay rules): "Enable sound" unlocks WebAudio on tap;
 * mute persists on this device. Polling pauses while hidden and stops
 * on unmount/logout (the shell unmounts).
 *
 * The sound choice is a per-device preference (localStorage, never a
 * token/secret) shared by the toast buttons and the Settings section
 * (B8/UX-019): changing it anywhere updates every mounted listener at
 * once via a window event, and other tabs via the storage event — no
 * reload, and no waiting for a toast to discover the setting.
 */

const POLL_MS = 5_000;
const SOUND_KEY = "dk.orderSound";
const SOUND_EVENT = "dk:order-sound-changed";

export interface OrderToast {
  id: string;
  orderId: string;
  title: string;
  body: string;
  /** Allowlisted in-app path for non-order push toasts (billing,
   *  safety, platform). Order toasts leave it unset and open the order. */
  path?: string;
}

/**
 * One dedupe registry shared by the 5s poll and foreground phone
 * alerts (FCM): whichever sees an alert first claims its key and shows
 * the single toast; the other stays silent. Poll keys are
 * `${orderId}:${status}`; the push foreground handler derives the same
 * key from the payload so a new order never toasts twice.
 */
const claimedAlertKeys = new Set<string>();

export function claimAlertKey(key: string): boolean {
  if (claimedAlertKeys.has(key)) return false;
  claimedAlertKeys.add(key);
  // Keep the dedupe memory bounded on a long shift.
  if (claimedAlertKeys.size > 500) {
    const oldest = claimedAlertKeys.values().next().value;
    if (oldest) claimedAlertKeys.delete(oldest);
  }
  return true;
}

/** Test seam: forget claimed keys between journeys. */
export function resetClaimedAlertKeys() {
  claimedAlertKeys.clear();
  seenOrderVersions.clear();
}

/** ORD-UX-01: exact-version dedupe beside the claim registry. The
 *  claim key (order+status, shared with push) decides the one toast;
 *  this set remembers every order VERSION the poll already processed
 *  (concurrency stamp, else updated-at, else status) so an overlapping
 *  cursor replaying the same version is dropped before it can touch
 *  caches or toasts again. A genuinely newer version still processes. */
const seenOrderVersions = new Set<string>();
export function orderVersionKey(item: OrderSummary): string {
  const version = item.concurrencyStamp ?? item.updatedAtUtc ?? String(item.status);
  return `${item.id}:${version}`;
}
export function claimOrderVersion(item: OrderSummary): boolean {
  const key = orderVersionKey(item);
  if (seenOrderVersions.has(key)) return false;
  seenOrderVersions.add(key);
  if (seenOrderVersions.size > 1000) {
    const oldest = seenOrderVersions.values().next().value;
    if (oldest) seenOrderVersions.delete(oldest);
  }
  return true;
}

/** ORD-UX-01 exact preview: the toast names THIS order — number,
 *  customer, kind/table, channel, total, branch, age — from the feed
 *  row itself, never a generic "new order". Overdue (unaccepted past
 *  the owner's threshold) is said in words, not colour alone. */
export function orderToastFor(item: OrderSummary, now = Date.now()): OrderToast | null {
  const status = enumName(item.status, ORDER_STATUS);
  const tableLabel = dineInTableLabel(item);
  const kind = tableLabel ?? orderTypeLabel(item.orderType);
  const preview = [
    item.customerName,
    kind,
    orderChannelLabel(item.channel),
    pkr(item.total),
    item.branchName ?? null,
    ageLabel(item.createdAtUtc, now),
  ].filter(Boolean).join(" · ");
  if (status === "PendingConfirmation") {
    const overdue = isEscalated(item, now);
    return {
      id: `${item.id}:${status}`,
      orderId: item.id,
      title: `New order ${item.orderNumber}${tableLabel ? ` — ${tableLabel}` : ""}`,
      body: overdue
        ? `Waiting too long — not accepted for over ${unacceptedThresholdMinutes()} minutes. ${preview} — tap to open and accept.`
        : `${preview} — tap to open and accept.`,
    };
  }
  if (status === "Cancelled") {
    return {
      id: `${item.id}:${status}`,
      orderId: item.id,
      title: `Order ${item.orderNumber} cancelled${tableLabel ? ` — ${tableLabel}` : ""}`,
      body: `${preview}. It will not be prepared.`,
    };
  }
  return null;
}

/** "off" = never chosen on this device; "muted" = chosen off. Both are
 *  silent; the difference only keeps the first-run toast prompt honest. */
export type SoundMode = "off" | "on" | "muted";

export function loadSoundMode(): SoundMode {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    return raw === "on" || raw === "muted" ? raw : "off";
  } catch {
    return "off";
  }
}

/** Persist the choice on this device and tell every listener (this tab
 *  via SOUND_EVENT, other tabs via the storage event). */
export function saveSoundMode(mode: SoundMode) {
  try {
    localStorage.setItem(SOUND_KEY, mode);
  } catch {
    /* device storage blocked — mode still applies this visit */
  }
  window.dispatchEvent(new CustomEvent<SoundMode>(SOUND_EVENT, { detail: mode }));
}

let audioCtx: AudioContext | null = null;
/** Play the new-order sound once. Also the Settings "Test sound"
 *  button — it plays even while sound is off, so the person can hear
 *  what they would be turning on. Best-effort: browsers may refuse
 *  audio before any tap on the page. */
export function playOrderSound() {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const t = audioCtx.currentTime;
    for (const [offset, freq] of [
      [0, 880],
      [0.18, 1174],
    ] as const) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, t + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, t + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.16);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + offset);
      osc.stop(t + offset + 0.18);
    }
  } catch {
    /* sound is best-effort; the toast is the guarantee */
  }
}

/**
 * The per-device order-sound choice, shared by the shell's alert loop,
 * the toast buttons and the Settings section. Every mounted copy stays
 * in step: a change in Settings applies to the very next order alert
 * without a reload, and a change in another tab applies here too.
 */
export function useOrderSound() {
  const [soundMode, setSoundMode] = useState<SoundMode>(loadSoundMode);

  useEffect(() => {
    const onChange = (e: Event) => {
      const mode = (e as CustomEvent<SoundMode>).detail;
      if (mode === "on" || mode === "muted" || mode === "off") setSoundMode(mode);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SOUND_KEY) setSoundMode(loadSoundMode());
    };
    window.addEventListener(SOUND_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SOUND_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setSound = useCallback((mode: SoundMode) => {
    setSoundMode(mode);
    saveSoundMode(mode);
    // Turning sound on plays it once, on the tap — this is also what
    // unlocks WebAudio under browser autoplay rules.
    if (mode === "on") playOrderSound();
  }, []);

  return { soundMode, setSound };
}

export function useOrderAlerts(enabled: boolean, scopeKey = "") {
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<OrderToast[]>([]);
  const { soundMode, setSound } = useOrderSound();
  const cursorRef = useRef<string | null>(null);
  const soundRef = useRef(soundMode);
  soundRef.current = soundMode;

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  /** Foreground phone alerts join this same stack (one toast surface,
   *  deduped by the shared claim registry before they get here). Works
   *  even when order polling is off for this person — a kitchen-only
   *  phone still sees its alert toast. */
  const addToast = useCallback(
    (toast: OrderToast) => {
      setToasts((prev) =>
        prev.some((t) => t.id === toast.id) ? prev : [toast, ...prev].slice(0, 5),
      );
      if (soundRef.current === "on") playOrderSound();
      window.setTimeout(() => dismiss(toast.id), 30_000);
    },
    [dismiss],
  );

  // Scope change (person / business / working branch switch, or
  // sign-out): claimed dedupe keys, seen versions, the poll cursor
  // and visible toasts belong to the previous scope. Keeping them
  // would silence the new scope's first alert for an order id the
  // previous scope already claimed, and replay/skip changes across
  // the switch. Reset and re-seed (seed poll never toasts history).
  const scopeRef = useRef(scopeKey);
  useEffect(() => {
    if (scopeRef.current === scopeKey) return;
    scopeRef.current = scopeKey;
    resetClaimedAlertKeys();
    cursorRef.current = null;
    setToasts([]);
  }, [scopeKey]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let inFlight = false;

    const poll = async () => {
      if (stopped || inFlight) return;
      if (typeof document !== "undefined" && document.hidden) return;
      // NET-01: circuit open (backend unreachable) — skip the fetch;
      // the 5s tick stays armed and polling resumes after cooldown.
      if (isServerDown()) return;
      inFlight = true;
      const scopeAtStart = scopeRef.current;
      try {
        const feed = await ordersApi.changes(cursorRef.current);
        // Scope switched mid-flight: this feed belongs to the old
        // person/business/branch — never toast or claim from it.
        if (stopped || scopeRef.current !== scopeAtStart) return;
        const seeded = cursorRef.current === null;
        cursorRef.current = feed.nextCursor ?? cursorRef.current;
        if (!seeded && feed.items.length > 0) {
          const fresh: OrderToast[] = [];
          const changed: OrderSummary[] = [];
          for (const item of feed.items as OrderSummary[]) {
            // Same order version replayed by an overlapping cursor:
            // already processed — no second toast, no cache churn.
            if (!claimOrderVersion(item)) continue;
            changed.push(item);
            const status = enumName(item.status, ORDER_STATUS);
            const key = `${item.id}:${status}`;
            // Shared with foreground phone alerts: first sighting
            // (poll or push) shows the one toast, the other is silent.
            if (!claimAlertKey(key)) continue;
            const toast = orderToastFor(item);
            if (toast) fresh.push(toast);
          }
          // Targeted updates only: lists/counts/kitchen/unread + the
          // changed orders' details. No app or page refresh.
          if (changed.length > 0) {
            void queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "counts"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
            // ORD-UX-05: the same order updates in place on the
            // Delivery board, Tables and Today — no page refresh.
            void queryClient.invalidateQueries({ queryKey: ["delivery", "board"] });
            void queryClient.invalidateQueries({ queryKey: ["payments", "cod"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "reports", "summary"] });
            for (const item of changed)
              void queryClient.invalidateQueries({ queryKey: ["orders", item.id] });
          }
          if (fresh.length > 0) {
            // Never silently drop alerts past the visible stack: the
            // overflow becomes one honest summary toast.
            const shown = fresh.slice(0, 4);
            if (fresh.length > shown.length) {
              shown.push({
                id: `more-${Date.now()}`,
                orderId: fresh[shown.length]!.orderId,
                title: `${fresh.length - shown.length} more order alerts`,
                body: "Open Orders to see them all.",
              });
            }
            setToasts((prev) => [...shown, ...prev].slice(0, 5));
            if (soundRef.current === "on") playOrderSound();
            for (const toast of shown)
              window.setTimeout(() => dismiss(toast.id), 30_000);
          }
        }
        if (feed.hasMore && !stopped) {
          inFlight = false;
          void poll();
          return;
        }
      } catch (e) {
        // An invalid/expired cursor is rejected by the server: keeping
        // it would silently kill alerting for the whole shift. Drop it
        // and resync — the next poll seeds fresh (no toast flood) and
        // list/count caches refresh from the server truth.
        if (
          e instanceof ApiProblem &&
          (e.code.includes("cursor") || e.status === 400)
        ) {
          cursorRef.current = null;
          void queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
          void queryClient.invalidateQueries({ queryKey: ["orders", "counts"] });
          void queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
        }
        /* otherwise offline/auth-refresh in flight: next tick retries;
           cursor kept, so nothing is missed and nothing double-alerts */
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, queryClient, dismiss]);

  return { toasts, dismiss, addToast, soundMode, setSound };
}

export function OrderAlertToasts({
  toasts,
  dismiss,
  soundMode,
  setSound,
  onOpen,
}: {
  toasts: OrderToast[];
  dismiss: (id: string) => void;
  soundMode: SoundMode;
  setSound: (mode: SoundMode) => void;
  onOpen: (orderId: string, path?: string) => void;
}) {
  return (
    <div className="pointer-events-none fixed bottom-20 end-3 z-[90] flex w-[min(92vw,360px)] flex-col gap-2 md:bottom-4">
      <div aria-live="polite" className="flex flex-col gap-2">
        {toasts.map((toast) => (
          <SectionCard key={toast.id} role="alert" className="pointer-events-auto flex items-start gap-2 mb-0 shadow-pop">
            <Bell className="mt-0.5 h-6 w-6 shrink-0 text-brand-deep" aria-hidden />
            <button
              type="button"
              onClick={() => {
                dismiss(toast.id);
                onOpen(toast.orderId, toast.path);
              }}
              className="min-h-touch min-w-0 flex-1 text-start"
            >
              <span className="block text-base font-extrabold text-ink">{toast.title}</span>
              <span className="block text-base text-muted">{toast.body}</span>
            </button>
            <button
              type="button"
              aria-label="Dismiss alert"
              onClick={() => dismiss(toast.id)}
              className="flex min-h-touch min-w-touch items-center justify-center rounded-control text-muted"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </SectionCard>
        ))}
      </div>
      {toasts.length > 0 && soundMode !== "on" ? (
        <button
          type="button"
          onClick={() => setSound("on")}
          className="pointer-events-auto flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-4 text-base font-extrabold text-on-brand shadow-pop"
        >
          <Bell className="h-5 w-5" aria-hidden /> Enable sound for new orders
        </button>
      ) : null}
      {toasts.length > 0 && soundMode === "on" ? (
        <button
          type="button"
          onClick={() => setSound("muted")}
          className="pointer-events-auto flex min-h-touch items-center justify-center gap-2 rounded-control border border-line bg-surface px-4 text-base font-bold text-ink shadow-pop"
        >
          <BellOff className="h-5 w-5" aria-hidden /> Mute order sound
        </button>
      ) : null}
    </div>
  );
}
