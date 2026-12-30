import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, BellOff, Send, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/misc";
import { ErrorState, SectionCard, SuccessNote, problemMessage } from "@/components/shared";
import {
  PUSH_CATEGORY_LABELS,
  detectPushEnvironment,
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  fetchPushStatus,
  sendPushTest,
  storedBinding,
  storedIdentifier,
  suppressedTestCopy,
  updatePushPreference,
  type PushCategory,
  type PushEnvironment,
  type PushPlane,
  type PushStatus,
} from "@/lib/push/pushClient";

/**
 * "Alerts on this phone" (Notifications + FCM). Sits beside New order
 * sound in tenant Settings; the platform plane renders the same card in
 * the platform My profile dialog (the existing account-settings home —
 * zero new navigation either way).
 *
 * Contextual visibility (owner 2026-12-28): on the tenant plane, when
 * the provider is not configured, the born-dark flag is off, or the
 * plan does not include phone alerts, this section is ABSENT from
 * ordinary Settings; only an attempt (typed search / deep link,
 * ?section=phone-alerts) lands here and explains — with no turn-on
 * offered. That supersedes the earlier registration-always-allowed
 * presentation (the backend still allows registration and entitlement
 * still gates ALL business push at send time; a phone already
 * registered keeps this section so it can be turned off). In-app
 * Alerts always still work. The platform plane is unchanged.
 *
 * Honest state machine, in order: loading/error (unknown never
 * hides), the contextual gate above, iOS-not-installed guidance,
 * unsupported browser, permission denied/default (permission
 * is only ever requested from the Turn on tap), on this device with
 * device count + business line, category toggles for eligible
 * categories only, security always-on row, test alert with honest
 * suppressed reasons, turn off on this phone. Shared-device copy
 * states the last-enabled plane generically — never a prior name.
 */
export function PhoneAlertsSection({
  plane,
  userId,
  tenantId = null,
  businessName = null,
  attempt = false,
}: {
  plane: PushPlane;
  userId: string;
  tenantId?: string | null;
  businessName?: string | null;
  /** Deep-link / typed-search attempt: explain instead of absent. */
  attempt?: boolean;
}) {
  const queryClient = useQueryClient();
  const [env, setEnv] = useState<PushEnvironment>(() => detectPushEnvironment());
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Permission can change in browser settings while this page is open;
  // re-read it when the person comes back instead of showing stale state.
  useEffect(() => {
    const refresh = () => setEnv(detectPushEnvironment());
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const statusQuery = useQuery({
    // Keyed by person+business: tenant B must never read tenant A's
    // cached status, and the identifier is presented only when the
    // stored binding matches this plane/person/business.
    queryKey: ["notifications", "push-status", plane, userId, tenantId],
    queryFn: () => fetchPushStatus(plane, { userId, tenantId }),
    retry: false,
    // Status is read even on a browser that cannot do push: the
    // contextual gate (configured / flag / plan) must be known before
    // this section may show at all on the tenant plane.
  });
  const status = statusQuery.data;

  const setStatus = (next: PushStatus) =>
    queryClient.setQueryData(
      ["notifications", "push-status", plane, userId, tenantId],
      next,
    );
  const refetch = () => statusQuery.refetch();

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    setNote(null);
    try {
      await action();
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      setBusy(null);
      setEnv(detectPushEnvironment());
    }
  };

  const turnOn = () =>
    run("on", async () => {
      if (!status?.firebase) return;
      try {
        await enablePushOnThisDevice(plane, status.firebase, { userId, tenantId });
      } catch (e) {
        if (e instanceof Error && e.message === "permission-not-granted") {
          setError(
            "Alerts were not allowed for Dastarkhwan on this phone, so nothing was turned on.",
          );
          return;
        }
        if (e instanceof Error && e.message === "token-unavailable") {
          setError(
            "This phone could not be set up for alerts just now. Check your connection and try again.",
          );
          return;
        }
        throw e;
      }
      await refetch();
      setNote("Alerts are on for this phone.");
    });

  const turnOff = () =>
    run("off", async () => {
      try {
        await disablePushOnThisDevice(plane, status?.firebase ?? null);
      } catch {
        // Server did not confirm: binding + pending-revoke hint are
        // kept and retried next sign-in; say so, never claim off.
        setError(
          "Alerts could not be turned off just now, so this phone may still get them. Dastarkhwan will try again next time you sign in on this phone.",
        );
        return;
      }
      await refetch();
      setNote("Alerts are off for this phone. Other phones are not changed.");
    });

  const sendTest = () =>
    run("test", async () => {
      const identifier = storedIdentifier();
      if (!identifier) {
        setError("This phone is not set up for alerts any more. Turn alerts on again.");
        await refetch();
        return;
      }
      const result = await sendPushTest(plane, identifier);
      if (result.status === "accepted") {
        setNote(
          "Test alert sent to this phone. It can take a moment to arrive — if it does not, check this phone's notification settings for Dastarkhwan.",
        );
      } else {
        setError(suppressedTestCopy(result.reason, plane));
      }
    });

  const toggleCategory = (category: PushCategory, enabled: boolean) =>
    run(`pref-${category}`, async () => {
      const preferences = await updatePushPreference(plane, category, enabled);
      if (status) setStatus({ ...status, preferences });
    });

  const heading = (
    <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
      <BellRing className="h-5 w-5 text-brand" aria-hidden />
      Alerts on this phone
    </h2>
  );
  const intro = (
    <p className="mb-3 text-sm text-muted">
      Get an alert on this phone even when Dastarkhwan is closed. Each phone is set up on its
      own — turning alerts on here does not change any other phone.
    </p>
  );

  if (statusQuery.isLoading) {
    // Ordinary Settings shows nothing until the verdict is known (no
    // born-dark flash); an attempt says it is checking.
    if (plane === "tenant" && !attempt) return null;
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <p className="text-sm text-muted" role="status">
          Checking phone alerts…
        </p>
      </SectionCard>
    );
  }

  if (statusQuery.isError || !status) {
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <ErrorState
          message="Phone alerts could not be checked just now. Nothing was changed."
          onRetry={() => void refetch()}
        />
      </SectionCard>
    );
  }

  // Contextual gate (tenant plane): not configured / flag off / not in
  // plan = absent ordinary, explain on attempt. A phone already
  // registered keeps the full section so it can be turned off.
  const gatedOff =
    plane === "tenant" &&
    (!status.configured || !status.firebase || !status.flagEnabled || !status.entitled) &&
    !status.thisDeviceRegistered;
  if (gatedOff && !attempt) return null;
  if (gatedOff) {
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <p className="text-sm text-ink" role="note">
          {!status.entitled
            ? "Your plan does not include phone alerts, so no alert will buzz this phone — including plan, bill and safety alerts. Alerts inside Dastarkhwan still work. To get phone alerts, see Plan & bills for a plan that includes them — ask the owner if you cannot see that page."
            : "Phone alerts are not switched on for businesses yet, so there is nothing to turn on. Alerts inside Dastarkhwan still work — new orders also sound while Dastarkhwan is open, if sound is on."}
        </p>
        {status.deviceCount > 0 ? (
          <p className="mt-2 text-sm text-muted" role="note">
            You already have {status.deviceCount} other{" "}
            {status.deviceCount === 1 ? "phone" : "phones"} set up for alerts, but no alert
            will buzz {status.deviceCount === 1 ? "it" : "them"} while{" "}
            {!status.entitled
              ? "your plan does not include phone alerts."
              : "phone alerts are not switched on for businesses yet."}
          </p>
        ) : null}
      </SectionCard>
    );
  }

  // iOS: web push only works from the Home Screen app. Guidance first,
  // before any unsupported/permission wording that would mislead.
  if (env.isIos && !env.installed) {
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <p className="text-sm text-ink" role="note">
          On iPhone and iPad, alerts only work when Dastarkhwan is added to the Home Screen.
          Tap the Share button in Safari, choose <strong>Add to Home Screen</strong>, then open
          Dastarkhwan from the Home Screen and come back here to turn alerts on.
        </p>
        <p className="mt-2 text-sm text-muted">
          Until then, alerts inside Dastarkhwan still work when you open it.
        </p>
      </SectionCard>
    );
  }

  if (!env.supported) {
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <p className="text-sm text-ink" role="note">
          This browser cannot show phone alerts. Try a recent Chrome or Edge on Android, or
          Safari from the Home Screen on iPhone. Alerts inside Dastarkhwan still work here.
        </p>
      </SectionCard>
    );
  }

  if (!status.configured || !status.firebase) {
    return (
      <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
        {heading}
        {intro}
        <p className="text-sm text-ink" role="note">
          Phone alerts are not set up yet, so there is nothing to turn on. Alerts inside
          Dastarkhwan still work — new orders also sound while Dastarkhwan is open, if sound is
          on.
        </p>
      </SectionCard>
    );
  }

  const binding = storedBinding();
  const lastEnabledElsewhere =
    !status.thisDeviceRegistered &&
    binding !== null &&
    (binding.plane !== plane ||
      binding.userId !== userId ||
      (plane === "tenant" && binding.tenantId !== null && binding.tenantId !== tenantId));
  const sendingPaused = !status.flagEnabled || (plane === "tenant" && !status.entitled);
  // This phone is not set up, but another one is: say so plainly, so
  // "off for this phone" is never read as "off everywhere" (and turning
  // this phone on is an addition, not a move).
  const otherPhonesNote =
    !status.thisDeviceRegistered && status.deviceCount > 0 ? (
      <p className="mb-3 text-sm text-muted" role="note">
        You already have {status.deviceCount} other{" "}
        {status.deviceCount === 1 ? "phone" : "phones"} set up for alerts. Turning alerts on
        here adds this phone — it does not change{" "}
        {status.deviceCount === 1 ? "that other phone" : "those other phones"}.
      </p>
    ) : null;
  const eligible = status.eligibleCategories;
  const preferenceFor = (category: PushCategory) =>
    status.preferences.find((p) => p.category === category);

  return (
    <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
      {heading}
      {intro}
      {note ? (
        <div className="mb-3">
          <SuccessNote>{note}</SuccessNote>
        </div>
      ) : null}
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      ) : null}

      {!status.flagEnabled ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          {plane === "platform"
            ? "Phone alerts are not switched on yet. You can set this phone up now — alerts will start when they are switched on."
            : "Phone alerts are not switched on for businesses yet. You can set this phone up now — alerts will start when they are switched on. Alerts inside Dastarkhwan still work."}
        </p>
      ) : null}
      {plane === "tenant" && !status.entitled ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Your plan does not include phone alerts, so no alert will buzz this phone — including
          plan, bill and safety alerts. You can still set this phone up, and alerts inside
          Dastarkhwan still work. To get phone alerts, see Plan &amp; bills for a plan that includes them —
          ask the owner if you cannot see that page.
        </p>
      ) : null}

      {env.permission === "denied" && !status.thisDeviceRegistered ? (
        <div>
          {otherPhonesNote}
          <p className="text-sm text-ink" role="note">
            This phone is blocking alerts for Dastarkhwan. Open this phone&apos;s browser or app
            settings, allow notifications for Dastarkhwan, then come back here.
          </p>
          <Button
            variant="outline"
            className="mt-3 min-h-touch lg:min-h-control"
            onClick={() => {
              setEnv(detectPushEnvironment());
              void refetch();
            }}
          >
            Check again
          </Button>
        </div>
      ) : status.thisDeviceRegistered ? (
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-ink" role="status">
            <Smartphone className="h-5 w-5 text-brand" aria-hidden />
            {env.permission === "denied"
              ? "Alerts are set up for this phone, but this phone is blocking them"
              : "Alerts are on for this phone"}
            {sendingPaused ? " — sending is paused (see above)" : ""}.
          </p>
          {env.permission === "denied" ? (
            <div className="mt-2">
              <p className="text-sm text-ink" role="note">
                This phone is blocking alerts for Dastarkhwan, so nothing will buzz here
                until notifications are allowed in this phone&apos;s browser or app
                settings. Alerts inside Dastarkhwan still work.
              </p>
              <Button
                variant="outline"
                className="mt-2 min-h-touch lg:min-h-control"
                onClick={() => {
                  setEnv(detectPushEnvironment());
                  void refetch();
                }}
              >
                Check again
              </Button>
            </div>
          ) : null}
          <p className="mt-1 text-sm text-muted">
            {plane === "platform"
              ? "This phone gets alerts for the Dastarkhwan platform team."
              : businessName
                ? `This phone gets alerts for ${businessName}.`
                : "This phone gets alerts for this business."}
            {status.deviceCount > 0
              ? ` You have ${status.deviceCount} ${status.deviceCount === 1 ? "phone" : "phones"} set up for alerts.`
              : ""}
          </p>

          {eligible.length > 0 ? (
            <div className="mt-4">
              <h3 className="mb-2 text-sm font-semibold">Which alerts buzz this phone</h3>
              <ul className="divide-y divide-line">
                {eligible.map((category) => {
                  const pref = preferenceFor(category);
                  const mandatory = category === "security" || pref?.mandatory === true;
                  const enabled = mandatory ? true : (pref?.enabled ?? true);
                  const label = PUSH_CATEGORY_LABELS[category];
                  return (
                    <li key={category} className="py-1">
                      {mandatory ? (
                        <div className="flex min-h-touch items-center justify-between gap-3 py-1">
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                              <ShieldCheck className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                              {label.title} — always on
                            </p>
                            <p className="text-sm text-muted">
                              {label.helper} Safety alerts cannot be turned off
                              {plane === "tenant"
                                ? ", but they only buzz this phone when your plan includes phone alerts and alerts are switched on."
                                : ", but they only buzz this phone when phone alerts are switched on."}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-semibold text-brand-deep">On</span>
                        </div>
                      ) : (
                        <Switch
                          checked={enabled}
                          onChange={(v) => void toggleCategory(category, v)}
                          ariaLabel={`${label.title} alerts`}
                          disabled={busy !== null}
                          layout="label-track-word"
                          wordAfter={enabled ? "On" : "Off"}
                          label={
                            <>
                              <span className="block text-sm font-medium text-ink">{label.title}</span>
                              <span className="block text-sm text-muted">{label.helper}</span>
                            </>
                          }
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted" role="note">
              No alert kinds are available for your role right now, so this phone will stay
              quiet. Alerts inside Dastarkhwan still work.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="min-h-touch lg:min-h-control"
              disabled={busy !== null || sendingPaused || env.permission === "denied"}
              onClick={() => void sendTest()}
            >
              <Send className="h-5 w-5" aria-hidden />
              {busy === "test" ? "Sending…" : "Send a test alert"}
            </Button>
            <Button
              variant="outline"
              className="min-h-touch lg:min-h-control"
              disabled={busy !== null}
              onClick={() => void turnOff()}
            >
              <BellOff className="h-5 w-5" aria-hidden />
              {busy === "off" ? "Turning off…" : "Turn off on this phone"}
            </Button>
          </div>
          {env.permission === "denied" ? (
            <p className="mt-2 text-sm text-muted" role="note">
              A test alert cannot buzz this phone while notifications are blocked.
            </p>
          ) : sendingPaused ? (
            <p className="mt-2 text-sm text-muted" role="note">
              {plane === "tenant" && !status.entitled
                ? "A test alert cannot be sent while your plan does not include phone alerts."
                : "A test alert cannot be sent while phone alerts are not switched on."}
            </p>
          ) : null}
        </div>
      ) : (
        <div>
          {lastEnabledElsewhere ? (
            <p className="mb-3 text-sm text-ink" role="note">
              This phone was last set up for{" "}
              {binding?.plane === "platform" && plane === "tenant"
                ? "platform team alerts"
                : binding?.plane === "tenant" && plane === "platform"
                  ? "business alerts"
                  : "another business or person"}
              . A phone gets alerts for one place at a time — turning alerts on here moves them
              here.
            </p>
          ) : null}
          {otherPhonesNote}
          <p className="text-sm text-ink">
            Alerts are off for this phone.
            {env.permission === "default"
              ? " When you tap Turn on, this phone will ask if Dastarkhwan may send alerts."
              : ""}
          </p>
          <Button
            className="mt-3 min-h-touch lg:min-h-control"
            disabled={busy !== null}
            onClick={() => void turnOn()}
          >
            <BellRing className="h-5 w-5" aria-hidden />
            {busy === "on" ? "Turning on…" : "Turn on alerts on this phone"}
          </Button>
        </div>
      )}
    </SectionCard>
  );
}
