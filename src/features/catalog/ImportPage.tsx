import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { catalogApi, type ImportSessionDetail } from "./api";

/**
 * Menu import the owner's way (decision D-100): the file is read and mapped
 * HERE, in the browser — the server never receives the file, only the mapped
 * rows (POST /catalog/import/rows). Excel parsing uses SheetJS (free,
 * Apache-2.0) and CSV uses Papa Parse (free, MIT), both loaded on demand so
 * they never weigh down other pages. A plain .csv can alternatively be sent
 * to the server's own staged upload (POST /catalog/import).
 */
type RawRow = Record<string, string>;

const FIELDS = [
  { key: "productName", label: "Item name" },
  { key: "price", label: "Price" },
  { key: "sectionName", label: "Group (section)" },
  { key: "description", label: "Description" },
  { key: "nameUrdu", label: "Name in Urdu" },
  { key: "imageUrl", label: "Picture web address" },
  { key: "prepNotes", label: "Kitchen note" },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];

export default function ImportPage() {
  const queryClient = useQueryClient();
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<RawRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Record<FieldKey, string>>({
    productName: "",
    price: "",
    sectionName: "",
    description: "",
    nameUrdu: "",
    imageUrl: "",
    prepNotes: "",
  });
  const [session, setSession] = useState<ImportSessionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const guessMapping = (hs: string[]) => {
    const find = (...words: string[]) =>
      hs.find((h) => words.some((w) => h.toLowerCase().includes(w))) ?? "";
    setMapping({
      productName: find("name", "item", "product"),
      price: find("price", "rate", "cost"),
      sectionName: find("section", "category", "group"),
      description: find("desc"),
      nameUrdu: find("urdu"),
      imageUrl: find("image", "photo", "url"),
      prepNotes: find("prep", "kitchen", "note"),
    });
  };

  const onFile = async (file: File) => {
    setErr(null);
    setSession(null);
    setFileName(file.name);
    try {
      if (file.name.toLowerCase().endsWith(".csv")) {
        const Papa = (await import("papaparse")).default;
        const text = await file.text();
        const parsed = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true });
        const hs = parsed.meta.fields ?? [];
        setHeaders(hs);
        setRows(parsed.data);
        guessMapping(hs);
      } else {
        const XLSX = await import("xlsx");
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf);
        const first = wb.SheetNames[0];
        if (!first) throw new Error("The file has no sheets.");
        const sheet = wb.Sheets[first];
        if (!sheet) throw new Error("The file has no sheets.");
        const json = XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: "" });
        const hs = json.length > 0 ? Object.keys(json[0] as RawRow) : [];
        setHeaders(hs);
        setRows(json.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))));
        guessMapping(hs);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read that file.");
    }
  };

  const mappedRows = useMemo(() => {
    return rows
      .map((r) => {
        const get = (k: FieldKey) => (mapping[k] ? (r[mapping[k]] ?? "").trim() : "");
        const priceRaw = get("price").replace(/[^0-9.]/g, "");
        return {
          sheetName: null,
          sectionName: get("sectionName") || null,
          productName: get("productName") || null,
          nameUrdu: get("nameUrdu") || null,
          description: get("description") || null,
          price: priceRaw === "" ? null : Number(priceRaw),
          priceIsFormula: false,
          variantCandidates: [],
          imageUrl: get("imageUrl") || null,
          modifierGroups: null,
          prepNotes: get("prepNotes") || null,
        };
      })
      .filter((r) => r.productName);
  }, [rows, mapping]);

  const sendRows = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageRows({ sourceLabel: fileName || "client-import", rows: mappedRows });
      setSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sendCsvToServer = async (file: File) => {
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageCsvFile(file);
      setSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const updateRow = async (rowId: string, patch: Record<string, unknown>, current: ImportSessionDetail["rows"][number]) => {
    if (!session) return;
    try {
      const updated = await catalogApi.updateImportRow(session.session.id, rowId, {
        sectionName: current.sectionName ?? null,
        productName: current.productName,
        nameUrdu: current.nameUrdu ?? null,
        description: current.description ?? null,
        price: current.price ?? null,
        resolution: typeof current.resolution === "number" ? current.resolution : 0,
        acceptVariants: current.acceptVariants,
        imageUrl: current.imageUrl ?? null,
        modifierGroups: null,
        prepNotes: current.prepNotes ?? null,
        ...patch,
      });
      setSession((s) => (s ? { ...s, rows: s.rows.map((r) => (r.id === rowId ? updated : r)) } : s));
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  return (
    <div>
      <PageHeader
        title="Bring in your menu list"
        subtitle="Have your menu in Excel or a CSV file? Read it here, check it, and add it to your menu. The file stays on your phone/computer — only the list is sent."
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {!session ? (
        <>
          <div className="mb-6 rounded-xl border border-line bg-surface p-5">
            <label htmlFor="importFile" className="mb-2 flex items-center gap-2 font-semibold">
              <FileSpreadsheet className="h-5 w-5 text-brand" aria-hidden /> Choose your Excel or CSV file
            </label>
            <input
              id="importFile"
              type="file"
              accept=".csv,.xlsx,.xls"
              className="min-h-touch w-full"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
              }}
            />
            <p className="mt-2 text-sm text-muted">
              Tip: you can start from a simple list — one column for the item name, one for the price.
            </p>
          </div>

          {headers.length > 0 ? (
            <div className="mb-6 rounded-xl border border-line bg-surface p-5">
              <h2 className="mb-1 text-lg font-semibold">Which column is which?</h2>
              <p className="mb-4 text-sm text-muted">We guessed. Please check — the name and price columns are the important ones.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <Field key={f.key} label={f.label} htmlFor={`map-${f.key}`} optional={f.key !== "productName"}>
                    <Select
                      id={`map-${f.key}`}
                      value={mapping[f.key]}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                    >
                      <option value="">Not in my file</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
              <p className="mb-3 text-sm text-muted">{mappedRows.length} items found.</p>
              <div className="max-h-64 overflow-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-brand-soft text-start">
                      <th className="p-2 text-start">Item</th>
                      <th className="p-2 text-start">Group</th>
                      <th className="p-2 text-start">Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mappedRows.slice(0, 20).map((r, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="p-2">{r.productName}</td>
                        <td className="p-2">{r.sectionName ?? "—"}</td>
                        <td className="p-2">{r.price != null ? pkr(r.price) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button size="lg" className="mt-4" disabled={busy || mappedRows.length === 0 || !mapping.productName} onClick={() => void sendRows()}>
                <Upload className="h-5 w-5" aria-hidden /> {busy ? "Please wait…" : "Send the list for checking"}
              </Button>
            </div>
          ) : null}

          <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-5">
            <h2 className="mb-1 font-semibold">Simple CSV instead?</h2>
            <p className="mb-3 text-sm text-muted">If your file is a plain CSV, you can also send the file itself and let the shop read it.</p>
            <input
              type="file"
              accept=".csv"
              aria-label="Send a CSV file to be read for you"
              className="min-h-touch"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void sendCsvToServer(f);
              }}
            />
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-1 text-lg font-semibold">Check your list</h2>
          <p className="mb-4 text-sm text-muted">
            {session.session.rowCount} items from {session.session.fileName}. Rows with a problem are marked — fix them or skip them. Adding puts items into a draft menu; you still choose when it goes live.
          </p>
          <ul className="space-y-2">
            {session.rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="Item name"
                    defaultValue={r.productName}
                    className="max-w-[240px]"
                    onBlur={(e) => {
                      if (e.target.value !== r.productName) void updateRow(r.id, { productName: e.target.value }, r);
                    }}
                  />
                  <Input
                    aria-label="Price"
                    type="number"
                    inputMode="decimal"
                    defaultValue={r.price ?? ""}
                    className="max-w-[130px]"
                    onBlur={(e) => {
                      const v = e.target.value === "" ? null : Number(e.target.value);
                      if (v !== r.price) void updateRow(r.id, { price: v }, r);
                    }}
                  />
                  <span className="text-sm text-muted">{r.sectionName ?? ""}</span>
                  {r.error ? <Badge tone="danger">{r.error}</Badge> : <Badge tone="success">Ready</Badge>}
                  {r.priceIsFormula ? <Badge tone="warning">Price came from a formula — please check it</Badge> : null}
                  {r.variantCandidates.length > 0 ? (
                    <label className="flex items-center gap-1 text-sm">
                      <input
                        type="checkbox"
                        className="h-5 w-5"
                        checked={r.acceptVariants}
                        onChange={(e) => void updateRow(r.id, { acceptVariants: e.target.checked }, r)}
                      />
                      Add the extra price columns as sizes ({r.variantCandidates.map((v) => v.columnName).join(", ")})
                    </label>
                  ) : null}
                  <Select
                    aria-label="What to do with this row"
                    className="max-w-[180px]"
                    value={String(typeof r.resolution === "number" ? r.resolution : 0)}
                    onChange={(e) => void updateRow(r.id, { resolution: Number(e.target.value) }, r)}
                  >
                    <option value="0">Decide for me</option>
                    <option value="1">Add as new item</option>
                    <option value="2">Update the item with this name</option>
                    <option value="3">Skip this row</option>
                  </Select>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="lg" onClick={() => setConfirmOpen(true)}>
              Add these to my menu
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void (async () => {
                  await catalogApi.discardImport(session.session.id).catch(() => undefined);
                  setSession(null);
                  setMsg("List thrown away. Nothing was added.");
                })()
              }
            >
              Throw this list away
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title="Add these items to your menu?"
        body="They will be added to a draft of your menu. Customers will not see them until you put the menu live."
        confirmLabel="Yes, add them"
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          if (!session) return;
          void (async () => {
            try {
              const result = (await catalogApi.confirmImport(session.session.id, null)) as { applied?: number; skipped?: number };
              setSession(null);
              setMsg(`Done. ${result.applied ?? 0} items added${result.skipped ? `, ${result.skipped} skipped` : ""}. Now open your menu and put it live when you are ready.`);
              await queryClient.invalidateQueries({ queryKey: ["catalog"] });
            } catch (e) {
              setErr(problemMessage(e));
            }
          })();
        }}
      />
    </div>
  );
}
