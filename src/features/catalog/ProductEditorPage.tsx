import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  catalogApi,
  publishAffectedMenus,
  publishOutcomeNote,
  type ModifierDto,
  type ModifierGroupDto,
  type VariantDto,
} from "./api";
import {
  CATALOG_LIMITS,
  lengthProblem,
  modifierGroupProblem,
  nextDisplayOrder,
  parseMoney,
  planMove,
  sortByDisplayOrder,
} from "./menuLogic";

/**
 * One food: name/photo/usual price, sizes, extras.
 *
 * Every change here — including sizes and extras — republishes every live
 * menu showing this food, because customers only see the published
 * snapshot. The result note says plainly which menus went live and which
 * could not, instead of a bare "saved".
 */
export default function ProductEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  const canManage = can("catalog.manage") && !planBlocked;
  const detail = useQuery({
    queryKey: ["catalog", "product-detail", id],
    queryFn: () => catalogApi.getProductDetail(id as string),
    enabled: !isNew,
  });
  const [form, setForm] = useState({ name: "", nameUrdu: "", description: "", descriptionUrdu: "", imageUrl: "", basePrice: "", prepNotes: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // Fill the form once per food. A refetch after a size/extra change must
  // never wipe unsaved edits typed above.
  const formLoadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (detail.data && formLoadedFor.current !== id) {
      formLoadedFor.current = id ?? null;
      const p = detail.data.product;
      setForm({
        name: p.name ?? "",
        nameUrdu: p.nameUrdu ?? "",
        description: p.description ?? "",
        descriptionUrdu: p.descriptionUrdu ?? "",
        imageUrl: p.imageUrl ?? "",
        basePrice: p.basePrice == null ? "" : String(p.basePrice),
        prepNotes: p.prepNotes ?? "",
      });
    }
  }, [detail.data, id]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  /** After any food-level change: refresh, republish live menus, report. */
  const afterChange = async (okText: string) => {
    await queryClient.invalidateQueries({ queryKey: ["catalog"] });
    await detail.refetch();
    const outcome = await publishAffectedMenus();
    const note = `${okText} ${publishOutcomeNote(outcome)}`;
    if (outcome.failed.length > 0) {
      setErr(note);
      setMsg(null);
    } else {
      setMsg(note);
      setErr(null);
    }
  };

  const save = async () => {
    setErr(null);
    setMsg(null);
    const parsedPrice = parseMoney(form.basePrice, { allowEmpty: true, label: "usual price" });
    if ("error" in parsedPrice) {
      setErr(parsedPrice.error);
      return;
    }
    const problems = [
      lengthProblem(form.name, CATALOG_LIMITS.productName, "The food name"),
      lengthProblem(form.description, CATALOG_LIMITS.description, "The description"),
      lengthProblem(form.prepNotes, CATALOG_LIMITS.prepNotes, "The kitchen note"),
      lengthProblem(form.imageUrl, CATALOG_LIMITS.imageUrl, "The picture address"),
    ].filter(Boolean);
    if (problems.length > 0) {
      setErr(problems[0] as string);
      return;
    }
    if (
      parsedPrice.value === 0 &&
      !window.confirm(`${form.name.trim() || "This food"} will be free for customers wherever it has no menu price or sizes. Is that right?`)
    ) {
      return;
    }
    const existing = detail.data?.product;
    const body = {
      name: form.name.trim(),
      nameUrdu: existing?.nameUrdu ?? null,
      description: form.description || null,
      descriptionUrdu: existing?.descriptionUrdu ?? null,
      imageUrl: form.imageUrl || null,
      basePrice: parsedPrice.value,
      currency: "PKR",
      prepNotes: form.prepNotes || null,
      ...(isNew ? {} : { concurrencyStamp: existing?.concurrencyStamp ?? null }),
    };
    try {
      if (isNew) {
        const created = await catalogApi.createProduct(body);
        setMsg("Food saved. It is not on your menu yet — add sizes or extras below, then put it on your menu.");
        navigate(`/app/menu/products/${created.id}`, { replace: true });
      } else {
        await catalogApi.updateProduct(id as string, body);
        await afterChange("Food saved.");
      }
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (!isNew && detail.isLoading) return <SkeletonPage />;
  if (!isNew && detail.isError) return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;

  return (
    <div>
      <Link to="/app/menu/products" className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All foods
      </Link>
      <PageHeader title={isNew ? "Add a food" : "Change food"} subtitle="Photo, name and price are enough. Everything else is under More options." />
      <PlanMenuNote />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Food name" htmlFor="pname">
            <Input id="pname" maxLength={CATALOG_LIMITS.productName} value={form.name} onChange={set("name")} disabled={!canManage} placeholder="e.g. Chicken Burger" />
          </Field>
          <Field label="Usual price (Rs)" htmlFor="pprice" helper="Used on every menu unless that menu has its own price for this food. Sizes have their own prices.">
            <Input id="pprice" type="number" inputMode="decimal" min={0} step="0.01" value={form.basePrice} onChange={set("basePrice")} disabled={!canManage} />
          </Field>
          <div className="mb-4">
            <p className="mb-1 text-sm font-medium text-ink">Photo <span className="font-normal text-muted">(optional)</span></p>
            <ImageUpload
              id="pimage"
              purpose="menu-item"
              value={form.imageUrl || null}
              onChange={(url) => setForm((f) => ({ ...f, imageUrl: url ?? "" }))}
              disabled={!canManage}
            />
          </div>
        </div>
        <button
          type="button"
          aria-expanded={moreOpen}
          className="mb-3 flex min-h-touch items-center gap-1 font-semibold text-brand"
          onClick={() => setMoreOpen((v) => !v)}
        >
          More options <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {moreOpen ? (
          <>
            <Field label="About this food" htmlFor="pdesc" optional>
              <Textarea id="pdesc" maxLength={CATALOG_LIMITS.description} value={form.description} onChange={set("description")} disabled={!canManage} />
            </Field>
            <Field label="Note for the kitchen" htmlFor="pprep" optional helper="Only your staff see this. Customers never see it.">
              <Input id="pprep" maxLength={CATALOG_LIMITS.prepNotes} value={form.prepNotes} onChange={set("prepNotes")} disabled={!canManage} placeholder="e.g. Always well done" />
            </Field>
          </>
        ) : null}
        {canManage ? (
          <Button size="lg" onClick={() => void save()} disabled={!form.name.trim()}>
            Save food
          </Button>
        ) : null}
      </section>

      {!isNew && detail.data ? (
        <>
          <VariantsEditor productId={id as string} variants={detail.data.variants} canManage={canManage} onChanged={afterChange} />
          <ModifierGroupsEditor productId={id as string} groups={detail.data.modifierGroups} canManage={canManage} onChanged={afterChange} />
        </>
      ) : null}
    </div>
  );
}

type OnChanged = (okText: string) => Promise<void>;

function VariantsEditor({ productId, variants, canManage, onChanged }: { productId: string; variants: VariantDto[]; canManage: boolean; onChanged: OnChanged }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const sorted = sortByDisplayOrder(variants);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    try {
      await fn();
      await onChanged(ok);
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  const move = (variant: VariantDto, dir: -1 | 1) => {
    const plan = planMove(sorted, variant.id, dir);
    if (!plan) return;
    const byId = new Map(sorted.map((v) => [v.id, v]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateVariant(productId, u.id, {
            name: target.name,
            nameUrdu: target.nameUrdu ?? null,
            price: target.price,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Size order changed.");
  };

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 text-lg font-semibold">Sizes</h2>
      <p className="mb-4 text-sm text-muted">Sizes have their own full price — for example Small {pkr(300)} and Large {pkr(500)}. Changes go live on your menus straight away.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <ul className="mb-4 space-y-2">
        {sorted.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
            <span>
              {v.name} — <bdi className="font-semibold">{pkr(v.price)}</bdi> {v.isActive ? "" : <span className="text-muted">(off)</span>}
            </span>
            {canManage ? (
              editingId === v.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} value={editName} onChange={(e) => setEditName(e.target.value)} className="max-w-[160px]" autoFocus />
                  <Input aria-label={`New price for ${v.name}`} type="number" inputMode="decimal" min={0} step="0.01" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className="max-w-[140px]" />
                  <Button
                    size="sm"
                    disabled={!editName.trim()}
                    onClick={() => {
                      const parsed = parseMoney(editPrice, { label: "size price" });
                      if ("error" in parsed || parsed.value == null) {
                        setErr("error" in parsed ? parsed.error : "Write the size price.");
                        return;
                      }
                      if (variants.some((x) => x.id !== v.id && x.name.trim().toLowerCase() === editName.trim().toLowerCase())) {
                        setErr(`This food already has a size called “${editName.trim()}”. Use a different name.`);
                        return;
                      }
                      if (parsed.value === 0 && !window.confirm(`${editName.trim()} will be free for customers. Is that right?`)) return;
                      void act(
                        () => catalogApi.updateVariant(productId, v.id, { name: editName.trim(), nameUrdu: v.nameUrdu ?? null, price: parsed.value, displayOrder: v.displayOrder, concurrencyStamp: v.concurrencyStamp ?? null }),
                        `Size “${editName.trim()}” saved.`,
                      ).then(() => setEditingId(null));
                    }}
                  >
                    Save size
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                    Go back
                  </Button>
                </span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" aria-label={`Move size ${v.name} up`} onClick={() => move(v, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Move size ${v.name} down`} onClick={() => move(v, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void act(() => catalogApi.toggleVariant(productId, v.id, !v.isActive), v.isActive ? `Size “${v.name}” turned off.` : `Size “${v.name}” turned on.`)}>
                    {v.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Change size ${v.name}`}
                    onClick={() => {
                      setErr(null);
                      setEditName(v.name);
                      setEditPrice(String(v.price));
                      setEditingId(v.id);
                    }}
                  >
                    Change
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} placeholder="Size name, e.g. Large" value={name} onChange={(e) => setName(e.target.value)} className="max-w-[220px]" />
          <Input aria-label="Size price" type="number" inputMode="decimal" min={0} step="0.01" placeholder="Price (Rs)" value={price} onChange={(e) => setPrice(e.target.value)} className="max-w-[160px]" />
          <Button
            disabled={!name.trim() || price.trim() === ""}
            onClick={() => {
              const parsed = parseMoney(price, { label: "size price" });
              if ("error" in parsed || parsed.value == null) {
                setErr("error" in parsed ? parsed.error : "Write the size price.");
                return;
              }
              if (variants.some((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase())) {
                setErr(`This food already has a size called “${name.trim()}”. Use a different name.`);
                return;
              }
              if (parsed.value === 0 && !window.confirm(`${name.trim()} will be free for customers. Is that right?`)) return;
              void act(
                () => catalogApi.createVariant(productId, { name: name.trim(), nameUrdu: null, price: parsed.value, displayOrder: nextDisplayOrder(variants) }),
                `Size “${name.trim()}” added.`,
              ).then(() => {
                setName("");
                setPrice("");
              });
            }}
          >
            <Plus className="h-5 w-5" aria-hidden /> Add size
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ModifierGroupsEditor({ productId, groups, canManage, onChanged }: { productId: string; groups: ModifierGroupDto[]; canManage: boolean; onChanged: OnChanged }) {
  const [err, setErr] = useState<string | null>(null);
  const [gName, setGName] = useState("");
  const [gRequired, setGRequired] = useState(false);
  // Must-choose starts OFF, so fewest starts at 0: defaulting it to 1 made
  // an "optional" group behave as must-pick-1 (backend enforces min).
  const [gMin, setGMin] = useState("0");
  const [gMax, setGMax] = useState("1");
  const [modInputs, setModInputs] = useState<Record<string, { name: string; price: string }>>({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState({ name: "", required: false, min: "0", max: "1" });
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState({ name: "", price: "" });
  const sortedGroups = sortByDisplayOrder(groups);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    try {
      await fn();
      await onChanged(ok);
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  const parseCount = (text: string, label: string): number | null => {
    if (!/^\d+$/.test(text.trim())) {
      setErr(`${label} must be a whole number, like 1 or 2.`);
      return null;
    }
    return Number(text.trim());
  };

  const moveGroup = (group: ModifierGroupDto, dir: -1 | 1) => {
    const plan = planMove(sortedGroups, group.id, dir);
    if (!plan) return;
    const byId = new Map(sortedGroups.map((g) => [g.id, g]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateModifierGroup(productId, u.id, {
            name: target.name,
            nameUrdu: target.nameUrdu ?? null,
            isRequired: target.isRequired,
            minSelections: target.minSelections,
            maxSelections: target.maxSelections,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Group order changed.");
  };

  const moveModifier = (group: ModifierGroupDto, modifier: ModifierDto, dir: -1 | 1) => {
    const siblings = sortByDisplayOrder(group.modifiers);
    const plan = planMove(siblings, modifier.id, dir);
    if (!plan) return;
    const byId = new Map(siblings.map((m) => [m.id, m]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateModifier(productId, group.id, u.id, {
            name: target.name,
            nameUrdu: target.nameUrdu ?? null,
            priceDelta: target.priceDelta,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Choice order changed.");
  };

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 text-lg font-semibold">Extras and choices</h2>
      <p className="mb-4 text-sm text-muted">For example: “Extra cheese +Rs 50”, or a choice of drink. Extras add their price on top. Changes go live on your menus straight away.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {sortedGroups.map((g) => {
        const problem = modifierGroupProblem(g);
        return (
          <div key={g.id} className="mb-4 rounded-lg border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {g.name}{" "}
                <span className="text-sm font-normal text-muted">
                  {g.isRequired || g.minSelections > 0 ? "· customer must choose" : "· optional"} · pick {g.minSelections}–{g.maxSelections}
                  {!g.isActive ? " · off" : ""}
                </span>
              </span>
              {canManage ? (
                <span className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" aria-label={`Move group ${g.name} up`} onClick={() => moveGroup(g, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Move group ${g.name} down`} onClick={() => moveGroup(g, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setGroupDraft({ name: g.name, required: g.isRequired, min: String(g.minSelections), max: String(g.maxSelections) });
                      setEditingGroupId(editingGroupId === g.id ? null : g.id);
                    }}
                  >
                    Change rules
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void act(() => catalogApi.toggleModifierGroup(productId, g.id, !g.isActive), g.isActive ? `Group “${g.name}” turned off.` : `Group “${g.name}” turned on.`)}>
                    {g.isActive ? "Turn off" : "Turn on"}
                  </Button>
                </span>
              ) : null}
            </div>
            {problem ? (
              <p className="mb-2" role="alert">
                <Badge tone="danger">Needs fixing</Badge> <span className="text-sm font-medium text-danger">{problem}</span>
              </p>
            ) : null}
            {editingGroupId === g.id && canManage ? (
              <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-brand-soft/50 p-3">
                <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} value={groupDraft.name} onChange={(e) => setGroupDraft((d) => ({ ...d, name: e.target.value }))} className="max-w-[200px]" />
                <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={groupDraft.min} onChange={(e) => setGroupDraft((d) => ({ ...d, min: e.target.value }))} className="max-w-[110px]" />
                <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={groupDraft.max} onChange={(e) => setGroupDraft((d) => ({ ...d, max: e.target.value }))} className="max-w-[110px]" />
                <div className="min-w-[200px]">
                  <Switch checked={groupDraft.required} onChange={(v) => setGroupDraft((d) => ({ ...d, required: v, min: v ? (d.min === "0" ? "1" : d.min) : "0" }))} label="Customer must choose" />
                </div>
                <Button
                  size="sm"
                  disabled={!groupDraft.name.trim()}
                  onClick={() => {
                    const min = parseCount(groupDraft.min, "Fewest choices");
                    const max = parseCount(groupDraft.max, "Most choices");
                    if (min == null || max == null) return;
                    if (max < 1 || min > max || (groupDraft.required && min < 1)) {
                      setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                      return;
                    }
                    if (groups.some((x) => x.id !== g.id && x.name.trim().toLowerCase() === groupDraft.name.trim().toLowerCase())) {
                      setErr(`This food already has a group called “${groupDraft.name.trim()}”. Use a different name.`);
                      return;
                    }
                    void act(
                      () =>
                        catalogApi.updateModifierGroup(productId, g.id, {
                          name: groupDraft.name.trim(),
                          nameUrdu: g.nameUrdu ?? null,
                          isRequired: groupDraft.required,
                          minSelections: min,
                          maxSelections: max,
                          displayOrder: g.displayOrder,
                          concurrencyStamp: g.concurrencyStamp ?? null,
                        }),
                      `Group “${groupDraft.name.trim()}” saved.`,
                    ).then(() => setEditingGroupId(null));
                  }}
                >
                  Save group
                </Button>
              </div>
            ) : null}
            <ul className="mb-2 space-y-1">
              {sortByDisplayOrder(g.modifiers).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {m.name} — {m.priceDelta > 0 ? `+${pkr(m.priceDelta)}` : "free"} {m.isActive ? "" : "(off)"}
                  </span>
                  {canManage ? (
                    editingModId === m.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <Input aria-label="Choice name" maxLength={CATALOG_LIMITS.modifierName} value={modDraft.name} onChange={(e) => setModDraft((d) => ({ ...d, name: e.target.value }))} className="max-w-[180px]" autoFocus />
                        <Input aria-label="Extra price" type="number" inputMode="decimal" min={0} step="0.01" value={modDraft.price} onChange={(e) => setModDraft((d) => ({ ...d, price: e.target.value }))} className="max-w-[120px]" />
                        <Button
                          size="sm"
                          disabled={!modDraft.name.trim()}
                          onClick={() => {
                            const parsed = parseMoney(modDraft.price, { allowEmpty: true, label: "extra price" });
                            if ("error" in parsed) {
                              setErr(parsed.error);
                              return;
                            }
                            // Empty price used to save as silently free.
                            if ((parsed.value ?? 0) === 0 && !window.confirm(`${modDraft.name.trim()} will be free for customers. Is that right?`)) return;
                            if (g.modifiers.some((x) => x.id !== m.id && x.name.trim().toLowerCase() === modDraft.name.trim().toLowerCase())) {
                              setErr(`“${g.name}” already has a choice called “${modDraft.name.trim()}”. Use a different name.`);
                              return;
                            }
                            void act(
                              () =>
                                catalogApi.updateModifier(productId, g.id, m.id, {
                                  name: modDraft.name.trim(),
                                  nameUrdu: m.nameUrdu ?? null,
                                  priceDelta: parsed.value ?? 0,
                                  displayOrder: m.displayOrder,
                                  concurrencyStamp: m.concurrencyStamp ?? null,
                                }),
                              `Choice “${modDraft.name.trim()}” saved.`,
                            ).then(() => setEditingModId(null));
                          }}
                        >
                          Save choice
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingModId(null)}>
                          Go back
                        </Button>
                      </span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" aria-label={`Move choice ${m.name} up`} onClick={() => moveModifier(g, m, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button size="sm" variant="ghost" aria-label={`Move choice ${m.name} down`} onClick={() => moveModifier(g, m, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setModDraft({ name: m.name, price: String(m.priceDelta) });
                            setEditingModId(m.id);
                          }}
                        >
                          Change
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void act(() => catalogApi.toggleModifier(productId, g.id, m.id, !m.isActive), m.isActive ? `Choice “${m.name}” turned off.` : `Choice “${m.name}” turned on.`)}>
                          {m.isActive ? "Turn off" : "Turn on"}
                        </Button>
                      </span>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <Input
                  aria-label={`New choice in ${g.name}`}
                  maxLength={CATALOG_LIMITS.modifierName}
                  placeholder="Choice name, e.g. Extra cheese"
                  value={modInputs[g.id]?.name ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: e.target.value, price: s[g.id]?.price ?? "" } }))}
                  className="max-w-[220px]"
                />
                <Input
                  aria-label="Extra price"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder="Extra Rs (0 = free)"
                  value={modInputs[g.id]?.price ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: s[g.id]?.name ?? "", price: e.target.value } }))}
                  className="max-w-[140px]"
                />
                <Button
                  size="sm"
                  disabled={!(modInputs[g.id]?.name ?? "").trim()}
                  onClick={() => {
                    const parsed = parseMoney(modInputs[g.id]?.price ?? "", { allowEmpty: true, label: "extra price" });
                    if ("error" in parsed) {
                      setErr(parsed.error);
                      return;
                    }
                    const choiceName = (modInputs[g.id]?.name ?? "").trim();
                    // Empty price used to save as silently free.
                    if ((parsed.value ?? 0) === 0 && !window.confirm(`${choiceName} will be free for customers. Is that right?`)) return;
                    if (g.modifiers.some((m) => m.name.trim().toLowerCase() === choiceName.toLowerCase())) {
                      setErr(`“${g.name}” already has a choice called “${choiceName}”. Use a different name.`);
                      return;
                    }
                    void act(
                      () =>
                        catalogApi.createModifier(productId, g.id, {
                          name: choiceName,
                          nameUrdu: null,
                          priceDelta: parsed.value ?? 0,
                          displayOrder: nextDisplayOrder(g.modifiers),
                        }),
                      `Choice “${choiceName}” added.`,
                    ).then(() => setModInputs((s) => ({ ...s, [g.id]: { name: "", price: "" } })));
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add choice
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
      {canManage ? (
        <div className="rounded-lg bg-brand-soft/60 p-3">
          <p className="mb-2 font-semibold">Add a new group of choices</p>
          <div className="flex flex-wrap items-end gap-2">
            <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} placeholder="e.g. Drink choice" value={gName} onChange={(e) => setGName(e.target.value)} className="max-w-[220px]" />
            <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={gMin} onChange={(e) => setGMin(e.target.value)} className="max-w-[110px]" />
            <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={gMax} onChange={(e) => setGMax(e.target.value)} className="max-w-[110px]" />
            <div className="min-w-[220px]">
              <Switch
                checked={gRequired}
                onChange={(v) => {
                  setGRequired(v);
                  // Backend: must-choose needs fewest >= 1; optional with
                  // fewest >= 1 still forces a pick, so turning must-choose
                  // off resets fewest to 0 (owner can raise it again).
                  if (v && gMin === "0") setGMin("1");
                  if (!v) setGMin("0");
                }}
                label="Customer must choose"
              />
            </div>
            <Button
              disabled={!gName.trim()}
              onClick={() => {
                if (groups.some((g) => g.name.trim().toLowerCase() === gName.trim().toLowerCase())) {
                  setErr(`This food already has a group called “${gName.trim()}”. Use a different name.`);
                  return;
                }
                const min = parseCount(gMin, "Fewest choices");
                const max = parseCount(gMax, "Most choices");
                if (min == null || max == null) return;
                if (max < 1 || min > max || (gRequired && min < 1)) {
                  setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                  return;
                }
                void act(
                  () =>
                    catalogApi.createModifierGroup(productId, {
                      name: gName.trim(),
                      nameUrdu: null,
                      isRequired: gRequired,
                      minSelections: min,
                      maxSelections: max,
                      displayOrder: nextDisplayOrder(groups),
                    }),
                  `Group “${gName.trim()}” added. Now add its choices — until it has a choice customers can pick, this food's menu cannot go live.`,
                ).then(() => {
                  setGName("");
                  setGRequired(false);
                  setGMin("0");
                  setGMax("1");
                });
              }}
            >
              <Plus className="h-5 w-5" aria-hidden /> Add group
            </Button>
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Trash2 className="h-3 w-3" aria-hidden /> Groups are turned off, never deleted, so old orders stay correct.
          </p>
        </div>
      ) : null}
    </section>
  );
}
