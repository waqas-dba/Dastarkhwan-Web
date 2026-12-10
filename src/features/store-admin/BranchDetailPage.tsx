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

      {tab === "Basics" ? <BasicsTab b={b} canManage={canManage} run={run} /> : null}
      {tab === "Address & place" ? <AddressTab b={b} canManage={canManage} run={run} /> : null}
      {tab === "Opening hours" ? <HoursTab branchId={id} canManage={canManage} run={run} /> : null}
      {tab === "Ways to order" ? <ChannelsTab b={b} canManage={canManage} run={run} /> : null}
      {tab === "Delivery & payment" ? <DeliveryTab b={b} canManage={canManage} run={run} /> : null}
      {tab === "Tables" ? <TablesTab branchId={id} canManage={canManage} run={run} /> : null}
      {tab === "QR codes" ? <QrTab b={b} canManage={canManage} run={run} /> : null}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function BasicsTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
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
        <Field label="WhatsApp (this branch)" htmlFor="bwa" optional>
          <Input id="bwa" type="tel" inputMode="tel" value={form.whatsAppNumber} onChange={set("whatsAppNumber")} disabled={!canManage} />
        </Field>
        <Field label="Email (this branch)" htmlFor="bemail" optional>
          <Input id="bemail" type="email" inputMode="email" value={form.email} onChange={set("email")} disabled={!canManage} />
        </Field>
        <Field label="Time zone" htmlFor="btz">
          <Select id="btz" value={form.timezone} onChange={set("timezone")} disabled={!canManage}>
            <option value="Asia/Karachi">Pakistan (Asia/Karachi)</option>
          </Select>
        </Field>
      </div>
      <p className="mb-3 text-sm text-muted">Customers currently reach this branch at: {b.resolvedPhone ?? "—"}</p>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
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
              )
            }
          >
            Save
          </Button>
          {!b.isMain ? (
            <Button variant="outline" onClick={() => void run(() => storeApi.setMain(b.id), "This is now your main branch.")}>
              Make main branch
            </Button>
          ) : null}
          {enumName(b.status, BRANCH_STATUS) !== "Active" && enumName(b.status, BRANCH_STATUS) !== "Closed" ? (
            <Button variant="outline" onClick={() => void run(() => storeApi.branchLifecycle(b.id, "activate"), "Branch is open.")}>
              Open branch
            </Button>
          ) : null}
          {enumName(b.status, BRANCH_STATUS) === "Active" ? (
            <Button variant="outline" onClick={() => void run(() => storeApi.branchLifecycle(b.id, "suspend"), "Branch paused.")}>
              Pause branch
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function AddressTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const a = b.address ?? {};
  const [form, setForm] = useState({
    country: a.country ?? "Pakistan",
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
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Country" htmlFor="country"><Input id="country" value={form.country} onChange={set("country")} disabled={!canManage} /></Field>
        <Field label="Province / Region" htmlFor="province"><Input id="province" value={form.province} onChange={set("province")} disabled={!canManage} placeholder="e.g. Punjab, AJK" /></Field>
        <Field label="District" htmlFor="district"><Input id="district" value={form.district} onChange={set("district")} disabled={!canManage} /></Field>
        <Field label="City" htmlFor="city"><Input id="city" value={form.city} onChange={set("city")} disabled={!canManage} /></Field>
        <Field label="Street" htmlFor="street"><Input id="street" value={form.street} onChange={set("street")} disabled={!canManage} /></Field>
        <Field label="Area / Locality" htmlFor="locality" optional><Input id="locality" value={form.locality} onChange={set("locality")} disabled={!canManage} /></Field>
        <Field label="Building" htmlFor="building" optional><Input id="building" value={form.building} onChange={set("building")} disabled={!canManage} /></Field>
        <Field label="Landmark" htmlFor="landmark" optional helper="Something people know nearby — helps riders find you."><Input id="landmark" value={form.landmark} onChange={set("landmark")} disabled={!canManage} /></Field>
        <Field label="Postal code" htmlFor="postal" optional><Input id="postal" inputMode="numeric" value={form.postalCode} onChange={set("postalCode")} disabled={!canManage} /></Field>
      </div>
      {canManage ? (
        <Button
          onClick={() =>
            void run(
              () =>
                storeApi.updateAddress(b.id, {
                  country: form.country || null,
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
            )
          }
        >
          Save address
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">Where is the branch on the map?</h3>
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
      <p className="mb-4 text-sm text-muted">Set the times you are open each day. A day with no times is closed. Overnight is fine — for example open 18:00, close 02:00.</p>
      <div className="space-y-3">
        {days.map((d, di) => (
          <div key={d.day} className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">{DAY_NAMES[d.day]}</span>
              {canManage ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: [...x.intervals, { opensAt: "09:00", closesAt: "22:00" }] } : x)))}>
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
          onClick={() =>
            void run(
              () => storeApi.updateHours(branchId, days.filter((d) => d.intervals.length > 0)),
              "Opening hours saved.",
            )
          }
        >
          Save opening hours
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">Special day (holiday or different hours)</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Date" htmlFor="spDate"><Input id="spDate" type="date" value={special.date} onChange={(e) => setSpecial((s) => ({ ...s, date: e.target.value }))} disabled={!canManage} /></Field>
        <Field label="Reason" htmlFor="spReason" optional><Input id="spReason" value={special.reason} onChange={(e) => setSpecial((s) => ({ ...s, reason: e.target.value }))} disabled={!canManage} placeholder="e.g. Eid" /></Field>
        <div className="flex items-end pb-4">
          <Switch checked={special.closed} onChange={(v) => setSpecial((s) => ({ ...s, closed: v }))} label="Closed all day" />
        </div>
      </div>
      {hours.data?.specialDates?.length ? (
        <ul className="mb-3 text-sm text-muted">
          {hours.data.specialDates.map((sd) => (
            <li key={sd.date}>
              {sd.date}: {sd.isClosed ? "Closed" : sd.intervals.map((iv) => `${String(iv.opensAt).slice(0, 5)}–${String(iv.closesAt).slice(0, 5)}`).join(", ")} {sd.reason ?? ""}
            </li>
          ))}
        </ul>
      ) : null}
      {canManage ? (
        <Button
          variant="outline"
          disabled={!special.date}
          onClick={() =>
            void run(
              () =>
                storeApi.addSpecialDate(branchId, {
                  date: special.date,
                  isClosed: special.closed,
                  intervals: [],
                  reason: special.reason || null,
                }),
              "Special day saved.",
            )
          }
        >
          Save special day
        </Button>
      ) : null}
    </section>
  );
}

function ChannelsTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const [ch, setCh] = useState({
    dineIn: b.dineInEnabled,
    takeaway: b.takeawayEnabled,
    whatsApp: b.whatsAppOrderingEnabled,
    delivery: b.deliveryEnabled,
  });
  useEffect(() => {
    setCh({ dineIn: b.dineInEnabled, takeaway: b.takeawayEnabled, whatsApp: b.whatsAppOrderingEnabled, delivery: b.deliveryEnabled });
  }, [b]);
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
      <Switch checked={ch.takeaway} onChange={(v) => setCh((c) => ({ ...c, takeaway: v }))} label="Takeaway — customers order and collect" />
      <Switch checked={ch.delivery} onChange={(v) => setCh((c) => ({ ...c, delivery: v }))} label="Delivery — you deliver to the customer" />
      <Switch checked={ch.dineIn} onChange={(v) => setCh((c) => ({ ...c, dineIn: v }))} label="Dine-in — customers order at the table" />
      <Switch checked={ch.whatsApp} onChange={(v) => setCh((c) => ({ ...c, whatsApp: v }))} label="WhatsApp — customers can reach you on WhatsApp" />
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
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Delivery fee (Rs)" htmlFor="fee" helper="Charged on every delivery order.">
          <Input id="fee" type="number" inputMode="decimal" min={0} step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} disabled={!canManage} />
        </Field>
        {areaType === "radius" ? (
          <Field label="How far you deliver (km)" htmlFor="radius" optional helper="Leave empty for no distance limit.">
            <Input
              id="radius"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.5"
              value={area.radiusKm == null ? "" : String(area.radiusKm)}
              onChange={(e) => setArea((a) => ({ ...a, radiusKm: e.target.value === "" ? null : Number(e.target.value) }))}
              disabled={!canManage}
            />
          </Field>
        ) : null}
      </div>

      <h3 className="mb-2 mt-4 text-base font-semibold">Your delivery area</h3>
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

      {canManage ? (
        <Button
          className="mt-3"
          disabled={areaType === "polygon" && !polygonReady}
          onClick={() =>
            void run(
              () =>
                storeApi.updateDeliverySettings(b.id, {
                  deliveryFeeAmount: Number(fee || 0),
                  deliveryRadiusKm: area.radiusKm,
                  deliveryAreaType: areaType,
                  deliveryPolygon: areaType === "polygon" ? serializePolygon(polygon) : null,
                }),
              "Delivery settings saved.",
            )
          }
        >
          Save delivery settings
        </Button>
      ) : null}

      <h3 className="mb-2 mt-8 text-base font-semibold">How customers can pay</h3>
      <Switch checked={methods.cashAtCounter} onChange={(v) => setMethods((m) => ({ ...m, cashAtCounter: v }))} label="Cash at the counter" />
      <Switch checked={methods.cashOnDelivery} onChange={(v) => setMethods((m) => ({ ...m, cashOnDelivery: v }))} label="Cash when the order arrives" />
      <Switch checked={methods.manualTransfer} onChange={(v) => setMethods((m) => ({ ...m, manualTransfer: v }))} label="Bank transfer" />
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
        <Button variant="outline" onClick={() => void run(() => storeApi.updateSessionSettings(b.id, Number(lifetime || 12)), "Table setting saved.")}>
          Save table setting
        </Button>
      ) : null}
    </section>
  );
}

function TablesTab({ branchId, canManage, run }: { branchId: string; canManage: boolean; run: Run }) {
  const queryClient = useQueryClient();
  const sections = useQuery({ queryKey: ["store", "sections", branchId], queryFn: () => storeApi.listSections(branchId) });
  const tables = useQuery({ queryKey: ["store", "tables", branchId], queryFn: () => storeApi.listTables(branchId) });
  const [sectionName, setSectionName] = useState("");
  const [tableName, setTableName] = useState("");
  const [tableSection, setTableSection] = useState("");
  const [qrInfo, setQrInfo] = useState<string | null>(null);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["store", "sections", branchId] });
    await queryClient.invalidateQueries({ queryKey: ["store", "tables", branchId] });
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h3 className="mb-2 text-base font-semibold">Areas (for example: Family hall, Rooftop)</h3>
      <ul className="mb-3 space-y-2">
        {(sections.data ?? []).map((s) => (
          <li key={s.id} className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
            <span>{s.name} {s.isActive ? "" : <Badge tone="neutral">Off</Badge>}</span>
            {canManage ? (
              <Button size="sm" variant="outline" onClick={() => void run(async () => { await storeApi.toggleSection(branchId, s.id, !s.isActive); await refresh(); }, "Area updated.")}>
                {s.isActive ? "Turn off" : "Turn on"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="mb-6 flex gap-2">
          <Input aria-label="New area name" placeholder="New area name" value={sectionName} onChange={(e) => setSectionName(e.target.value)} />
          <Button
            disabled={!sectionName.trim()}
            onClick={() => void run(async () => { await storeApi.createSection(branchId, { name: sectionName.trim(), displayOrder: 0 }); setSectionName(""); await refresh(); }, "Area added.")}
          >
            Add area
          </Button>
        </div>
      ) : null}

      <h3 className="mb-2 text-base font-semibold">Tables</h3>
      <ul className="mb-3 space-y-2">
        {(tables.data ?? []).map((t) => (
          <li key={t.id} className="rounded-lg border border-line px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {t.name} {t.sectionName ? <span className="text-muted">· {t.sectionName}</span> : ""} {t.isActive ? "" : <Badge tone="neutral">Off</Badge>}
                {t.failedQrAttempts ? <span className="ms-2 text-sm text-warning">{t.failedQrAttempts} failed QR tries</span> : null}
              </span>
              {canManage ? (
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void run(async () => { await storeApi.toggleTable(branchId, t.id, !t.isActive); await refresh(); }, "Table updated.")}>
                    {t.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void (async () => {
                        const r = await storeApi.issueTableQr(branchId, t.id);
                        const token = String(r.rawToken ?? r.token ?? "");
                        const url = String(r.payloadUrl ?? r.url ?? (token ? `${window.location.origin}/t/${token}` : ""));
                        setQrInfo(url || "QR code made. Keep it safe — it shows only once.");
                        await refresh();
                      })().catch((e: unknown) => setQrInfo(problemMessage(e)))
                    }
                  >
                    <QrCode className="h-4 w-4" aria-hidden /> New QR
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void run(async () => { await storeApi.revokeTableQr(branchId, t.id); await refresh(); }, "Table QR stopped.")}>
                    Stop QR
                  </Button>
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {qrInfo ? (
        <div className="mb-4 rounded-lg bg-brand-soft px-3 py-2 text-sm" role="status">
          Table link: <bdi className="break-all font-semibold">{qrInfo}</bdi> — print it or save it now; a table&apos;s QR link is shown only once. Making a new QR stops the old one.
        </div>
      ) : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label="New table name" placeholder="Table name, e.g. Table 1" value={tableName} onChange={(e) => setTableName(e.target.value)} className="max-w-[240px]" />
          <Select aria-label="Area" value={tableSection} onChange={(e) => setTableSection(e.target.value)} className="max-w-[200px]">
            <option value="">No area</option>
            {(sections.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          <Button
            disabled={!tableName.trim()}
            onClick={() => void run(async () => { await storeApi.createTable(branchId, { name: tableName.trim(), sectionId: tableSection || null, capacity: null }); setTableName(""); await refresh(); }, "Table added.")}
          >
            Add table
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function QrTab({ b, canManage, run }: { b: BranchDto; canManage: boolean; run: Run }) {
  const [confirmDownload, setConfirmDownload] = useState<"store" | "branch" | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const issue = async (kind: "store" | "branch") => {
    const r = kind === "store" ? await storeApi.issueStoreQr() : await storeApi.issueBranchQr(b.id);
    const token = String(r.rawToken ?? r.token ?? "");
    const url = String(r.payloadUrl ?? r.url ?? (token ? `${window.location.origin}/qr/${token}` : ""));
    setLink(url || "QR made. Download the picture to print it.");
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h3 className="mb-2 text-base font-semibold">Shop QR code</h3>
      <p className="mb-3 text-sm text-muted">Print this and put it where customers can scan it. It opens your online menu.</p>
      {link ? <div className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-sm" role="status">Link: <bdi className="break-all font-semibold">{link}</bdi></div> : null}
      {canManage ? (
        <div className="mb-6 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void run(() => issue("store"), "New shop QR made. The old one has stopped.")}>
            <QrCode className="h-5 w-5" aria-hidden /> Make new shop QR
          </Button>
          <Button variant="outline" onClick={() => setConfirmDownload("store")}>
            <Download className="h-5 w-5" aria-hidden /> Download new QR picture (old prints stop working)
          </Button>
          <Button variant="ghost" onClick={() => void run(() => storeApi.revokeStoreQr(), "Shop QR stopped.")}>
            Stop shop QR
          </Button>
        </div>
      ) : null}
      <h3 className="mb-2 text-base font-semibold">This branch&apos;s QR code</h3>
      <p className="mb-3 text-sm text-muted">Opens this branch&apos;s menu directly.</p>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void run(() => issue("branch"), "New branch QR made. The old one has stopped.")}>
            <QrCode className="h-5 w-5" aria-hidden /> Make new branch QR
          </Button>
          <Button variant="outline" onClick={() => setConfirmDownload("branch")}>
            <Download className="h-5 w-5" aria-hidden /> Download new QR picture (old prints stop working)
          </Button>
          <Button variant="ghost" onClick={() => void run(() => storeApi.revokeBranchQr(b.id), "Branch QR stopped.")}>
            Stop branch QR
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmDownload !== null}
        title="Download a new QR picture?"
        body="Downloading makes a NEW QR code. QR pictures you already printed will stop working, so you will need to print and replace them."
        confirmLabel="Yes, download new QR"
        onClose={() => setConfirmDownload(null)}
        onConfirm={() => {
          const kind = confirmDownload;
          setConfirmDownload(null);
          if (kind) void downloadQrPng(kind, b.id).catch((e: unknown) => setLink(problemMessage(e)));
        }}
      />
    </section>
  );
}
