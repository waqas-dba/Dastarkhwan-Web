import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CircleDot, Download, QrCode, RotateCcw, Shapes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { isValidPolygon, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { downloadQrPng, storeApi, type BranchDto } from "./api";
import { TableSetup } from "@/features/tables/TableSetup";
import { tablesApi } from "@/features/tables/api";
import { ApiProblem } from "@/lib/api/problem";
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";
import { usePlanEntitlements } from "./planEntitlements";
import {
  addressLengthError,
  amountError,
  dayHoursError,
  emailError,
  phoneError,
  whatsAppError,
  radiusError,
  specialDateError,
  weekHoursError,
  type HourInterval,
} from "./validate";
import { BeforeYouOpen } from "./BeforeYouOpen";
import { branchChecklist, checklistComplete } from "./completeness";
import type { StoreDto } from "./api";

const MapPicker = lazy(() => import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })));
const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TABS = ["Basics", "Address & place", "Opening hours", "Ways to order", "Delivery & payment", "Tables", "QR codes"] as const;

export default function BranchDetailPage() {
  const { branchId: id = "" } = useParams();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("store.manage");
  const branch = useQuery({ queryKey: qk.branch(id), queryFn: () => storeApi.getBranch(id) });
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const hours = useQuery({
    queryKey: ["store", "hours", id],
    queryFn: () => storeApi.getHours(id),
    retry: false,
  });
  const [tab, setTab] = useState<(typeof TABS)[number]>("Basics");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.branch(id) });
    await queryClient.invalidateQueries({ queryKey: qk.branches });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await invalidate();
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (branch.isLoading) return <SkeletonPage />;
  if (branch.isError || !branch.data)
    return <ErrorState message={problemMessage(branch.error)} onRetry={() => void branch.refetch()} />;
  const b = branch.data;
  const status = enumName(b.status, BRANCH_STATUS);
  const storeStatus = store.data ? enumName(store.data.status, BRANCH_STATUS) : null;
  // M9: backend freezes every branch write when the branch (or its shop) is
  // Closed — present read-only instead of editors that always 409.
  const frozen = status === "Closed" || storeStatus === "Closed";
  const canEdit = canManage && !frozen;

  return (
    <div>
      <Link to="/app/store/branches" className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All branches
      </Link>
      <PageHeader
        title={b.name}
        subtitle={`Branch code: ${b.code}`}
        action={
          <div className="flex items-center gap-2">
            <Badge tone={status === "Active" ? "success" : "warning"}>{status}</Badge>
            {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
          </div>
        }
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {frozen ? (
        <p className="mb-4 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          {status === "Closed"
            ? "This branch is closed — its settings can no longer be changed. It no longer counts against the branches in your plan."
            : "Your shop is closed — branch settings can no longer be changed."}
        </p>
      ) : null}

      <div className="mb-4 flex gap-1 overflow-x-auto" role="tablist" aria-label="Branch settings">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`min-h-touch whitespace-nowrap rounded-lg px-3 font-medium ${tab === t ? "bg-brand text-white" : "bg-surface text-ink border border-line"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {status === "Draft" || status === "Suspended" ? (
        <BeforeYouOpen
          items={branchChecklist(store.data, b, hours.data)}
          onFixTab={(t) => setTab(t as (typeof TABS)[number])}
        />
      ) : null}

      {tab === "Basics" ? (
        <BasicsTab
          b={b}
          store={store.data}
          complete={checklistComplete(branchChecklist(store.data, b, hours.data))}
          canManage={canEdit}
          run={run}
        />
      ) : null}
      {tab === "Address & place" ? <AddressTab b={b} canManage={canEdit} run={run} /> : null}
      {tab === "Opening hours" ? <HoursTab branchId={id} canManage={canEdit} run={run} /> : null}
      {tab === "Ways to order" ? <ChannelsTab b={b} store={store.data} canManage={canEdit} run={run} /> : null}
      {tab === "Delivery & payment" ? <DeliveryTab b={b} canManage={canEdit} run={run} /> : null}
      {tab === "Tables" ? (
        <BranchTablesTab branchId={id} storeName={store.data?.name ?? "Our shop"} readOnly={!canEdit} />
      ) : null}
      {tab === "QR codes" ? <QrTab b={b} canManage={canEdit} run={run} /> : null}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function BasicsTab({ b, store, complete, canManage, run }: { b: BranchDto; store?: StoreDto; complete: boolean; canManage: boolean; run: Run }) {
  const [confirmClose, setConfirmClose] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const status = enumName(b.status, BRANCH_STATUS);
  const [form, setForm] = useState({ name: b.name, phone: b.phone ?? "", whatsAppNumber: b.whatsAppNumber ?? "", email: b.email ?? "", timezone: b.timezone || "Asia/Karachi" });
  useEffect(() => {
    setForm({ name: b.name, phone: b.phone ?? "", whatsAppNumber: b.whatsAppNumber ?? "", email: b.email ?? "", timezone: b.timezone || "Asia/Karachi" });
  }, [b]);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <Field label="Branch name" htmlFor="bname">
        <Input id="bname" value={form.name} onChange={set("name")} disabled={!canManage} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone (this branch)" htmlFor="bphone" optional helper="Leave empty to use the shop's number.">
          <Input id="bphone" type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} disabled={!canManage} />
        </Field>
        <Field label="WhatsApp (this branch)" htmlFor="bwa" optional helper="Leave empty to use the shop's WhatsApp number. Customers send their placed order to this number.">
          <Input id="bwa" type="tel" inputMode="tel" value={form.whatsAppNumber} onChange={set("whatsAppNumber")} disabled={!canManage} />
        </Field>
        <Field label="Email (this branch)" htmlFor="bemail" optional>
          <Input id="bemail" type="email" inputMode="email" value={form.email} onChange={set("email")} disabled={!canManage} />
        </Field>
        <Field label="Time zone" htmlFor="btz">
          <Select id="btz" value={form.timezone} onChange={set("timezone")} disabled={!canManage}>
            <option value="Asia/Karachi">Pakistan (Asia/Karachi)</option>
            {form.timezone !== "Asia/Karachi" ? (
              <option value={form.timezone}>{form.timezone}</option>
            ) : null}
          </Select>
        </Field>
      </div>
      <p className="mb-3 text-sm text-muted">Customers currently reach this branch at: {b.resolvedPhone ?? "—"}</p>
      {/* Any ordering channel needs the number — dine-in table orders get
          the WhatsApp handoff too (M3). A whitespace-only branch field is
          "not set", so it falls back to the shop number like an empty one. */}
      {(b.deliveryEnabled || b.takeawayEnabled || b.dineInEnabled) &&
      !hasUsableWhatsAppNumber(form.whatsAppNumber.trim() || store?.whatsAppNumber) ? (
        <p className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Customers will not get a WhatsApp message for their orders. Add a WhatsApp
          number here or for the shop — orders still reach your portal without it.
        </p>
      ) : null}
      {localErr ? <div className="mb-3"><ErrorState message={localErr} /></div> : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              const problem =
                (!form.name.trim()
                  ? "Please write the branch name."
                  : form.name.trim().length > 160
                    ? "The branch name is too long — at most 160 letters."
                    : null) ??
                phoneError("branch phone number", form.phone) ??
                whatsAppError("branch WhatsApp number", form.whatsAppNumber) ??
                emailError(form.email);
              if (problem) {
                setLocalErr(problem);
                return;
              }
              setLocalErr(null);
              void run(
                () =>
                  storeApi.updateBranch(b.id, {
                    name: form.name,
                    phone: form.phone || null,
                    whatsAppNumber: form.whatsAppNumber || null,
                    email: form.email || null,
                    timezone: form.timezone,
                  }),
                "Branch saved.",
              );
            }}
          >
            Save
          </Button>
          {!b.isMain && status !== "Closed" ? (
            <Button variant="outline" onClick={() => void run(() => storeApi.setMain(b.id), "This is now your main branch.")}>
              Make main branch
            </Button>
          ) : null}
          {status === "Draft" ? (
            <Button variant="outline" disabled={!complete} onClick={() => void run(() => storeApi.branchLifecycle(b.id, "activate"), "Branch is open.")}>
              Open branch
            </Button>
          ) : null}
          {status === "Suspended" ? (
            <Button variant="outline" disabled={!complete} onClick={() => void run(() => storeApi.branchLifecycle(b.id, "reactivate"), "Branch is open again.")}>
              Re-open branch
            </Button>
          ) : null}
          {status === "Active" ? (
            <Button variant="outline" onClick={() => void run(() => storeApi.branchLifecycle(b.id, "suspend"), "Branch paused.")}>
              Pause branch
            </Button>
          ) : null}
          {status !== "Closed" ? (
            <Button variant="destructive" onClick={() => setConfirmClose(true)}>
              Close branch forever
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmClose}
        title="Close this branch forever?"
        body={
          b.isMain
            ? "This cannot be undone. This is your main branch — your next branch becomes the main one. The branch stops counting against your plan, its table QR codes stop working, and its settings can no longer be changed."
            : "This cannot be undone. The branch stops counting against your plan, its table QR codes stop working, and its settings can no longer be changed."
        }
        confirmLabel="Close branch forever"
        destructive
        onClose={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          void run(() => storeApi.branchLifecycle(b.id, "close"), "Branch closed.");
        }}
      />
    </section>
  );
}

function AddressTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const a = b.address ?? {};
  const [form, setForm] = useState({
    country: a.country ?? "PK",
    province: a.province ?? "",
    district: a.district ?? "",
    city: a.city ?? "",
    locality: a.locality ?? "",
    street: a.street ?? "",
    building: a.building ?? "",
    landmark: a.landmark ?? "",
    postalCode: a.postalCode ?? "",
  });
  const [pin, setPin] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>({
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    radiusKm: b.deliveryRadiusKm ?? null,
  });
  const [localErr, setLocalErr] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const addressError = (): string | null => {
    const country = form.country.trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country))
      return "The country code must be 2 letters, like PK for Pakistan.";
    if (!form.province.trim()) return "Please write the province or region.";
    if (!form.district.trim()) return "Please write the district.";
    if (!form.city.trim()) return "Please write the city.";
    if (!form.street.trim()) return "Please write the street.";
    return addressLengthError(form);
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      {localErr ? <div className="mb-3"><ErrorState message={localErr} /></div> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Country code" htmlFor="country" helper="2 letters — PK for Pakistan."><Input id="country" value={form.country} onChange={set("country")} disabled={!canManage} maxLength={2} autoComplete="country" /></Field>
        <Field label="Province / Region" htmlFor="province"><Input id="province" value={form.province} onChange={set("province")} disabled={!canManage} placeholder="e.g. Punjab, AJK" required /></Field>
        <Field label="District" htmlFor="district"><Input id="district" value={form.district} onChange={set("district")} disabled={!canManage} required /></Field>
        <Field label="City" htmlFor="city"><Input id="city" value={form.city} onChange={set("city")} disabled={!canManage} required /></Field>
        <Field label="Street" htmlFor="street"><Input id="street" value={form.street} onChange={set("street")} disabled={!canManage} required /></Field>
        <Field label="Area / Locality" htmlFor="locality" optional><Input id="locality" value={form.locality} onChange={set("locality")} disabled={!canManage} /></Field>
        <Field label="Building" htmlFor="building" optional><Input id="building" value={form.building} onChange={set("building")} disabled={!canManage} /></Field>
        <Field label="Landmark" htmlFor="landmark" optional helper="Something people know nearby — helps riders find you."><Input id="landmark" value={form.landmark} onChange={set("landmark")} disabled={!canManage} /></Field>
        <Field label="Postal code" htmlFor="postal" optional><Input id="postal" inputMode="numeric" value={form.postalCode} onChange={set("postalCode")} disabled={!canManage} /></Field>
      </div>
      {canManage ? (
        <Button
          onClick={() => {
            const problem = addressError();
            if (problem) {
              setLocalErr(problem);
              return;
            }
            setLocalErr(null);
            void run(
              () =>
                storeApi.updateAddress(b.id, {
                  country: form.country.trim().toUpperCase() || null,
                  province: form.province || null,
                  district: form.district || null,
                  city: form.city || null,
                  locality: form.locality || null,
                  street: form.street || null,
                  building: form.building || null,
                  landmark: form.landmark || null,
                  postalCode: form.postalCode || null,
                }),
              "Address saved.",
            );
          }}
        >
          Save address
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">Where is the branch on the map?</h3>
      <p className="mb-2 text-sm text-muted">
        Put the pin on your branch — it is needed before the branch can open, and delivery
        distance is measured from it. The delivery area itself is set under “Delivery &amp;
        payment”.
      </p>
      {pin.latitude == null ? (
        <p className="mb-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          No pin yet — tap the map where your branch is, then press “Save map place”.
        </p>
      ) : null}
      <Suspense fallback={<p className="text-muted">Loading map…</p>}>
        <MapPicker value={pin} onChange={setPin} />
      </Suspense>
      {canManage ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={pin.latitude == null}
            onClick={() => void run(() => storeApi.updateLocation(b.id, pin.latitude, pin.longitude), "Map place saved.")}
          >
            Save map place
          </Button>
          <Button
            variant="ghost"
            onClick={() => void run(() => storeApi.updateLocation(b.id, null, null), "Map place removed.")}
          >
            Remove map place
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function HoursTab({ branchId, canManage, run }: { branchId: string; canManage: boolean; run: Run }) {
  const hours = useQuery({ queryKey: ["store", "hours", branchId], queryFn: () => storeApi.getHours(branchId) });
  const [days, setDays] = useState<{ day: number; intervals: { opensAt: string; closesAt: string }[] }[]>([]);
  const [special, setSpecial] = useState({ date: "", closed: true, reason: "" });
  const [specialIntervals, setSpecialIntervals] = useState<HourInterval[]>([
    { opensAt: "09:00", closesAt: "22:00" },
  ]);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [confirmRemoveSpecial, setConfirmRemoveSpecial] = useState<string | null>(null);
  useEffect(() => {
    if (hours.data) {
      const map = new Map(hours.data.weekly.map((d) => [Number(d.day), d.intervals]));
      setDays(
        DAY_NAMES.map((_, i) => ({
          day: i,
          intervals: (map.get(i) ?? []).map((iv) => ({ opensAt: String(iv.opensAt).slice(0, 5), closesAt: String(iv.closesAt).slice(0, 5) })),
        })),
      );
    }
  }, [hours.data]);
  if (hours.isLoading) return <SkeletonPage />;
  // Never open a blank editor on a failed read: Save full-replaces the week,
  // so editing from blank would wipe the branch's real hours.
  if (hours.isError)
    return (
      <section className="rounded-xl border border-line bg-surface p-5">
        <ErrorState
          message={`Your opening hours could not be loaded, so they are not shown for editing. ${problemMessage(hours.error)}`}
          onRetry={() => void hours.refetch()}
        />
      </section>
    );
  const setInterval = (dayIdx: number, ivIdx: number, key: "opensAt" | "closesAt", value: string) =>
    setDays((ds) => ds.map((d, i) => (i === dayIdx ? { ...d, intervals: d.intervals.map((iv, j) => (j === ivIdx ? { ...iv, [key]: value } : iv)) } : d)));
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      {localErr ? <div className="mb-3"><ErrorState message={localErr} /></div> : null}
      <p className="mb-4 text-sm text-muted">Set the times you are open each day. A day with no times is closed. Overnight is fine — for example open 18:00, close 02:00.</p>
      <div className="space-y-3">
        {days.map((d, di) => (
          <div key={d.day} className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">{DAY_NAMES[d.day]}</span>
              {canManage ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={d.intervals.length >= 4} onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: [...x.intervals, { opensAt: "09:00", closesAt: "22:00" }] } : x)))}>
                    Add time
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: [] } : x)))}>
                    Closed
                  </Button>
                </div>
              ) : null}
            </div>
            {d.intervals.length === 0 ? <p className="text-sm text-muted">Closed</p> : null}
            {d.intervals.map((iv, ii) => (
              <div key={ii} className="mb-2 flex flex-wrap items-center gap-2">
                <label className="text-sm">Open <Input type="time" className="w-36" value={iv.opensAt} disabled={!canManage} onChange={(e) => setInterval(di, ii, "opensAt", e.target.value)} /></label>
                <label className="text-sm">Close <Input type="time" className="w-36" value={iv.closesAt} disabled={!canManage} onChange={(e) => setInterval(di, ii, "closesAt", e.target.value)} /></label>
                {canManage ? (
                  <Button size="sm" variant="ghost" onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: x.intervals.filter((_, j) => j !== ii) } : x)))}>
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ))}
      </div>
      {canManage ? (
        <Button
          className="mt-4"
          onClick={() => {
            const weekProblem = weekHoursError(DAY_NAMES, days);
            if (weekProblem) {
              setLocalErr(weekProblem);
              return;
            }
            setLocalErr(null);
            void run(
              () =>
                storeApi.updateHours(
                  branchId,
                  days
                    .filter((d) => d.intervals.length > 0)
                    .map((d) => ({
                      day: d.day,
                      intervals: d.intervals.map((iv) => ({
                        opensAt: `${iv.opensAt}:00`,
                        closesAt: `${iv.closesAt}:00`,
                      })),
                    })),
                ),
              "Opening hours saved.",
            );
          }}
        >
          Save opening hours
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">Special day (holiday or different hours)</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Date" htmlFor="spDate"><Input id="spDate" type="date" value={special.date} onChange={(e) => setSpecial((s) => ({ ...s, date: e.target.value }))} disabled={!canManage} /></Field>
        <Field label="Reason" htmlFor="spReason" optional><Input id="spReason" value={special.reason} onChange={(e) => setSpecial((s) => ({ ...s, reason: e.target.value }))} disabled={!canManage} placeholder="e.g. Eid" /></Field>
        <div className="flex items-end pb-4">
          <Switch checked={special.closed} disabled={!canManage} onChange={(v) => setSpecial((s) => ({ ...s, closed: v }))} label="Closed all day" />
        </div>
      </div>
      {!special.closed ? (
        <div className="mb-3">
          <p className="mb-2 text-sm text-muted">Open times for this day only (instead of the normal times):</p>
          {specialIntervals.map((iv, ii) => (
            <div key={ii} className="mb-2 flex flex-wrap items-center gap-2">
              <label className="text-sm">Open <Input type="time" className="w-36" value={iv.opensAt} disabled={!canManage} onChange={(e) => setSpecialIntervals((xs) => xs.map((x, j) => (j === ii ? { ...x, opensAt: e.target.value } : x)))} /></label>
              <label className="text-sm">Close <Input type="time" className="w-36" value={iv.closesAt} disabled={!canManage} onChange={(e) => setSpecialIntervals((xs) => xs.map((x, j) => (j === ii ? { ...x, closesAt: e.target.value } : x)))} /></label>
              {canManage && specialIntervals.length > 1 ? (
                <Button size="sm" variant="ghost" onClick={() => setSpecialIntervals((xs) => xs.filter((_, j) => j !== ii))}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
          {canManage ? (
            <Button size="sm" variant="outline" disabled={specialIntervals.length >= 4} onClick={() => setSpecialIntervals((xs) => [...xs, { opensAt: "09:00", closesAt: "22:00" }])}>
              Add time
            </Button>
          ) : null}
        </div>
      ) : null}
      {hours.data?.specialDates?.length ? (
        <ul className="mb-3 space-y-2 text-sm text-muted">
          {hours.data.specialDates.map((sd) => (
            <li key={sd.date} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
              <span>
                {sd.date}: {sd.isClosed ? "Closed" : sd.intervals.map((iv) => `${String(iv.opensAt).slice(0, 5)}–${String(iv.closesAt).slice(0, 5)}`).join(", ")} {sd.reason ?? ""}
              </span>
              {canManage ? (
                <span className="flex flex-wrap gap-1">
                  <Button
                    size="sm" variant="outline"
                    onClick={() => {
                      setSpecial({ date: sd.date, closed: sd.isClosed, reason: sd.reason ?? "" });
                      setSpecialIntervals(
                        sd.intervals.length
                          ? sd.intervals.map((iv) => ({
                              opensAt: String(iv.opensAt).slice(0, 5),
                              closesAt: String(iv.closesAt).slice(0, 5),
                            }))
                          : [{ opensAt: "09:00", closesAt: "22:00" }],
                      );
                    }}
                  >
                    Change
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmRemoveSpecial(sd.date)}>
                    Remove this special day
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canManage ? (
        <Button
          variant="outline"
          disabled={!special.date}
          onClick={() => {
            const dateProblem =
              specialDateError(special.date) ??
              (special.reason.trim().length > 160
                ? "The reason is too long — at most 160 letters."
                : null);
            if (dateProblem) {
              setLocalErr(dateProblem);
              return;
            }
            // M3: saving with the switch off must send real intervals —
            // isClosed:false + no intervals is the backend's CLEAR call.
            if (!special.closed) {
              const problem =
                specialIntervals.length === 0
                  ? "Please add at least one open time for this day, or turn on “Closed all day”."
                  : dayHoursError("This special day", specialIntervals);
              if (problem) {
                setLocalErr(problem);
                return;
              }
            }
            setLocalErr(null);
            void run(
              async () => {
                await storeApi.addSpecialDate(branchId, {
                  date: special.date,
                  isClosed: special.closed,
                  intervals: special.closed
                    ? []
                    : specialIntervals.map((iv) => ({
                        opensAt: `${iv.opensAt}:00`,
                        closesAt: `${iv.closesAt}:00`,
                      })),
                  reason: special.reason || null,
                });
                await hours.refetch();
              },
              "Special day saved.",
            );
          }}
        >
          Save special day
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirmRemoveSpecial !== null}
        title="Remove this special day?"
        body={`On ${confirmRemoveSpecial ?? ""} your normal opening hours will apply again.`}
        confirmLabel="Remove special day"
        destructive
        onClose={() => setConfirmRemoveSpecial(null)}
        onConfirm={() => {
          const date = confirmRemoveSpecial;
          setConfirmRemoveSpecial(null);
          if (date)
            void run(async () => {
              // Explicit clear: isClosed:false + no intervals (backend rule).
              await storeApi.addSpecialDate(branchId, {
                date,
                isClosed: false,
                intervals: [],
                reason: null,
              });
              await hours.refetch();
            }, "Special day removed. Normal hours apply on that day.");
        }}
      />
    </section>
  );
}

function ChannelsTab({ b, store, canManage, run }: { b: BranchDto; store?: StoreDto; canManage: boolean; run: Run }) {
  const [ch, setCh] = useState({
    dineIn: b.dineInEnabled,
    takeaway: b.takeawayEnabled,
    whatsApp: b.whatsAppOrderingEnabled,
    delivery: b.deliveryEnabled,
  });
  useEffect(() => {
    setCh({ dineIn: b.dineInEnabled, takeaway: b.takeawayEnabled, whatsApp: b.whatsAppOrderingEnabled, delivery: b.deliveryEnabled });
  }, [b]);
  const plan = usePlanEntitlements();
  // M8: a channel the plan lacks cannot be turned ON (the whole save is
  // refused); turning OFF is always allowed, so never disable an on switch.
  const channelRow = (
    key: "takeaway" | "delivery" | "dineIn" | "whatsApp",
    featureKey: string,
    label: string,
  ) => {
    const notInPlan = plan.known && !plan.has(featureKey);
    return (
      <div key={key}>
        <Switch
          checked={ch[key]}
          disabled={!canManage || (notInPlan && !ch[key])}
          onChange={(v) => setCh((c) => ({ ...c, [key]: v }))}
          label={label}
        />
        {notInPlan ? (
          <p className="-mt-1 mb-2 text-sm text-muted">
            Not in your plan — it cannot be turned on.{" "}
            <Link className="font-semibold text-brand" to="/app/subscription">
              See plans
            </Link>
          </p>
        ) : null}
      </div>
    );
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <p className="mb-3 text-sm text-muted">
        Choose how customers can order from this branch. If a way of ordering is not in your plan, it cannot be
        turned on — you can see what your plan includes, and change plan, under{" "}
        <Link className="font-semibold text-brand" to="/app/subscription">
          Plan &amp; bills
        </Link>
        .
      </p>
      {channelRow("takeaway", "ordering.takeaway", "Takeaway — customers order and collect")}
      {channelRow("delivery", "ordering.delivery", "Delivery — you deliver to the customer")}
      {channelRow("dineIn", "ordering.dine_in", "Dine-in — customers order at the table")}
      {channelRow("whatsApp", "ordering.whatsapp", "WhatsApp ordering — customers send their placed order on WhatsApp")}
      {/* Dine-in counts too (table orders get the handoff), and a
          whitespace-only stored value is "not set" — fall through to
          the next number instead of treating it as an override (M3). */}
      {(ch.delivery || ch.takeaway || ch.dineIn) &&
      !hasUsableWhatsAppNumber(
        [b.resolvedWhatsAppNumber, b.whatsAppNumber, store?.whatsAppNumber].find(
          (n) => n?.trim(),
        ),
      ) ? (
        <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Customers will not get a WhatsApp message for their orders. Add a WhatsApp
          number for this branch (under Basics) or for the shop — orders still reach
          your portal without it. This does not stop you saving.
        </p>
      ) : null}
      {canManage ? (
        <Button
          className="mt-3"
          onClick={() =>
            void run(
              () =>
                storeApi.updateChannels(b.id, {
                  dineInEnabled: ch.dineIn,
                  takeawayEnabled: ch.takeaway,
                  whatsAppOrderingEnabled: ch.whatsApp,
                  deliveryEnabled: ch.delivery,
                }),
              "Ways to order saved.",
            )
          }
        >
          Save
        </Button>
      ) : null}
    </section>
  );
}

function DeliveryTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const [fee, setFee] = useState(String(b.deliveryFeeAmount ?? 0));
  const [area, setArea] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>({
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    radiusKm: b.deliveryRadiusKm ?? null,
  });
  const [areaType, setAreaType] = useState<"radius" | "polygon">(
    b.deliveryAreaType === "polygon" ? "polygon" : "radius",
  );
  const [polygon, setPolygon] = useState<LatLngPair[] | null>(b.deliveryPolygon ?? null);
  const [mapKey, setMapKey] = useState(0);
  const [methods, setMethods] = useState({
    cashAtCounter: b.cashAtCounterEnabled,
    cashOnDelivery: b.cashOnDeliveryEnabled,
    manualTransfer: b.manualTransferEnabled,
  });
  const [lifetime, setLifetime] = useState(String(b.tableSessionLifetimeHours ?? 12));
  useEffect(() => {
    setFee(String(b.deliveryFeeAmount ?? 0));
    setMethods({ cashAtCounter: b.cashAtCounterEnabled, cashOnDelivery: b.cashOnDeliveryEnabled, manualTransfer: b.manualTransferEnabled });
    setLifetime(String(b.tableSessionLifetimeHours ?? 12));
    setArea({ latitude: b.latitude ?? null, longitude: b.longitude ?? null, radiusKm: b.deliveryRadiusKm ?? null });
    setAreaType(b.deliveryAreaType === "polygon" ? "polygon" : "radius");
    setPolygon(b.deliveryPolygon ?? null);
  }, [b]);
  const polygonReady = isValidPolygon(polygon);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const pinMoved =
    area.latitude !== (b.latitude ?? null) || area.longitude !== (b.longitude ?? null);
  const hasPin = area.latitude != null && area.longitude != null;
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      {localErr ? <div className="mb-3"><ErrorState message={localErr} /></div> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Delivery fee (Rs)" htmlFor="fee" helper="Charged on every delivery order.">
          <Input id="fee" type="number" inputMode="decimal" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} disabled={!canManage} />
        </Field>
        {areaType === "radius" ? (
          <Field label="How far you deliver (km)" htmlFor="radius" optional helper="Needed before the branch can open with delivery on. Orders farther than this are refused.">
            <Input
              id="radius"
              type="number"
              inputMode="decimal"
              min={0.1}
              step="0.5"
              value={area.radiusKm == null ? "" : String(area.radiusKm)}
              onChange={(e) => setArea((a) => ({ ...a, radiusKm: e.target.value === "" ? null : Number(e.target.value) }))}
              disabled={!canManage}
            />
          </Field>
        ) : null}
      </div>

      <h3 className="mb-2 mt-4 text-base font-semibold">Your delivery area</h3>
      <p className="mb-3 text-sm text-muted">
        {areaType === "polygon"
          ? "Delivery orders are accepted only when the customer's place is inside your drawn area."
          : area.radiusKm != null && area.radiusKm > 0
            ? `Delivery orders are accepted only within ${area.radiusKm} km of your branch pin.`
            : "No delivery area is set yet — set a distance or draw your area. The branch cannot open with delivery on until one is set."}
      </p>
      {areaType === "polygon" || (area.radiusKm != null && area.radiusKm > 0) ? (
        <p className="mb-3 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink" role="note">
          Because a delivery area is set, customers ordering delivery must add a
          location pin at checkout so the shop can check they are inside your
          delivery area. Their written address is always required too.
        </p>
      ) : null}
      <div className="mb-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery area kind">
        <button
          type="button"
          role="radio"
          aria-checked={areaType === "radius"}
          disabled={!canManage}
          onClick={() => setAreaType("radius")}
          className={`min-h-touch rounded-xl border-2 p-3 text-start disabled:opacity-60 ${areaType === "radius" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <CircleDot className="h-5 w-5 text-brand" aria-hidden /> Deliver within a distance
          </span>
          <span className="mt-0.5 block text-sm text-muted">A circle around your shop — for example, 5 km in every direction.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={areaType === "polygon"}
          disabled={!canManage}
          onClick={() => setAreaType("polygon")}
          className={`min-h-touch rounded-xl border-2 p-3 text-start disabled:opacity-60 ${areaType === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw my delivery area
          </span>
          <span className="mt-0.5 block text-sm text-muted">Draw the exact shape of the area you deliver to on the map.</span>
        </button>
      </div>

      {areaType === "radius" ? (
        <Suspense fallback={<p className="text-muted">Loading map…</p>}>
          <MapPicker key={`radius-${mapKey}`} value={area} onChange={setArea} areaMode="radius" />
        </Suspense>
      ) : (
        <>
          <p className="mb-2 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink">
            Only order addresses inside your drawn area will be accepted.
          </p>
          <Suspense fallback={<p className="text-muted">Loading map…</p>}>
            <MapPicker
              key={`polygon-${mapKey}`}
              value={area}
              onChange={setArea}
              areaMode="polygon"
              polygon={polygon}
              onPolygonChange={setPolygon}
            />
          </Suspense>
          {canManage ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={!polygon || polygon.length === 0}
                onClick={() => {
                  setPolygon(null);
                  setMapKey((k) => k + 1);
                }}
              >
                <RotateCcw className="h-4 w-4" aria-hidden /> Start again
              </Button>
              {!polygonReady ? (
                <span className="text-sm text-muted">Draw your area on the map first — tap the shape tool, tap points around your area, then tap the first point again to finish.</span>
              ) : (
                <span className="text-sm text-muted">Your area has {polygon?.length ?? 0} corners. You can drag its corners to fix it.</span>
              )}
            </div>
          ) : null}
        </>
      )}

      {areaType === "radius" && area.radiusKm != null && area.radiusKm > 0 && !hasPin ? (
        <p className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You set a delivery distance but there is no pin for this branch yet — delivery orders cannot
          be checked against the distance. Put the pin on your branch on the map above (or under
          “Address &amp; place”), then save.
        </p>
      ) : null}
      {canManage ? (
        <Button
          className="mt-3"
          disabled={areaType === "polygon" && !polygonReady}
          onClick={() => {
            const feeProblem = amountError("delivery fee", fee);
            if (feeProblem) {
              setLocalErr(feeProblem);
              return;
            }
            if (areaType === "radius") {
              const radiusProblem = radiusError(area.radiusKm);
              if (radiusProblem) {
                setLocalErr(radiusProblem);
                return;
              }
            }
            if (areaType === "radius" && area.radiusKm != null && !hasPin) {
              setLocalErr("Please put the pin on your branch on the map first — a delivery distance needs the branch place to measure from.");
              return;
            }
            setLocalErr(null);
            void run(async () => {
              // M6: pin/circle-centre moves on this tab must actually save.
              if (pinMoved) {
                await storeApi.updateLocation(b.id, area.latitude, area.longitude);
              }
              await storeApi.updateDeliverySettings(b.id, {
                deliveryFeeAmount: Number(fee),
                deliveryRadiusKm: areaType === "radius" ? area.radiusKm : b.deliveryRadiusKm ?? null,
                deliveryAreaType: areaType,
                deliveryPolygon: areaType === "polygon" ? serializePolygon(polygon) : null,
              });
            }, "Delivery settings saved.");
          }}
        >
          Save delivery settings
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">How customers can pay</h3>
      <Switch checked={methods.cashAtCounter} disabled={!canManage} onChange={(v) => setMethods((m) => ({ ...m, cashAtCounter: v }))} label="Cash at the counter" />
      <Switch checked={methods.cashOnDelivery} disabled={!canManage} onChange={(v) => setMethods((m) => ({ ...m, cashOnDelivery: v }))} label="Cash when the order arrives" />
      <Switch checked={methods.manualTransfer} disabled={!canManage} onChange={(v) => setMethods((m) => ({ ...m, manualTransfer: v }))} label="Bank transfer" />
      {!methods.cashAtCounter && !methods.cashOnDelivery && !methods.manualTransfer ? (
        <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          All payment ways are off — customers will have no way to pay. Turn at least one on.
        </p>
      ) : null}
      {canManage ? (
        <Button
          variant="outline"
          className="mt-3"
          onClick={() =>
            void run(
              () =>
                storeApi.updatePaymentMethods(b.id, {
                  cashAtCounterEnabled: methods.cashAtCounter,
                  cashOnDeliveryEnabled: methods.cashOnDelivery,
                  manualTransferEnabled: methods.manualTransfer,
                }),
              "Payment ways saved.",
            )
          }
        >
          Save payment ways
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">Tables</h3>
      <Field label="How long a table stays open (hours)" htmlFor="lifetime" helper="After this time, an open table closes by itself.">
        <Input id="lifetime" type="number" inputMode="numeric" min={1} max={720} value={lifetime} onChange={(e) => setLifetime(e.target.value)} disabled={!canManage} className="max-w-[200px]" />
      </Field>
      {canManage ? (
        <Button
          variant="outline"
          onClick={() => {
            const hours = Number(lifetime);
            if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
              setLocalErr("How long a table stays open must be a whole number of hours from 1 to 720.");
              return;
            }
            setLocalErr(null);
            void run(() => storeApi.updateSessionSettings(b.id, hours), "Table setting saved.");
          }}
        >
          Save table setting
        </Button>
      ) : null}
    </section>
  );
}

/**
 * M10: one table-setup UI only — the shared TableSetup (bulk create,
 * rename/reorder areas, edit seats/notes, QR rotate/revoke with confirms,
 * hasActiveQr badges, failed-QR warning). The old branch-tab duplicate is
 * deleted; this wrapper only feeds it the branch's sections/tables.
 */
function BranchTablesTab({
  branchId,
  storeName,
  readOnly,
}: {
  branchId: string;
  storeName: string;
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const sections = useQuery({
    queryKey: ["store", "sections", branchId],
    queryFn: () => tablesApi.listSections(branchId),
  });
  const tables = useQuery({
    queryKey: ["store", "tables", branchId],
    queryFn: () => tablesApi.listTables(branchId),
  });
  if (sections.isLoading || tables.isLoading) return <SkeletonPage />;
  if (sections.isError || tables.isError)
    return (
      <ErrorState
        message={problemMessage(sections.error ?? tables.error)}
        onRetry={() => {
          void sections.refetch();
          void tables.refetch();
        }}
      />
    );
  return (
    <TableSetup
      branchId={branchId}
      storeName={storeName}
      sections={sections.data ?? []}
      tables={tables.data ?? []}
      readOnly={readOnly}
      onChanged={async () => {
        await queryClient.invalidateQueries({ queryKey: ["store", "sections", branchId] });
        await queryClient.invalidateQueries({ queryKey: ["store", "tables", branchId] });
      }}
    />
  );
}

type QrState = "active" | "none" | "unknown";

/** Read QR metadata defensively: a 404 or an explicit inactive/revoked
 *  marker means no live code; a returned record with no such marker is
 *  live; anything else stays "unknown" and the UI keeps its old buttons. */
function qrState(query: {
  data?: Record<string, unknown> | null;
  error: unknown;
  isError: boolean;
  isSuccess: boolean;
}): QrState {
  if (query.isError)
    return query.error instanceof ApiProblem && query.error.isNotFound ? "none" : "unknown";
  if (!query.isSuccess) return "unknown";
  const d = query.data;
  if (!d || Object.keys(d).length === 0) return "none";
  const qr = (d.qr ?? d) as Record<string, unknown>;
  if (qr.isActive === false || qr.active === false || qr.hasActiveQr === false) return "none";
  if (qr.revokedAtUtc) return "none";
  if (typeof qr.status === "string" && /revok|inactive|stopped/i.test(qr.status)) return "none";
  return "active";
}

function QrTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const queryClient = useQueryClient();
  const [confirmDownload, setConfirmDownload] = useState<"store" | "branch" | null>(null);
  const [confirmRotate, setConfirmRotate] = useState<"store" | "branch" | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const storeQr = useQuery({
    queryKey: ["store", "qr"],
    queryFn: storeApi.getStoreQr,
    retry: false,
  });
  const branchQr = useQuery({
    queryKey: ["store", "branch-qr", b.id],
    queryFn: () => storeApi.getBranchQr(b.id),
    retry: false,
  });
  const storeState = qrState(storeQr);
  const branchState = qrState(branchQr);
  const refreshQr = async () => {
    await queryClient.invalidateQueries({ queryKey: ["store", "qr"] });
    await queryClient.invalidateQueries({ queryKey: ["store", "branch-qr", b.id] });
  };
  const issue = async (kind: "store" | "branch") => {
    const r = kind === "store" ? await storeApi.issueStoreQr() : await storeApi.issueBranchQr(b.id);
    const token = String(r.rawToken ?? r.token ?? "");
    const url = String(r.payloadUrl ?? r.url ?? (token ? `${window.location.origin}/qr/${token}` : ""));
    setLink(url || "QR made. Download the picture to print it.");
    await refreshQr();
  };
  const revoke = async (kind: "store" | "branch") => {
    if (kind === "store") await storeApi.revokeStoreQr();
    else await storeApi.revokeBranchQr(b.id);
    await refreshQr();
  };
  const stateLine = (state: QrState) =>
    state === "active" ? (
      <p className="mb-3 text-sm font-medium text-success">A QR code is live now.</p>
    ) : state === "none" ? (
      <p className="mb-3 text-sm font-medium text-warning">No QR code yet — make one below.</p>
    ) : null;
  const issueLabel = (kind: "store" | "branch", state: QrState) =>
    state === "none"
      ? kind === "store"
        ? "Make shop QR"
        : "Make branch QR"
      : kind === "store"
        ? "Make new shop QR"
        : "Make new branch QR";
  const issueDone = (kind: "store" | "branch", state: QrState) =>
    state === "none"
      ? kind === "store"
        ? "Shop QR made."
        : "Branch QR made."
      : kind === "store"
        ? "New shop QR made. The old one has stopped."
        : "New branch QR made. The old one has stopped.";
  const startIssue = (kind: "store" | "branch", state: QrState) => {
    if (state === "active") setConfirmRotate(kind);
    else void run(() => issue(kind), issueDone(kind, state));
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h3 className="mb-2 text-base font-semibold">Shop QR code</h3>
      <p className="mb-3 text-sm text-muted">Print this and put it where customers can scan it. It opens your online menu.</p>
      {stateLine(storeState)}
      {link ? <div className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-sm" role="status">Link: <bdi className="break-all font-semibold">{link}</bdi></div> : null}
      {canManage ? (
        <div className="mb-6 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => startIssue("store", storeState)}>
            <QrCode className="h-5 w-5" aria-hidden /> {issueLabel("store", storeState)}
          </Button>
          <Button variant="outline" onClick={() => setConfirmDownload("store")}>
            <Download className="h-5 w-5" aria-hidden /> Download new QR picture (old prints stop working)
          </Button>
          {storeState !== "none" ? (
            <Button variant="ghost" onClick={() => void run(() => revoke("store"), "Shop QR stopped.")}>
              Stop shop QR
            </Button>
          ) : null}
        </div>
      ) : null}
      <h3 className="mb-2 text-base font-semibold">This branch&apos;s QR code</h3>
      <p className="mb-3 text-sm text-muted">Opens this branch&apos;s menu directly.</p>
      {stateLine(branchState)}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => startIssue("branch", branchState)}>
            <QrCode className="h-5 w-5" aria-hidden /> {issueLabel("branch", branchState)}
          </Button>
          <Button variant="outline" onClick={() => setConfirmDownload("branch")}>
            <Download className="h-5 w-5" aria-hidden /> Download new QR picture (old prints stop working)
          </Button>
          {branchState !== "none" ? (
            <Button variant="ghost" onClick={() => void run(() => revoke("branch"), "Branch QR stopped.")}>
              Stop branch QR
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmRotate !== null}
        title={confirmRotate === "store" ? "Make a new shop QR?" : "Make a new branch QR?"}
        body="The QR code you already printed will stop working right away. Print the new code and replace the old one."
        confirmLabel="Make new QR"
        onClose={() => setConfirmRotate(null)}
        onConfirm={() => {
          const kind = confirmRotate;
          setConfirmRotate(null);
          if (kind) void run(() => issue(kind), issueDone(kind, "active"));
        }}
      />
      <ConfirmDialog
        open={confirmDownload !== null}
        title="Download a new QR picture?"
        body="Downloading makes a NEW QR code. QR pictures you already printed will stop working, so you will need to print and replace them."
        confirmLabel="Yes, download new QR"
        onClose={() => setConfirmDownload(null)}
        onConfirm={() => {
          const kind = confirmDownload;
          setConfirmDownload(null);
          if (kind)
            void downloadQrPng(kind, b.id)
              .then(refreshQr)
              .catch((e: unknown) => setLink(problemMessage(e)));
        }}
      />
    </section>
  );
}
