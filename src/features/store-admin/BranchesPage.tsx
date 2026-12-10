import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "./api";
import { branchCodeError, slugifyBranchCode } from "./validate";

const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

export default function BranchesPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("store.manage");
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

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
      {data.isOverLimit ? (
        <div className="mb-4 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
          Your plan now allows fewer branches than you have. Your branches keep working — nothing was deleted — but
          you cannot add more until you upgrade.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : !data.isUnlimited && data.branchLimit != null && data.branchCount >= data.branchLimit ? (
        <div className="mb-4 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You have used all {data.branchLimit} branch{data.branchLimit === 1 ? "" : "es"} in your plan. To add
          another branch, move to a bigger plan.{" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </div>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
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
          {data.items.map((b) => {
            const status = enumName(b.status, BRANCH_STATUS);
            return (
              <li key={b.id} className="rounded-xl border border-line bg-surface p-4">
                <Link to={`/app/store/branches/${b.id}`} className="block">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-semibold text-ink">{b.name}</span>
                    {b.isMain ? <Badge tone="brand">Main branch</Badge> : null}
                    <Badge tone={status === "Active" ? "success" : status === "Closed" ? "danger" : "warning"}>{status}</Badge>
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                    <MapPin className="h-4 w-4" aria-hidden />
                    {[b.address?.city, b.address?.district].filter(Boolean).join(", ") || "No address yet"} · Code: <bdi>{b.code}</bdi>
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {b.resolvedPhone ?? b.phone ?? "No phone yet"}
                    {b.deliveryEnabled ? ` · Delivery fee Rs ${b.deliveryFeeAmount}` : ""}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} title="Add a branch">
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
        <Button
          className="w-full"
          disabled={!name.trim() || name.trim().length > 160 || !!codeProblem}
          onClick={() =>
            void (async () => {
              setErr(null);
              try {
                await storeApi.createBranch({ name: name.trim(), code: effectiveCode || null, phone: null, whatsAppNumber: null, email: null, address: null, latitude: null, longitude: null, timezone: "Asia/Karachi" });
                setOpen(false);
                setName("");
                setCode("");
                setCodeTouched(false);
                setMsg("Branch added. Open it to add the address, hours and more.");
                await queryClient.invalidateQueries({ queryKey: qk.branches });
              } catch (e) {
                setErr(problemMessage(e));
              }
            })()
          }
        >
          Add branch
        </Button>
      </Dialog>
    </div>
  );
}
