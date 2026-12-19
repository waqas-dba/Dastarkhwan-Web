import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { catalogApi, publishOutcomeNote, type PublishOutcome } from "./api";
import { isArchivedMenu, nextDisplayOrder, shouldAutoPublish, sortByDisplayOrder } from "./menuLogic";
import { invalidateCatalogAndStorefront, useBusyGuard } from "./catalogUi";

/**
 * "Put on my menu" (FE-09): completes the products-first flow. Pick a menu
 * and a group, add the food there with existing endpoints. Publication
 * honesty (FE-01): a live menu is republished straight away; a draft menu
 * stays not live until "Put live now" in the builder.
 */
export function PutOnMenu({
  productId,
  productName,
  canManage,
}: {
  productId: string;
  productName: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const { busy, guard } = useBusyGuard();
  const [menuId, setMenuId] = useState<string>("");
  const [groupId, setGroupId] = useState<string>("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);

  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const containing = useQuery({
    queryKey: ["catalog", "product-menus", productId],
    queryFn: () => catalogApi.listMenusContainingProduct(productId),
  });
  const usableMenus = useMemo(
    () => (menus.data ?? []).filter((m) => !isArchivedMenu(m.status)),
    [menus.data],
  );
  const chosenMenu = usableMenus.find((m) => m.id === menuId) ?? usableMenus.find((m) => m.isDefault) ?? usableMenus[0];
  const detail = useQuery({
    queryKey: ["catalog", "menu", chosenMenu?.id],
    queryFn: () => catalogApi.getMenu(chosenMenu?.id as string),
    enabled: !!chosenMenu,
  });
  const groups = sortByDisplayOrder((detail.data?.sections ?? []).filter((s) => s.isActive));
  const alreadyOn = (containing.data ?? []).filter((m) => !isArchivedMenu(m.status));

  if (!canManage) return null;

  const put = () =>
    guard(async () => {
      if (!chosenMenu) return;
      // Owner rule 2026-12-16: without a group, do not add a food.
      if (!groupId) {
        setGroupError(groups.length === 0
          ? "This menu has no groups yet. Make a group in the Menu Builder first, then put this food in it."
          : "Pick a group for this food, or make a new group in the Menu Builder.");
        document.getElementById("putOnMenuGroup")?.focus();
        return;
      }
      setGroupError(null);
      setErr(null);
      setMsg(null);
      try {
        const menuDetail = detail.data ?? (await catalogApi.getMenu(chosenMenu.id));
        const sectionId = groupId;
        await catalogApi.addItem(chosenMenu.id, {
          productId,
          sectionId,
          price: null,
          description: null,
          displayOrder: nextDisplayOrder(menuDetail.items.filter((i) => (i.sectionId ?? null) === sectionId)),
          isAvailable: true,
          dineIn: true,
          takeaway: true,
          whatsAppOrdering: true,
          delivery: true,
        });
        let note = `${productName} is now on ${chosenMenu.name}.`;
        if (shouldAutoPublish(chosenMenu)) {
          const outcome: PublishOutcome = { published: [], failed: [], notLive: [], warnings: [] };
          try {
            const published = await catalogApi.publishMenu(chosenMenu.id);
            outcome.published.push(chosenMenu.name);
            for (const w of published.warnings ?? []) outcome.warnings.push(w);
            if (published.servingWarning) outcome.warnings.push(published.servingWarning);
          } catch (e) {
            outcome.failed.push({ name: chosenMenu.name, error: e, wasPublished: true });
          }
          note += ` ${publishOutcomeNote(outcome)}`;
          if (outcome.failed.length > 0) setErr(note);
          else setMsg(note);
        } else {
          note +=
            " That menu is not live yet, so customers do not see it — open the menu builder and tap “Put live now” when you are ready.";
          setMsg(note);
        }
        await invalidateCatalogAndStorefront(queryClient);
        await containing.refetch();
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  return (
    <section className="mb-4 rounded-card border border-line bg-surface p-4 sm:p-4" aria-label="Put on my menu">
      <h2 className="mb-1 text-base font-bold">Put on my menu</h2>
      {alreadyOn.length > 0 ? (
        <p className="mb-3 text-sm text-muted">
          Already on: {alreadyOn.map((m) => `${m.name}${m.isPublished ? " (live)" : " (not live yet)"}`).join(", ")}.
          You can also put it in another group or menu below.
        </p>
      ) : (
        <p className="mb-3 text-sm text-muted">
          This food is not on any menu yet, so customers cannot see it. Put it on a menu here.
        </p>
      )}
      {msg ? (
        <div className="mb-3">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {menus.isError ? (
        <ErrorState message="Your menus could not be loaded." onRetry={() => void menus.refetch()} />
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Menu" htmlFor="putOnMenuMenu">
            <Select
              id="putOnMenuMenu"
              value={chosenMenu?.id ?? ""}
              onChange={(e) => {
                setMenuId(e.target.value);
                setGroupId("");
              }}
              className="max-w-[240px]"
            >
              {usableMenus.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.isDefault ? " (main menu)" : ""}
                  {m.isPublished ? " — live" : " — not live yet"}
                </option>
              ))}
            </Select>
          </Field>
          <div className="w-full max-w-[240px]">
            <Field label="Group" htmlFor="putOnMenuGroup" error={groupError ?? undefined}>
              {/* Groups can be a long list: searchable picker (§17). */}
              <SearchableSelect
                id="putOnMenuGroup"
                value={groupId}
                placeholder="Pick a group"
                emptyText="No group with that name."
                listLabel="Groups"
                disabled={detail.isLoading || detail.isError}
                options={groups.map((g) => ({ value: g.id, label: g.name }))}
                onChange={(value) => { setGroupId(value); setGroupError(null); }}
              />
            </Field>
          </div>
          <Button size="lg" disabled={busy || !chosenMenu || detail.isLoading} onClick={() => void put()}>
            <Plus className="h-5 w-5" aria-hidden /> {busy ? "Please wait…" : "Put on my menu"}
          </Button>
        </div>
      )}
      {detail.isError ? (
        <div className="mt-3">
          <ErrorState message="That menu's groups could not be loaded." onRetry={() => void detail.refetch()} />
        </div>
      ) : null}
      {!detail.isLoading && !detail.isError && chosenMenu && groups.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          This menu has no groups yet.{" "}
          <Link to="/app/menu/builder" className="font-semibold text-brand underline">
            Open Menu builder
          </Link>{" "}
          to add a group first.
        </p>
      ) : null}
    </section>
  );
}
