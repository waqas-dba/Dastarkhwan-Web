import { useEffect, useState } from "react";
import { isServerDown, subscribeServerDown } from "./circuit";

/** Reactive view of the server-down circuit (the same state the
 *  global banner in app/providers.tsx renders from). Page-level
 *  plain-error states use this to suppress their own "Try again"
 *  while the banner shows: two retry buttons for one outage confuse
 *  low-literacy users, and the banner's "Try again now" is the
 *  single retry — it closes the circuit, re-probes the session and
 *  refetches the active errored queries, so the page behind it
 *  really is retried. The plain error message itself always stays.
 *  The 5s re-check mirrors the banner: cooldown expiry has no
 *  notify, so without it a suppressed button could stay hidden
 *  after the banner lifts by itself. */
export function useServerDown(): boolean {
  const [down, setDown] = useState(isServerDown());
  useEffect(() => {
    const update = () => setDown(isServerDown());
    update();
    const unsub = subscribeServerDown(update);
    const timer = window.setInterval(update, 5_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);
  return down;
}
