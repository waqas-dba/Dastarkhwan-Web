import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowDown, ArrowUp, CheckCircle2, Copy, Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi, type MenuDetail, type MenuItemDto } from "./api";

export default function MenuBuilderPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canManage = can("catalog.manage");
  const menus = useQuery({ queryKey: ["catalog", "menus"], queryFn: catalogApi.listMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const menuId = selectedId ?? defaultMenu.data?.id ?? null;
  const detail = useQuery({
    queryKey: ["catalog", "menu", menuId],
    queryFn: () => catalogApi.getMenu(menuId as string),
    enabled: !!menuId,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const [archiveConfirm, setArchiveConfirm] = useState(false);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["catalog", "menu", menuId] });
    await queryClient.invalidateQueries({ queryKey: ["catalog", "menus"] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;

  return (
    <div>
      <PageHeader
        title="Your menu"
        subtitle="Arrange what customers see. Nothing reaches customers until you tap “Put this menu live”."
        action={
          detail.data ? (
            <div className="flex items-center gap-2">
              {detail.data.menu.isPublished ? (
                <Badge tone="success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Live — version {detail.data.menu.publishedVersion}
                </Badge>
              ) : (
                <Badge tone="warning">Not live yet</Badge>
              )}
              {detail.data.menu.hasUnpublishedChanges ? <Badge tone="warning">New changes not live</Badge> : null}
              {canManage ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void run(async () => {
                        const copy = await catalogApi.copyMenu(menuId as string);
                        setSelectedId(copy.menu.id);
                      }, "Menu copied. You are now looking at the copy — change it and put it live when ready.")
                    }
                  >
                    <Copy className="h-5 w-5" aria-hidden /> Copy menu
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setArchiveConfirm(true)}
                  >
                    <Archive className="h-5 w-5" aria-hidden /> Archive menu
                  </Button>
                  <Button onClick={() => setPublishConfirm(true)}>
                    <Send className="h-5 w-5" aria-hidden /> Put this menu live
                  </Button>
                </>
              ) : null}
            </div>
          ) : undefined
        }
      />
      <div className="mb-4 max-w-xs">
        <label htmlFor="menuPick" className="mb-1 block text-sm font-medium">Which menu?</label>
        <Select
          id="menuPick"
          value={menuId ?? ""}
          onChange={(e) => setSelectedId(e.target.value)}
        >
          {(menus.data?.items ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} {m.isDefault ? "(main menu)" : ""}
            </option>
          ))}
        </Select>
      </div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {detail.isLoading ? <SkeletonPage /> : null}
      {detail.isError ? <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} /> : null}
      {detail.data && menuId ? (
        <Builder detail={detail.data} menuId={menuId} canManage={canManage} run={run} refresh={refresh} />
      ) : null}
      <ConfirmDialog
        open={archiveConfirm}
        title="Archive this menu?"
        body="An archived menu is hidden and customers cannot order from it. You can keep working on your other menus."
        confirmLabel="Yes, archive it"
        destructive
        onClose={() => setArchiveConfirm(false)}
        onConfirm={() => {
          setArchiveConfirm(false);
          if (menuId)
            void run(async () => {
              await catalogApi.archiveMenu(menuId);
              setSelectedId(null);
            }, "Menu archived.");
        }}
      />
      <ConfirmDialog
        open={publishConfirm}
        title="Put this menu live?"
        body="Customers will see this menu right away, with these prices."
        confirmLabel="Yes, put it live"
        onClose={() => setPublishConfirm(false)}
        onConfirm={() => {
          setPublishConfirm(false);
          if (menuId) void run(() => catalogApi.publishMenu(menuId), "Your menu is live for customers.");
        }}
      />
    </div>
  );
}

function Builder({
  detail,
  menuId,
  canManage,
  run,
  refresh,
}: {
  detail: MenuDetail;
  menuId: string;
  canManage: boolean;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const [sectionName, setSectionName] = useState("");
  const [pickerSection, setPickerSection] = useState<string>("");
  const [productSearch, setProductSearch] = useState("");
  const products = useQuery({
    queryKey: ["catalog", "products", productSearch, 1],
    queryFn: () => catalogApi.listProducts(productSearch, 1),
  });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState("");

  const sectionsSorted = useMemo(
    () => [...detail.sections].sort((a, b) => a.displayOrder - b.displayOrder),
    [detail.sections],
  );
  const itemsOf = (sectionId: string | null) =>
    detail.items
      .filter((i) => (i.sectionId ?? null) === sectionId)
      .sort((a, b) => a.displayOrder - b.displayOrder);

  const moveItem = async (item: MenuItemDto, dir: -1 | 1) => {
    const siblings = itemsOf(item.sectionId ?? null);
    const idx = siblings.findIndex((i) => i.id === item.id);
    const other = siblings[idx + dir];
    if (!other) return;
    await run(async () => {
      await catalogApi.updateItem(menuId, item.id, itemBody(item, { displayOrder: other.displayOrder }));
      await catalogApi.updateItem(menuId, other.id, itemBody(other, { displayOrder: item.displayOrder }));
    }, "Order changed.");
  };

  const renderItem = (item: MenuItemDto) => (
    <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
      <input
        type="checkbox"
        aria-label={`Select ${item.productName} for bulk changes`}
        checked={selectedItems.includes(item.id)}
        onChange={(e) =>
          setSelectedItems((s) => (e.target.checked ? [...s, item.id] : s.filter((x) => x !== item.id)))
        }
        className="h-5 w-5"
      />
      <span className="min-w-[140px] flex-1">
        <span className="font-medium">{item.productName}</span>{" "}
        <span className="text-sm text-muted">{item.resolvedPrice != null ? pkr(item.resolvedPrice) : "No price"}</span>{" "}
        {!item.isAvailable ? <Badge tone="warning">Sold out / off</Badge> : null}
        {!item.productIsActive ? <Badge tone="danger">Item stopped</Badge> : null}
      </span>
      {canManage ? (
        <>
          <Button size="sm" variant="ghost" aria-label={`Move ${item.productName} up`} onClick={() => void moveItem(item, -1)}>
            <ArrowUp className="h-4 w-4" aria-hidden />
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Move ${item.productName} down`} onClick={() => void moveItem(item, 1)}>
            <ArrowDown className="h-4 w-4" aria-hidden />
          </Button>
          <Input
            aria-label={`Price for ${item.productName}`}
            type="number"
            inputMode="decimal"
            defaultValue={item.price ?? ""}
            placeholder="Price"
            className="max-w-[120px]"
            onBlur={(e) => {
              const v = e.target.value === "" ? null : Number(e.target.value);
              if (v !== item.price) void run(() => catalogApi.updateItem(menuId, item.id, itemBody(item, { price: v })), "Price saved.");
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => void run(() => catalogApi.updateItem(menuId, item.id, itemBody(item, { isAvailable: !item.isAvailable })), item.isAvailable ? "Item marked off for now." : "Item is available again.")}
          >
            {item.isAvailable ? "Mark off" : "Mark available"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void run(() => catalogApi.removeItem(menuId, item.id), "Removed from this menu.")}>
            Remove
          </Button>
        </>
      ) : null}
    </li>
  );

  return (
    <div>
      {sectionsSorted.map((section) => (
        <section key={section.id} className="mb-6" aria-label={section.name}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{section.name}</h2>
            {section.nameUrdu ? <span lang="ur" className="urdu-prose text-muted">{section.nameUrdu}</span> : null}
            {!section.isActive ? <Badge tone="neutral">Hidden</Badge> : null}
            {canManage ? (
              <Button size="sm" variant="ghost" onClick={() => void run(() => catalogApi.toggleSection(menuId, section.id, !section.isActive), "Group updated.")}>
                {section.isActive ? "Hide group" : "Show group"}
              </Button>
            ) : null}
          </div>
          <ul className="space-y-2">{itemsOf(section.id).map(renderItem)}</ul>
          {itemsOf(section.id).length === 0 ? <p className="text-sm text-muted">Nothing in this group yet.</p> : null}
        </section>
      ))}
      <section className="mb-6" aria-label="Items without a group">
        <h2 className="mb-2 text-lg font-semibold">Other items</h2>
        <ul className="space-y-2">{itemsOf(null).map(renderItem)}</ul>
        {itemsOf(null).length === 0 ? <p className="text-sm text-muted">None.</p> : null}
      </section>

      {canManage ? (
        <>
          <div className="mb-6 rounded-xl border border-line bg-surface p-4">
            <h3 className="mb-2 font-semibold">Add a group (for example: Burgers, Drinks)</h3>
            <div className="flex gap-2">
              <Input aria-label="Group name" value={sectionName} onChange={(e) => setSectionName(e.target.value)} placeholder="Group name" className="max-w-[260px]" />
              <Button
                disabled={!sectionName.trim()}
                onClick={() =>
                  void run(async () => {
                    await catalogApi.createSection(menuId, { name: sectionName.trim(), nameUrdu: null, displayOrder: sectionsSorted.length });
                    setSectionName("");
                  }, "Group added.")
                }
              >
                <Plus className="h-5 w-5" aria-hidden /> Add group
              </Button>
            </div>
          </div>

          <div className="mb-6 rounded-xl border border-line bg-surface p-4">
            <h3 className="mb-2 font-semibold">Put an item on this menu</h3>
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Group" value={pickerSection} onChange={(e) => setPickerSection(e.target.value)} className="max-w-[200px]">
                <option value="">No group</option>
                {sectionsSorted.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
              <Input aria-label="Search items" placeholder="Search your items…" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} className="max-w-[260px]" />
            </div>
            <ul className="mt-3 space-y-2">
              {(products.data?.items ?? [])
                .filter((p) => !detail.items.some((i) => i.productId === p.id && (i.sectionId ?? "") === pickerSection))
                .slice(0, 10)
                .map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                    <span>{p.name} <span className="text-sm text-muted">{p.basePrice != null ? pkr(p.basePrice) : ""}</span></span>
                    <Button
                      size="sm"
                      onClick={() =>
                        void run(
                          () =>
                            catalogApi.addItem(menuId, {
                              productId: p.id,
                              sectionId: pickerSection || null,
                              price: null,
                              description: null,
                              descriptionUrdu: null,
                              displayOrder: 0,
                              isAvailable: true,
                              dineIn: true,
                              takeaway: true,
                              whatsAppOrdering: true,
                              delivery: true,
                            }),
                          "Item added to the menu.",
                        )
                      }
                    >
                      <Plus className="h-4 w-4" aria-hidden /> Add
                    </Button>
                  </li>
                ))}
            </ul>
            {products.data && products.data.items.length === 0 ? (
              <EmptyState title="No items found" body="Add the item first under Menu items, then put it on the menu here." />
            ) : null}
          </div>

          <div className="mb-6 rounded-xl border border-line bg-surface p-4">
            <h3 className="mb-2 font-semibold">Change many items at once</h3>
            <p className="mb-3 text-sm text-muted">Tick items above, then choose. Selected: {selectedItems.length}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={selectedItems.length === 0} onClick={() => void run(() => catalogApi.bulkAvailability({ menuId, menuItemIds: selectedItems, target: 0, isAvailable: false, branchId: null }), "Selected items marked off.")}>
                Mark off
              </Button>
              <Button variant="outline" disabled={selectedItems.length === 0} onClick={() => void run(() => catalogApi.bulkAvailability({ menuId, menuItemIds: selectedItems, target: 0, isAvailable: true, branchId: null }), "Selected items are available.")}>
                Mark available
              </Button>
              <Input aria-label="Add or remove rupees" type="number" inputMode="decimal" placeholder="+/- Rs" value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)} className="max-w-[140px]" />
              <Button
                variant="outline"
                disabled={selectedItems.length === 0 || bulkPrice === ""}
                onClick={() => void run(() => catalogApi.bulkPrices({ menuId, menuItemIds: selectedItems, target: 0, mode: 0, value: Number(bulkPrice), branchId: null }), "Prices changed.")}
              >
                Change prices by this amount
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-4">
            <h3 className="mb-2 font-semibold">Which branches show this menu?</h3>
            <p className="mb-3 text-sm text-muted">Leave all unticked to show it at every branch.</p>
            <div className="space-y-1">
              {(branches.data?.items ?? []).map((b) => (
                <label key={b.id} className="flex min-h-touch items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={detail.branchIds.includes(b.id)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...detail.branchIds, b.id]
                        : detail.branchIds.filter((x) => x !== b.id);
                      void run(() => catalogApi.setMenuBranches(menuId, next), "Branches saved.");
                    }}
                  />
                  {b.name}
                </label>
              ))}
            </div>
            <span className="sr-only">{String(refresh.length)}</span>
          </div>
        </>
      ) : null}
    </div>
  );
}

function itemBody(item: MenuItemDto, patch: Partial<MenuItemDto>): Record<string, unknown> {
  const merged = { ...item, ...patch };
  return {
    sectionId: merged.sectionId ?? null,
    price: merged.price ?? null,
    description: merged.description ?? null,
    descriptionUrdu: null,
    displayOrder: merged.displayOrder,
    isAvailable: merged.isAvailable,
    dineIn: merged.dineIn,
    takeaway: merged.takeaway,
    whatsAppOrdering: merged.whatsAppOrdering,
    delivery: merged.delivery,
  };
}
