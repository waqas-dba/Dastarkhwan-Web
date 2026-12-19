import { lazy, Suspense, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Map as MapIcon, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { roleLabel } from "@/lib/rolePresentation";
import { storeApi } from "./api";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { branchCodeError, slugifyBranchCode } from "./validate";
import { deliveryApi } from "@/features/delivery/api";
import { copyBranchSettings } from "./copyBranch";
import { canReadDeliverySettings } from "@/features/delivery/model";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

export default function BranchesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { busy, guard } = useBusyGuard();
  const { can, canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const branchCtx = useBranch();
  const branches = useQuery({
    queryKey: qk.branches,
    queryFn: storeApi.listBranches,
    // Branch-only staff get their authorized branches from my-branches;
    // the whole-shop branch list is not theirs to read.
    enabled: branchCtx.hasTenantWideAccess,
  });
  const canReadDelivery = canReadDeliverySettings(can);
  const deliverySettings = useQueries({
    queries: (branches.data?.items ?? []).map((b) => ({
      queryKey: qk.deliverySettings(b.id),
      queryFn: () => deliveryApi.getSettings(b.id),
      enabled: canReadDelivery && canManage,
      retry: false,
    })),
  });
  // UX-010: an Active branch outside its hours must not badge "Open".
  const branchHours = useQueries({
    queries: (branches.data?.items ?? []).map((b) => ({
      queryKey: ["store", "hours", b.id],
      queryFn: () => storeApi.getHours(b.id),
      retry: false,
    })),
  });
  // Q-11: backend verdict per branch (hours + plan legs).
  const statusByBranch = new Map(
    (branches.data?.items ?? []).map((b, i) => [
      b.id,
      branchHours[i]?.isSuccess ? (branchHours[i].data.status ?? null) : null,
    ]),
  );
  const deliveryOn = new Map(
    (branches.data?.items ?? []).map((b, i) => [
      b.id,
      deliverySettings[i]?.isSuccess ? deliverySettings[i].data.enabled : null,
    ]),
  );
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  // MVP-03: copy hours/channels/delivery fee from an existing branch.
  // null = not chosen yet (defaults to the main branch); "" = blank.
  const [copyFromId, setCopyFromId] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  if (branchCtx.isBranchOnly || (!branchCtx.hasTenantWideAccess && branchCtx.branches.length > 0)) {
    return (
      <div>
        <PageHeader embedded={embedded} title="Branches" subtitle="The branches you work at. Open one to see its people and details." scope={embedded ? undefined : "Branches you can see — open one to edit it"} />
        <ul className="space-y-3">
          {branchCtx.branches.map((b) => {
            const words = shopStatusWords({ status: b.status, subject: "branch" });
            return (
              <li key={b.branchId} className="rounded-card border border-line bg-surface p-4">
                <Link to={`/app/store/branches/${b.branchId}/people`} className="block">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-ink">{b.name}</span>
                    {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                    {b.status ? <Badge tone={words.tone}>{words.label}</Badge> : null}
                  </span>
                  {words.key !== "open-now" && words.key !== "open-hours-unknown" ? (
                    <span className="mt-1 block text-sm text-muted">{words.helper}</span>
                  ) : null}
                  {b.roles.length > 0 ? (
                    <span className="mt-1 block text-sm text-muted">
                      Your job here: {b.roles.map(roleLabel).join(", ")}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  if (branches.isLoading) return <SkeletonPage />;
  if (branches.isError || !branches.data)
    return <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />;
  const data = branches.data;
  // M5: at/over the plan limit adding is guaranteed to be refused — say so
  // by disabling, not by letting the owner fill the form first.
  const atLimit = !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit;
  const suggestedCode = slugifyBranchCode(name);
  const effectiveCode = codeTouched ? code.trim().toLowerCase() : suggestedCode;
  const codeProblem = name.trim() ? branchCodeError(effectiveCode) : null;

  return (
    <div>
      <PageHeader
        embedded={embedded}
        scope={embedded ? undefined : "Whole shop — every branch"}
        title="Branches"
        subtitle={
          data.isUnlimited
            ? `${data.branchCount} branches — no limit on your plan`
            : `${data.branchCount} of ${data.branchLimit ?? 0} branches on your plan`
        }
        action={
          canManage ? (
            <Button onClick={() => setOpen(true)} disabled={atLimit}>
              <Plus className="h-5 w-5" aria-hidden /> Add a branch
            </Button>
          ) : undefined
        }
      />
      {canManage && data.isOverLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          Your plan now allows fewer branches than you have. Your branches keep working — nothing was deleted — but
          you cannot add more until you upgrade.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : canManage && !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You have used all {data.branchLimit} branch{data.branchLimit === 1 ? "" : "es"} in your plan. To add
          another branch, move to a bigger plan.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : null}
      {data.items.length === 0 ? (
        <EmptyState
          title="No branches yet"
          body="Add your first branch so customers can order."
          action={
            canManage ? (
              <Button onClick={() => setOpen(true)} disabled={atLimit}>
                <Plus className="h-5 w-5" aria-hidden /> Add a branch
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="space-y-3">
          {[...data.items].sort((a, b2) => Number(enumName(a.status, BRANCH_STATUS) === "Closed") - Number(enumName(b2.status, BRANCH_STATUS) === "Closed")).map((b) => {
            const status = enumName(b.status, BRANCH_STATUS);
            const words = shopStatusWords({
              status: b.status,
              planPaused: statusByBranch.get(b.id)?.planPaused ?? undefined,
              withinHours: statusByBranch.get(b.id)?.withinHours ?? null,
              subject: "branch",
            });
            return (
              <li key={b.id} className="rounded-card border border-line bg-surface p-4">
                <Link to={`/app/store/branches/${b.id}/basics`} className="block">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-ink">{b.name}</span>
                    {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                    <Badge tone={words.tone}>{words.label}</Badge>
                  </div>
                  {words.key !== "open-now" && words.key !== "open-hours-unknown" ? (
                    <p className="mt-1 text-sm text-muted">{words.helper}</p>
                  ) : null}
                  <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                    <MapPin className="h-4 w-4" aria-hidden />
                    {[b.address?.city, b.address?.district].filter(Boolean).join(", ") || "No address yet"} · Code: <bdi>{b.code}</bdi>
                  </p>
                  <p className="mt-1 text-sm text-muted">{b.phone ?? b.whatsAppNumber ?? "No branch number yet — add one before opening"}</p>
                  <p className="mt-1 text-sm text-muted">
                    {[b.takeawayEnabled ? "Takeaway" : null, deliveryOn.get(b.id) ? "Delivery" : null, b.dineInEnabled ? "Dine-in" : null, b.whatsAppOrderingEnabled ? "WhatsApp" : null].filter(Boolean).join(" · ") || (deliveryOn.get(b.id) === null && canReadDelivery && canManage ? "Ways to order could not be checked yet" : "No ways to order yet — open the branch to set them up")}
                    {status === "Draft" ? " · Not finished yet" : ""}
                  </p>
                </Link>
                {/* Settings editing is store.manage-only; orders.view
                    staff may read settings but must not be sent to an
                    editor they cannot use. */}
                {canManage ? (
                  <Link
                    to={`/app/store/branches/${b.id}/delivery`}
                    className="mt-1 inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand"
                  >
                    Delivery areas for this branch
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Add a branch"
        footer={
        <Button
          className="w-full"
          disabled={busy || !name.trim() || name.trim().length > 160 || !!codeProblem}
          onClick={() =>
            void guard(async () => {
              setErr(null);
              try {
                const created = await storeApi.createBranch({ name: name.trim(), code: effectiveCode || null, phone: null, whatsAppNumber: null, email: null, address: null, latitude: pin?.latitude ?? null, longitude: pin?.longitude ?? null, timezone: "Asia/Karachi" });
                // MVP-03: copy settings, then land on the branch
                // workspace where "Before you open" names only what
                // is still missing (address, pin, numbers, area).
                const sourceId =
                  copyFromId ?? data.items.find((b) => b.isMain)?.id ?? data.items[0]?.id ?? "";
                const source = data.items.find((b) => b.id === sourceId);
                let copied = false;
                let copyNote = "";
                if (source) {
                  const result = await copyBranchSettings(source, created.id, {
                    getHours: storeApi.getHours,
                    updateHours: storeApi.updateHours,
                    updateChannels: storeApi.updateChannels,
                    getDeliverySettings: deliveryApi.getSettings,
                    updateDeliverySettings: deliveryApi.updateSettings,
                  });
                  copied = result.copied.length > 0;
                  if (result.failed.length > 0) {
                    copyNote = `?copyFailed=${encodeURIComponent(result.failed.join(", "))}`;
                  }
                }
                setOpen(false);
                setName("");
                setCode("");
                setCodeTouched(false);
                setPin(null);
                setCopyFromId(null);
                await queryClient.invalidateQueries({ queryKey: qk.branches });
                navigate(
                  (copied
                    ? `/app/store/branches/${created.id}/basics`
                    : `/app/store/branches/${created.id}/address`) + copyNote,
                );
              } catch (e) {
                setErr(problemMessage(e));
              }
            })
          }
        >
          {busy ? "Adding…" : "Add branch and continue setup"}
        </Button>
        }
      >
        {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
        <Field label="Branch name" htmlFor="branchName" helper="Example: Main Branch, or the area name.">
          <Input id="branchName" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main Branch" />
        </Field>
        <Field
          label="Branch code"
          htmlFor="branchCode"
          helper="Short code for this branch, like main-branch or dha-2. We fill it from the name — change it if you already have a branch with this code."
          error={codeTouched && codeProblem ? codeProblem : undefined}
        >
          <Input
            id="branchCode"
            value={codeTouched ? code : suggestedCode}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value);
            }}
            placeholder="main-branch"
            autoComplete="off"
          />
        </Field>
        {name.trim().length > 160 ? (
          <p className="mb-3 text-sm font-medium text-warning" role="note">
            The branch name is too long — at most 160 letters.
          </p>
        ) : null}
        {name.trim() && codeProblem && !codeTouched ? (
          <p className="mb-3 text-sm font-medium text-warning" role="note">
            This name is too short to make a branch code by itself — please write a code above, at
            least 3 letters or numbers.
          </p>
        ) : null}
        <div className="mb-3 rounded-card border border-line bg-surface p-3">
          <p className="text-sm text-muted" role="status">
            {pin
              ? `Map pin set: ${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}.`
              : "You can put the branch pin on the map now, or do it in the next step."}
          </p>
          <Button variant="outline" className="mt-2" onClick={() => setMapOpen(true)}>
            <MapIcon className="h-4 w-4" aria-hidden /> Select on Map
          </Button>
        </div>
        {mapOpen ? (
          <Suspense fallback={null}>
            <MapEditorDialog
              open
              mode="branch-location"
              saveLabel="Use this place"
              title={name.trim() ? `Where is ${name.trim()}?` : "Where is the new branch?"}
              initial={{
                point: pin ? { lat: pin.latitude, lng: pin.longitude } : null,
              }}
              onClose={() => setMapOpen(false)}
              onSave={(result) => {
                if (result.kind === "location")
                  setPin({ latitude: result.latitude, longitude: result.longitude });
              }}
            />
          </Suspense>
        ) : null}
        {data.items.length > 0 ? (
          <Field
            label="Copy settings from"
            htmlFor="branchCopyFrom"
            helper="Opening hours, ways to order and the delivery fee copy over. The address, map pin, phone numbers and delivery area are this branch's own — the next screen lists only what is still missing."
          >
            <Select
              id="branchCopyFrom"
              value={copyFromId ?? data.items.find((b) => b.isMain)?.id ?? data.items[0]!.id}
              onChange={(e) => setCopyFromId(e.target.value)}
            >
              {data.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}{b.isMain ? " (main branch)" : ""}
                </option>
              ))}
              <option value="">Start blank — set everything myself</option>
            </Select>
          </Field>
        ) : null}
        <p className="mb-3 text-sm text-muted">Time zone: Pakistan (Asia/Karachi). Next you will add the address{pin ? "" : " and map pin"}, then opening hours and ways to order.</p>
      </Dialog>
    </div>
  );
}
