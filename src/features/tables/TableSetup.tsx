import { useState } from "react";
import { ArrowDown, ArrowUp, Download, Pencil, Printer, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, JourneyBar, SuccessNote, problemMessage } from "@/components/shared";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import {
  tablesApi,
  type BranchSectionDto,
  type BranchTableDto,
  type TableQrIssued,
} from "./api";
import { downloadQrPng } from "@/features/store-admin/api";
import { missingTableNames } from "./model";
import { formatDateTime } from "@/lib/format";
import { qrSvgPath } from "./qr";

interface IssuedCard {
  table: BranchTableDto;
  issued: TableQrIssued;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Print sheet: one card per table — shop name, big table name, QR code,
 *  "Scan to see the menu and order". Opens a clean print window so the app
 *  shell never prints. Returns false when the browser blocked the window. */
export function printQrCards(cards: IssuedCard[], storeName: string): boolean {
  const win = window.open("", "_blank", "width=800,height=900");
  if (!win) return false;
  const cardHtml = cards
    .map(({ table, issued }) => {
      const qr = qrSvgPath(issued.url);
      return `<section class="card">
        <p class="store">${escapeHtml(storeName)}</p>
        <h1>${escapeHtml(table.name)}</h1>
        <svg viewBox="${qr.viewBox}" role="img" aria-label="QR code for ${escapeHtml(table.name)}"><rect width="100%" height="100%" fill="#fff"/><path d="${qr.path}" fill="#000"/></svg>
        <p class="scan">Scan to see the menu and order</p>
        <p class="url">${escapeHtml(issued.url)}</p>
      </section>`;
    })
    .join("");
  win.document.write(`<!doctype html><html><head><title>Table QR codes</title>
    <style>
      body{font-family:system-ui,sans-serif;margin:16px;color:#111}
      .sheet{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}
      .card{border:2px solid #111;border-radius:16px;padding:20px;text-align:center;page-break-inside:avoid}
      .store{font-size:18px;font-weight:600;margin:0}
      h1{font-size:40px;margin:8px 0}
      svg{width:200px;height:200px}
      .scan{font-size:17px;font-weight:600;margin:10px 0 4px}
      .url{font-size:11px;color:#444;word-break:break-all;margin:0}
    </style></head><body><div class="sheet">${cardHtml}</div>
    <script>window.onload=function(){window.print()}</script></body></html>`);
  win.document.close();
  return true;
}

function QrCardPreview({ card, storeName }: { card: IssuedCard; storeName: string }) {
  const qr = qrSvgPath(card.issued.url);
  return (
    <div className="rounded-card border-2 border-ink bg-white p-4 text-center text-ink">
      <p className="text-base font-semibold">{storeName}</p>
      <p className="my-1 text-3xl font-bold">{card.table.name}</p>
      <svg viewBox={qr.viewBox} className="mx-auto h-44 w-44" role="img" aria-label={`QR code for ${card.table.name}`}>
        <rect width="100%" height="100%" fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
      <p className="mt-2 font-semibold">Scan to see the menu and order</p>
      <p className="break-all text-xs text-muted">{card.issued.url}</p>
    </div>
  );
}

/**
 * Table registration for the owner/manager (store.manage): fast
 * "How many tables?" setup, areas, per-table edit (name/area/seats/notes),
 * and printable QR codes. A table's QR link is shown by the backend only
 * once, when it is made — so printing happens from the codes made in this
 * visit, and making a new code stops the old printed one.
 */
export function TableSetup({
  branchId,
  storeName,
  sections,
  tables,
  onChanged,
  readOnly = false,
}: {
  branchId: string;
  storeName: string;
  sections: BranchSectionDto[];
  tables: BranchTableDto[];
  onChanged: () => Promise<void>;
  /** Closed branch / no store.manage: list only, no editors (audit M9). */
  readOnly?: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<IssuedCard[]>([]);
  const qrLeaveGuard = useUnsavedGuard(issued.length > 0);
  const [confirmTurnOff, setConfirmTurnOff] = useState<BranchTableDto | null>(null);
  const [dialogErr, setDialogErr] = useState<string | null>(null);

  const [howMany, setHowMany] = useState("");
  const [bulkSection, setBulkSection] = useState("");
  const [bulkSeats, setBulkSeats] = useState("");

  const [areaName, setAreaName] = useState("");
  const [renaming, setRenaming] = useState<BranchSectionDto | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const [editing, setEditing] = useState<BranchTableDto | null>(null);
  const [editName, setEditName] = useState("");
  const [editSection, setEditSection] = useState("");
  const [editSeats, setEditSeats] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const [confirmRotate, setConfirmRotate] = useState<BranchTableDto | null>(null);
  const [confirmDownload, setConfirmDownload] = useState<BranchTableDto | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<BranchTableDto | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      setMsg(await fn());
      await onChanged();
    } catch (e) {
      setErr(
        e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e),
      );
    } finally {
      setBusy(false);
    }
  };

  const seatsOrNull = (value: string): number | null => {
    const n = Number(value);
    return value.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  };
  /** Seats are optional, but when written must be a whole number 1-100
   *  (backend cap) - never silently dropped or floored past the cap. */
  const seatsError = (value: string): string | null => {
    if (!value.trim()) return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 100
      ? null
      : "Seats must be a whole number from 1 to 100, or leave it empty.";
  };

  const createMissing = () => {
    const wanted = Math.floor(Number(howMany));
    if (!Number.isFinite(wanted) || wanted < 1 || wanted > 200) {
      setErr("Please write how many tables you have, for example 10.");
      return Promise.resolve();
    }
    const seatProblem = seatsError(bulkSeats);
    if (seatProblem) {
      setErr(seatProblem);
      return Promise.resolve();
    }
    return run(async () => {
      const names = missingTableNames(tables, wanted);
      if (names.length === 0) {
        return `You already have Table 1 to Table ${wanted}. Nothing was added.`;
      }
      let added = 0;
      try {
        for (const name of names) {
          await tablesApi.createTable(branchId, {
            name,
            sectionId: bulkSection || null,
            capacity: seatsOrNull(bulkSeats),
            notes: null,
          });
          added++;
        }
      } catch (e) {
        await onChanged();
        throw new Error(
          added > 0
            ? `${added} of ${names.length} tables were added before it stopped: ${problemMessage(e)} Press "Make my tables" again to add the rest - tables you already have are not made twice.`
            : problemMessage(e),
        );
      }
      setHowMany("");
      return names.length === 1
        ? `${names[0]} added.`
        : `${names.length} tables added: ${names[0]} to ${names[names.length - 1]}.`;
    });
  };

  const issueQr = (table: BranchTableDto) =>
    run(async () => {
      const result = await tablesApi.issueTableQr(branchId, table.id);
      if (!result.url) return "QR code made, but its link could not be read. Make a new one.";
      setIssued((prev) => [...prev.filter((c) => c.table.id !== table.id), { table, issued: result }]);
      return `New QR code for ${table.name} is ready below. Print it now — the link is shown only once, and any old printed code for this table has stopped working.`;
    });

  // Downloading the QR picture makes a NEW code (issue-or-rotate, same as
  // shop/branch QR): the confirm dialog warns first, and any card made
  // earlier in this visit for the table is now dead, so it leaves the
  // print list.
  const downloadQr = (table: BranchTableDto) =>
    run(async () => {
      await downloadQrPng("table", branchId, table);
      setIssued((prev) => prev.filter((c) => c.table.id !== table.id));
      return table.hasActiveQr
        ? `New QR picture for ${table.name} downloaded. The old printed card for this table has stopped working — print the new picture and replace it.`
        : `QR picture for ${table.name} downloaded. Print it and put it on the table.`;
    });

  const sortedSections = [...sections].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name),
  );
  const sortedTables = [...tables].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  );

  /** Renumber every area 0..n-1 in the new order - swapping two equal
   *  displayOrders (what the old branch tab created) changed nothing. */
  const moveSection = async (idx: number, delta: -1 | 1): Promise<string> => {
    const next = [...sortedSections];
    const [moved] = next.splice(idx, 1);
    next.splice(idx + delta, 0, moved!);
    for (let i = 0; i < next.length; i++) {
      if (next[i]!.displayOrder !== i) {
        await tablesApi.updateSection(branchId, next[i]!.id, {
          name: next[i]!.name,
          displayOrder: i,
        });
      }
    }
    return "Area order saved.";
  };

  return (
    <section aria-label="Set up tables" className="mt-8 rounded-card border border-line bg-surface p-4">
      <h2 className="text-base font-semibold text-ink">Set up tables</h2>
      <p className="mb-4 text-sm text-muted">
        {readOnly
          ? "Your tables and areas. They cannot be changed here."
          : "Add your tables once, print a QR code for each one, and put it on the table. Guests scan it to see the menu and order for that table."}
      </p>
      {!readOnly ? (
        <JourneyBar
          label="Table QR setup steps"
          steps={["Add tables", "Make QR codes", "Print and put on tables"]}
          current={tables.length === 0 ? 0 : issued.length > 0 ? 2 : 1}
          done={tables.length > 0 && tables.every((tb) => tb.hasActiveQr) && issued.length === 0}
        />
      ) : null}
      {!readOnly ? (
        <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm text-ink">
          A photo of a table QR code works like the printed code. If a code
          is shared or you see orders from a table with no guests, press{" "}
          <strong>New QR</strong> for that table — the old code stops working
          right away — and print the new one. <strong>Stop QR</strong> turns
          a table code off at once.
        </p>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {!readOnly ? (
        <>
<h3 className="mb-2 font-semibold text-ink">How many tables do you have?</h3>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-32">
          <Field label="Number of tables" htmlFor="howMany">
            <Input
              id="howMany"
              type="number"
              inputMode="numeric"
              min={1}
              max={200}
              placeholder="e.g. 10"
              value={howMany}
              onChange={(e) => setHowMany(e.target.value)}
            />
          </Field>
        </div>
        <div className="w-44">
          <Field label="Area" htmlFor="bulkSection" optional>
            <Select id="bulkSection" value={bulkSection} onChange={(e) => setBulkSection(e.target.value)}>
              <option value="">No area</option>
              {sortedSections.filter((s) => s.isActive).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="w-28">
          <Field label="Seats each" htmlFor="bulkSeats" optional>
            <Input
              id="bulkSeats"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              placeholder="e.g. 4"
              value={bulkSeats}
              onChange={(e) => setBulkSeats(e.target.value)}
            />
          </Field>
        </div>
        <Button className="mb-4" disabled={busy || !howMany.trim()} onClick={() => void createMissing()}>
          Make my tables
        </Button>
      </div>
      <p className="-mt-2 mb-6 text-sm text-muted">
        This makes Table 1, Table 2, and so on. You can rename any table later — for
        example “Family 1”.
      </p>

              </>
      ) : null}

      <h3 className="mb-2 font-semibold text-ink">Areas</h3>
      <p className="mb-2 text-sm text-muted">For example: Inside, Outside, Family hall.</p>
      <ul className="mb-3 space-y-2">
        {sortedSections.map((s, idx) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
            <span className="font-medium text-ink">
              {s.name} {!s.isActive ? <Badge tone="neutral">Off</Badge> : null}
            </span>
            <span className="flex flex-wrap gap-1">
              {!readOnly ? (
                <>
                  <Button
                    size="sm" variant="ghost" aria-label={`Move ${s.name} up`} disabled={busy || idx === 0}
                    onClick={() => void run(() => moveSection(idx, -1))}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden /> Up
                  </Button>
                  <Button
                    size="sm" variant="ghost" aria-label={`Move ${s.name} down`}
                    disabled={busy || idx === sortedSections.length - 1}
                    onClick={() => void run(() => moveSection(idx, 1))}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden /> Down
                  </Button>
                </>
              ) : null}
              {!readOnly ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { setRenaming(s); setRenameValue(s.name); }}>
                  Rename
                </Button>
              ) : null}
{!readOnly ? (
              <Button
                size="sm" variant="outline" disabled={busy}
                onClick={() => void run(async () => {
                  await tablesApi.toggleSection(branchId, s.id, !s.isActive);
                  return s.isActive ? `${s.name} turned off.` : `${s.name} turned on.`;
                })}
              >
                {s.isActive ? "Turn off" : "Turn on"}
              </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {!readOnly ? (
        <>
<div className="mb-6 flex flex-wrap gap-2">
        <Input
          aria-label="New area name"
          placeholder="New area name"
          value={areaName}
          onChange={(e) => setAreaName(e.target.value)}
          className="max-w-[240px]"
        />
        <Button
          variant="outline"
          disabled={busy || !areaName.trim()}
          onClick={() => {
            if (areaName.trim().length > 160) {
              setErr("The area name is too long - at most 160 letters.");
              return;
            }
            void run(async () => {
            await tablesApi.createSection(branchId, {
              name: areaName.trim(),
              displayOrder: sortedSections.length,
            });
            setAreaName("");
            return "Area added.";
            });
          }}
        >
          Add area
        </Button>
      </div>

              </>
      ) : null}

      <h3 className="mb-2 font-semibold text-ink">Your tables</h3>
      {sortedTables.length === 0 ? (
        <p className="mb-4 text-sm text-muted">{readOnly ? "No tables yet." : "No tables yet. Use \u201cHow many tables?\u201d above."}</p>
      ) : (
        <ul className="mb-4 space-y-2">
          {sortedTables.map((t) => (
            <li key={t.id} className="rounded-control border border-line px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">
                  {t.name}
                  {t.sectionName ? <span className="text-muted"> · {t.sectionName}</span> : null}
                  {t.capacity ? <span className="text-muted"> · {t.capacity} seats</span> : null}
                  {!t.isActive ? <> <Badge tone="neutral">Off</Badge></> : null}{" "}
                  {t.hasActiveQr ? (
                    <Badge tone="success">QR code on</Badge>
                  ) : (
                    <Badge tone="warning">No QR code</Badge>
                  )}
                  {t.failedQrAttemptCount ? (
                    <span className="ms-2 text-sm text-warning">
                      {t.failedQrAttemptCount} failed QR tries
                      {t.lastFailedQrAttemptAtUtc
                        ? ` · last ${formatDateTime(t.lastFailedQrAttemptAtUtc)}`
                        : ""}
                    </span>
                  ) : null}
                  {t.notes ? <span className="block text-sm font-normal text-muted">{t.notes}</span> : null}
                </span>
                {!readOnly ? (
<span className="flex flex-wrap gap-1">
                  <Button
                    size="sm" variant="outline" disabled={busy}
                    onClick={() => {
                      setEditing(t);
                      setEditName(t.name);
                      setEditSection(t.sectionId ?? "");
                      setEditSeats(t.capacity ? String(t.capacity) : "");
                      setEditNotes(t.notes ?? "");
                    }}
                  >
                    <Pencil className="h-4 w-4" aria-hidden /> Edit
                  </Button>
                  <Button
                    size="sm" variant="outline" disabled={busy || !t.isActive}
                    onClick={() => (t.hasActiveQr ? setConfirmRotate(t) : void issueQr(t))}
                  >
                    <QrCode className="h-4 w-4" aria-hidden /> {t.hasActiveQr ? "New QR" : "Make QR"}
                  </Button>
                  <Button
                    size="sm" variant="outline" disabled={busy || !t.isActive}
                    onClick={() => setConfirmDownload(t)}
                  >
                    <Download className="h-4 w-4" aria-hidden /> Download QR picture
                  </Button>
                  {t.hasActiveQr ? (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRevoke(t)}>
                      Stop QR
                    </Button>
                  ) : null}
                  {t.failedQrAttemptCount ? (
                    <Button
                      size="sm" variant="ghost" disabled={busy}
                      onClick={() => void run(async () => {
                        await tablesApi.resetFailedQrAttempts(branchId, t.id);
                        return `Failed QR tries for ${t.name} cleared.`;
                      })}
                    >
                      Clear failed tries
                    </Button>
                  ) : null}
                  <Button
                    size="sm" variant="ghost" disabled={busy}
                    onClick={() => {
                      if (t.isActive) {
                        setConfirmTurnOff(t);
                        return;
                      }
                      void run(async () => {
                        await tablesApi.toggleTable(branchId, t.id, true);
                        return `${t.name} turned on.`;
                      });
                    }}
                  >
                    {t.isActive ? "Turn off" : "Turn on"}
                  </Button>
                </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {issued.length > 0 ? (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">QR codes ready to print</h3>
            <Button
              onClick={() => {
                if (!printQrCards(issued, storeName)) {
                  setErr("Your browser stopped the print window. Allow pop-ups for this site, then press Print again.");
                }
              }}
            >
              <Printer className="h-5 w-5" aria-hidden /> Print {issued.length === 1 ? "this code" : `all ${issued.length} codes`}
            </Button>
          </div>
          <p className="mb-3 text-sm text-muted">
            Print these now and put one on each table. For safety, a table&apos;s QR link
            is shown only when it is made — if you lose a printed code, make a new QR for
            that table and print it again.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {issued.map((card) => (
              <QrCardPreview key={card.table.id} card={card} storeName={storeName} />
            ))}
          </div>
        </div>
      ) : null}

      <Dialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Rename area"
        footer={
        <Button
          className="w-full" disabled={busy || !renameValue.trim()}
          onClick={() => {
            if (renameValue.trim().length > 160) {
              setErr("The area name is too long - at most 160 letters.");
              return;
            }
            void run(async () => {
            await tablesApi.updateSection(branchId, renaming!.id, {
              name: renameValue.trim(),
              displayOrder: renaming!.displayOrder,
            });
            setRenaming(null);
            return "Area renamed.";
            });
          }}
        >
          Save name
        </Button>
        }
      >
        <Field label="Area name" htmlFor="renameArea">
          <Input id="renameArea" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} />
        </Field>
      </Dialog>

      <ConfirmDialog
        open={confirmTurnOff !== null}
        title={confirmTurnOff ? `Turn off ${confirmTurnOff.name}?` : "Turn off table?"}
        body="Turning this table off stops its QR code right away. Customers scanning the printed card will not be able to order until you turn it back on."
        confirmLabel="Yes, turn off table"
        destructive
        busy={busy}
        onClose={() => setConfirmTurnOff(null)}
        onConfirm={() => {
          const target = confirmTurnOff;
          setConfirmTurnOff(null);
          if (!target) return;
          void run(async () => {
            await tablesApi.toggleTable(branchId, target.id, false);
            return `${target.name} turned off. Its QR code has stopped working.`;
          });
        }}
      />
      {qrLeaveGuard}
      <Dialog
        open={!!editing}
        onClose={busy ? () => undefined : () => { setEditing(null); setDialogErr(null); }}
        title={editing ? `Edit ${editing.name}` : "Edit table"}
        footer={
        <Button
          className="w-full" disabled={busy || !editName.trim()}
          onClick={() => {
            const problem =
              editName.trim().length > 160
                ? "The table name is too long - at most 160 letters."
                : editNotes.trim().length > 500
                  ? "The note is too long - at most 500 letters."
                  : seatsError(editSeats);
            if (problem) {
              setDialogErr(problem);
              return;
            }
            setDialogErr(null);
            void run(async () => {
            await tablesApi.updateTable(branchId, editing!.id, {
              name: editName.trim(),
              sectionId: editSection || null,
              capacity: seatsOrNull(editSeats),
              notes: editNotes.trim() || null,
            });
            setEditing(null);
            return "Table saved.";
            });
          }}
        >
          Save table
        </Button>
        }
      >
        {dialogErr ? (
          <p role="alert" className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
            {dialogErr}
          </p>
        ) : null}
        <Field label="Table name" htmlFor="editTableName" helper="For example: Table 5, Family 1, Rooftop 2.">
          <Input id="editTableName" maxLength={160} value={editName} onChange={(e) => { setEditName(e.target.value); setDialogErr(null); }} />
        </Field>
        <Field label="Area" htmlFor="editTableSection" optional>
          <Select id="editTableSection" value={editSection} onChange={(e) => setEditSection(e.target.value)}>
            <option value="">No area</option>
            {sortedSections.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Seats" htmlFor="editTableSeats" optional>
          <Input id="editTableSeats" type="number" inputMode="numeric" min={1} max={100} value={editSeats} onChange={(e) => setEditSeats(e.target.value)} />
        </Field>
        <Field label="Note" htmlFor="editTableNotes" optional helper="Only your team sees this. For example: near the window.">
          <Input id="editTableNotes" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
        </Field>
      </Dialog>

      <ConfirmDialog
        open={!!confirmRotate}
        title={`Make a new QR for ${confirmRotate?.name ?? "this table"}?`}
        body="The QR code printed on this table will stop working right away. Print the new code and replace the old one."
        confirmLabel="Make new QR"
        busy={busy}
        onClose={() => setConfirmRotate(null)}
        onConfirm={() => {
          const table = confirmRotate!;
          setConfirmRotate(null);
          void issueQr(table);
        }}
      />
      <ConfirmDialog
        open={!!confirmDownload}
        title={`Download a new QR picture for ${confirmDownload?.name ?? "this table"}?`}
        body={
          confirmDownload?.hasActiveQr
            ? "Downloading makes a NEW QR code for this table. The printed card already on this table will stop working right away, so you will need to print the new picture and replace the old card."
            : "Downloading makes a QR code for this table and saves its picture. Print the picture and put it on the table."
        }
        confirmLabel="Yes, download new QR"
        busy={busy}
        onClose={() => setConfirmDownload(null)}
        onConfirm={() => {
          const table = confirmDownload!;
          setConfirmDownload(null);
          void downloadQr(table);
        }}
      />
      <ConfirmDialog
        open={!!confirmRevoke}
        title={`Stop the QR for ${confirmRevoke?.name ?? "this table"}?`}
        body="Guests will not be able to order from this table's QR code. You can make a new QR later."
        confirmLabel="Stop QR"
        destructive
        busy={busy}
        onClose={() => setConfirmRevoke(null)}
        onConfirm={() => {
          const table = confirmRevoke!;
          setConfirmRevoke(null);
          void run(async () => {
            await tablesApi.revokeTableQr(branchId, table.id);
            setIssued((prev) => prev.filter((c) => c.table.id !== table.id));
            return `QR code for ${table.name} stopped.`;
          });
        }}
      />
    </section>
  );
}
