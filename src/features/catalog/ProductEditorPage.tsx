import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { catalogApi, publishDefaultMenuBestEffort, type ModifierGroupDto, type VariantDto } from "./api";

export default function ProductEditorPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const canManage = can("catalog.manage");
  const detail = useQuery({
    queryKey: ["catalog", "product-detail", id],
    queryFn: () => catalogApi.getProductDetail(id as string),
    enabled: !isNew,
  });
  const [form, setForm] = useState({ name: "", nameUrdu: "", description: "", descriptionUrdu: "", imageUrl: "", basePrice: "", prepNotes: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (detail.data) {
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
  }, [detail.data]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setErr(null);
    setMsg(null);
    const existing = detail.data?.product;
    const body = {
      name: form.name.trim(),
      nameUrdu: existing?.nameUrdu ?? null,
      description: form.description || null,
      descriptionUrdu: existing?.descriptionUrdu ?? null,
      imageUrl: form.imageUrl || null,
      basePrice: form.basePrice === "" ? null : Number(form.basePrice),
      currency: "PKR",
      prepNotes: form.prepNotes || null,
    };
    try {
      if (isNew) {
        const created = await catalogApi.createProduct(body);
        setMsg("Food saved. Now add sizes or extras below, or put it on your menu.");
        navigate(`/app/menu/products/${created.id}`, { replace: true });
      } else {
        await catalogApi.updateProduct(id as string, body);
        const live = await publishDefaultMenuBestEffort();
        setMsg(live ? "Food saved. Customers see it now." : "Food saved.");
        await queryClient.invalidateQueries({ queryKey: ["catalog", "product-detail", id] });
      }
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (!isNew && detail.isLoading) return <SkeletonPage />;
  if (!isNew && detail.isError) return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;

  return (
    <div>
      <Link to="/app/menu" className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All foods
      </Link>
      <PageHeader title={isNew ? "Add a food" : "Change food"} subtitle="Photo, name and price are enough. Everything else is under More options." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Food name" htmlFor="pname">
            <Input id="pname" value={form.name} onChange={set("name")} disabled={!canManage} placeholder="e.g. Chicken Burger" />
          </Field>
          <Field label="Price (Rs)" htmlFor="pprice" helper="You can also tap the price on your menu screen to change it.">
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
          <Textarea id="pdesc" value={form.description} onChange={set("description")} disabled={!canManage} />
        </Field>
        <Field label="Note for the kitchen" htmlFor="pprep" optional helper="Only your staff see this. Customers never see it.">
          <Input id="pprep" value={form.prepNotes} onChange={set("prepNotes")} disabled={!canManage} placeholder="e.g. Always well done" />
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
          <VariantsEditor productId={id as string} variants={detail.data.variants} canManage={canManage} onChanged={() => void detail.refetch()} />
          <ModifierGroupsEditor productId={id as string} groups={detail.data.modifierGroups} canManage={canManage} onChanged={() => void detail.refetch()} />
        </>
      ) : null}
    </div>
  );
}

function VariantsEditor({ productId, variants, canManage, onChanged }: { productId: string; variants: VariantDto[]; canManage: boolean; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  // Inline price editing (replaces the old browser prompt()): the row being
  // edited swaps its price for a proper field with Save / Go back.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState("");
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 text-lg font-semibold">Sizes</h2>
      <p className="mb-4 text-sm text-muted">Sizes have their own full price — for example Small {pkr(300)} and Large {pkr(500)}.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <ul className="mb-4 space-y-2">
        {variants.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
            <span>
              {v.name} — <bdi className="font-semibold">{pkr(v.price)}</bdi> {v.isActive ? "" : <span className="text-muted">(off)</span>}
            </span>
            {canManage ? (
              editingId === v.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={`New price for ${v.name}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className="max-w-[140px]"
                    autoFocus
                  />
                  <Button
                    size="sm"
                    disabled={editPrice === "" || Number(editPrice) < 0}
                    onClick={() =>
                      void catalogApi
                        .updateVariant(productId, v.id, { name: v.name, nameUrdu: v.nameUrdu ?? null, price: Number(editPrice), displayOrder: v.displayOrder })
                        .then(() => {
                          setEditingId(null);
                          onChanged();
                        })
                        .catch((e: unknown) => setErr(problemMessage(e)))
                    }
                  >
                    Save price
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                    Go back
                  </Button>
                </span>
              ) : (
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void catalogApi.toggleVariant(productId, v.id, !v.isActive).then(onChanged).catch((e: unknown) => setErr(problemMessage(e)))}>
                    {v.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Change price of ${v.name}`}
                    onClick={() => {
                      setErr(null);
                      setEditPrice(String(v.price));
                      setEditingId(v.id);
                    }}
                  >
                    Change price
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Size name" placeholder="Size name, e.g. Large" value={name} onChange={(e) => setName(e.target.value)} className="max-w-[220px]" />
          <Input aria-label="Size price" type="number" inputMode="decimal" placeholder="Price (Rs)" value={price} onChange={(e) => setPrice(e.target.value)} className="max-w-[160px]" />
          <Button
            disabled={!name.trim() || price === ""}
            onClick={() =>
              void catalogApi
                .createVariant(productId, { name: name.trim(), nameUrdu: null, price: Number(price), displayOrder: variants.length })
                .then(() => {
                  setName("");
                  setPrice("");
                  onChanged();
                })
                .catch((e: unknown) => setErr(problemMessage(e)))
            }
          >
            <Plus className="h-5 w-5" aria-hidden /> Add size
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ModifierGroupsEditor({ productId, groups, canManage, onChanged }: { productId: string; groups: ModifierGroupDto[]; canManage: boolean; onChanged: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [gName, setGName] = useState("");
  const [gRequired, setGRequired] = useState(false);
  const [gMax, setGMax] = useState("1");
  const [modInputs, setModInputs] = useState<Record<string, { name: string; price: string }>>({});

  const fail = (e: unknown) => setErr(problemMessage(e));
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 text-lg font-semibold">Extras and choices</h2>
      <p className="mb-4 text-sm text-muted">For example: “Extra cheese +Rs 50”, or a choice of drink. Extras add their price on top.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {groups.map((g) => (
        <div key={g.id} className="mb-4 rounded-lg border border-line p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              {g.name} <span className="text-sm font-normal text-muted">{g.isRequired ? "· customer must choose" : "· optional"} · up to {g.maxSelections}</span>
            </span>
            {canManage ? (
              <Button size="sm" variant="outline" onClick={() => void catalogApi.toggleModifierGroup(productId, g.id, !g.isActive).then(onChanged).catch(fail)}>
                {g.isActive ? "Turn off" : "Turn on"}
              </Button>
            ) : null}
          </div>
          <ul className="mb-2 space-y-1">
            {g.modifiers.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {m.name} — {m.priceDelta > 0 ? `+${pkr(m.priceDelta)}` : "free"} {m.isActive ? "" : "(off)"}
                </span>
                {canManage ? (
                  <Button size="sm" variant="ghost" onClick={() => void catalogApi.toggleModifier(productId, g.id, m.id, !m.isActive).then(onChanged).catch(fail)}>
                    {m.isActive ? "Turn off" : "Turn on"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Input
                aria-label={`New choice in ${g.name}`}
                placeholder="Choice name, e.g. Extra cheese"
                value={modInputs[g.id]?.name ?? ""}
                onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: e.target.value, price: s[g.id]?.price ?? "" } }))}
                className="max-w-[220px]"
              />
              <Input
                aria-label="Extra price"
                type="number"
                inputMode="decimal"
                placeholder="Extra Rs"
                value={modInputs[g.id]?.price ?? ""}
                onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: s[g.id]?.name ?? "", price: e.target.value } }))}
                className="max-w-[140px]"
              />
              <Button
                size="sm"
                disabled={!(modInputs[g.id]?.name ?? "").trim()}
                onClick={() =>
                  void catalogApi
                    .createModifier(productId, g.id, {
                      name: (modInputs[g.id]?.name ?? "").trim(),
                      nameUrdu: null,
                      priceDelta: Number(modInputs[g.id]?.price || 0),
                      displayOrder: g.modifiers.length,
                    })
                    .then(() => {
                      setModInputs((s) => ({ ...s, [g.id]: { name: "", price: "" } }));
                      onChanged();
                    })
                    .catch(fail)
                }
              >
                <Plus className="h-4 w-4" aria-hidden /> Add choice
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      {canManage ? (
        <div className="rounded-lg bg-brand-soft/60 p-3">
          <p className="mb-2 font-semibold">Add a new group of choices</p>
          <div className="flex flex-wrap items-end gap-2">
            <Input aria-label="Group name" placeholder="e.g. Drink choice" value={gName} onChange={(e) => setGName(e.target.value)} className="max-w-[220px]" />
            <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} value={gMax} onChange={(e) => setGMax(e.target.value)} className="max-w-[140px]" />
            <div className="min-w-[220px]">
              <Switch checked={gRequired} onChange={setGRequired} label="Customer must choose" />
            </div>
            <Button
              disabled={!gName.trim()}
              onClick={() =>
                void catalogApi
                  .createModifierGroup(productId, {
                    name: gName.trim(),
                    nameUrdu: null,
                    isRequired: gRequired,
                    minSelections: gRequired ? 1 : 0,
                    maxSelections: Math.max(1, Number(gMax || 1)),
                    displayOrder: groups.length,
                  })
                  .then(() => {
                    setGName("");
                    onChanged();
                  })
                  .catch(fail)
              }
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
