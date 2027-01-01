import { useId, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { ConfirmDialog, InlineField } from "@/components/shared";
import { money } from "@/lib/format";
import { catalogApi, type VariantDto } from "./api";
import { parseMoney, sortByDisplayOrder } from "./menuLogic";
import { useZeroPriceConfirm } from "./catalogUi";
import { isLargePriceJump } from "./branchMenu";

/**
 * Branch size prices (Q-09): one size may cost a different price at one
 * branch; empty / "Use menu price" returns it to the menu size
 * price. Shared by Branch prices, the Menu Builder "Different price at
 * a branch" section and the product editor, so the same edit reads the
 * same everywhere. The caller owns saving/publishing through `act`
 * (its own busy guard + republish scope); this component only reads
 * the current branch size prices and shapes the writes.
 */
export function BranchSizePriceRows({
  productName,
  sizes,
  branches,
  currency,
  canManage,
  ready = true,
  act,
}: {
  productName: string;
  sizes: VariantDto[];
  branches: { id: string; name: string }[];
  currency?: string;
  canManage: boolean;
  ready?: boolean;
  act: (fn: () => Promise<unknown>, ok: string, undo?: { write: () => Promise<void>; ok: string }) => Promise<unknown>;
}) {
  const activeSizes = sortByDisplayOrder(sizes.filter((s) => s.isActive));
  const overrides = useQueries({
    queries: branches.map((branch) => ({
      queryKey: ["catalog", "branch-variant-overrides", branch.id],
      queryFn: () => catalogApi.listBranchVariantOverrides(branch.id),
    })),
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const idPrefix = useId().replace(/:/g, "");
  const [err, setErr] = useState<string | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const [jump, setJump] = useState<{ branchId: string; branchName: string; sizeId: string; sizeName: string; shared: number; value: number; prev: number | null } | null>(null);

  if (activeSizes.length === 0 || branches.length === 0) return null;
  const loaded = overrides.every((q) => !q.isLoading && !q.isError);
  const failed = overrides.some((q) => q.isError);

  return (
    <div className="space-y-3">
      {err ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {err}
        </p>
      ) : null}
      {failed ? (
        <p className="text-sm font-medium text-warning" role="alert">
          Branch size prices could not be loaded. Nothing here can be changed until they load.
        </p>
      ) : null}
      {branches.map((branch, branchIdx) => {
        const rows = overrides[branchIdx]?.data ?? [];
        return (
          <div key={branch.id}>
            {branches.length > 1 ? (
              <p className="mb-1 text-sm font-semibold">{branch.name}</p>
            ) : null}
            <ul className="space-y-2">
              {activeSizes.map((size) => {
                const override = rows.find((o) => o.variantId === size.id);
                const key = `${branch.id}:${size.id}`;
                const draft = drafts[key] ?? (override ? String(override.price) : "");
                const save = () => {
                  const parsed = parseMoney(draft, {
                    allowEmpty: true,
                    label: `${size.name} price at ${branch.name}`,
                  });
                  if ("error" in parsed) {
                    setErr(parsed.error);
                    return;
                  }
                  setErr(null);
                  const prevPrice = override ? override.price : null;
                  const undo = {
                    write: async () => {
                      if (prevPrice == null) await catalogApi.clearBranchVariantPrice(branch.id, size.id);
                      else await catalogApi.setBranchVariantPrice(branch.id, size.id, prevPrice);
                    },
                    ok: `${productName} ${size.name} at ${branch.name} is back how it was.`,
                  };
                  const doSave = () =>
                    void act(async () => {
                      if (parsed.value == null) {
                        if (override)
                          await catalogApi.clearBranchVariantPrice(branch.id, size.id);
                      } else {
                        await catalogApi.setBranchVariantPrice(branch.id, size.id, parsed.value);
                      }
                      setDrafts((d) => {
                        const next = { ...d };
                        delete next[key];
                        return next;
                      });
                    }, parsed.value == null
                      ? `${productName} ${size.name} at ${branch.name} is back to the menu size price (${money(size.price, currency)}).`
                      : `${productName} ${size.name} at ${branch.name} is now ${money(parsed.value, currency)}.`, undo);
                  if (parsed.value === 0) {
                    confirmZero(
                      `${productName} ${size.name} will be free at ${branch.name}. Is that right?`,
                      doSave,
                    );
                    return;
                  }
                  if (parsed.value != null && isLargePriceJump(size.price, parsed.value)) {
                    setJump({ branchId: branch.id, branchName: branch.name, sizeId: size.id, sizeName: size.name, shared: size.price, value: parsed.value, prev: prevPrice });
                    return;
                  }
                  doSave();
                };
                return (
                  <li
                    key={size.id}
                    className="flex flex-wrap items-end gap-2 rounded-control border border-line bg-surface px-3 py-2"
                  >
                    <span className="min-w-0 flex-1 basis-36">
                      <span className="font-semibold">{size.name}</span>{" "}
                      {override ? <Badge tone="info">Different at this branch</Badge> : null}
                      <span className="block text-sm text-muted">
                        {override
                          ? `One size price: ${money(size.price, currency)} · at ${branch.name}: ${money(override.price, currency)}`
                          : `One size price everywhere: ${money(size.price, currency)}`}
                      </span>
                    </span>
                    {canManage ? (
                      <>
                        <InlineField
                          label={`${size.name} price at ${branch.name}`}
                          htmlFor={`${idPrefix}-size-price-${branch.id}-${size.id}`}
                          optional
                        >
                          <Input
                            id={`${idPrefix}-size-price-${branch.id}-${size.id}`}
                            type="text"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            value={draft}
                            placeholder={`One price (${money(size.price, currency)})`}
                            disabled={!ready || !loaded}
                            onChange={(e) =>
                              setDrafts((d) => ({ ...d, [key]: e.target.value }))
                            }
                            className="max-w-44"
                          />
                        </InlineField>
                        <Button size="compact" disabled={!ready || !loaded} onClick={save}>
                          Save {size.name} here
                        </Button>
                        {override ? (
                          <Button
                            size="compact"
                            variant="ghost"
                            disabled={!ready || !loaded}
                            aria-label={`Use the one size price for ${productName} ${size.name} at ${branch.name}`}
                            onClick={() =>
                              void act(
                                () => catalogApi.clearBranchVariantPrice(branch.id, size.id),
                                `${productName} ${size.name} at ${branch.name} is back to the menu size price (${money(size.price, currency)}).`,
                                {
                                  write: async () => {
                                    if (override) await catalogApi.setBranchVariantPrice(branch.id, size.id, override.price);
                                  },
                                  ok: `${productName} ${size.name} at ${branch.name} is back how it was.`,
                                },
                              )
                            }
                          >
                            Use menu price
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <span className="font-semibold">
                        {money(override?.price ?? size.price, currency)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <ConfirmDialog
        open={jump != null}
        title="That is a big price change"
        body={
          jump
            ? `${productName} ${jump.sizeName} is ${money(jump.shared, currency)} at other branches. At ${jump.branchName} it will be ${money(jump.value, currency)}, and customers there will see it now. Is that right?`
            : ""
        }
        confirmLabel="Yes, use this price"
        onClose={() => setJump(null)}
        onConfirm={() => {
          const j = jump;
          setJump(null);
          if (!j) return;
          void act(
            () => catalogApi.setBranchVariantPrice(j.branchId, j.sizeId, j.value),
            `${productName} ${j.sizeName} at ${j.branchName} is now ${money(j.value, currency)}.`,
            {
              write: async () => {
                if (j.prev == null) await catalogApi.clearBranchVariantPrice(j.branchId, j.sizeId);
                else await catalogApi.setBranchVariantPrice(j.branchId, j.sizeId, j.prev);
              },
              ok: `${productName} ${j.sizeName} at ${j.branchName} is back how it was.`,
            },
          );
        }}
      />
      {zeroDialog}
    </div>
  );
}
