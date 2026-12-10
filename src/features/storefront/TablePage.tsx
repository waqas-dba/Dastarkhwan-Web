import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, SuccessNote } from "@/components/shared";
import { SkeletonPage } from "@/components/ui/misc";
import { ORDER_STATUS } from "@/lib/enums";
import { pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { getMenu, getTableBill, placeTableOrder, validateTable } from "./api";
import {
  addLine,
  cartCount,
  cartDisplayTotal,
  removeLine,
  setQty,
  type CartLine,
} from "./cart";
import { CartBar, CartDrawer, ItemCard, ItemSheet } from "./components";
import type { PublicMenuItem, PublicOrderLineRequest, TableBill } from "./types";

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

function toOrderLines(lines: CartLine[]): PublicOrderLineRequest[] {
  return lines.map((line) => ({
    menuItemId: EMPTY_GUID,
    variantId: null,
    modifierIds: [],
    quantity: line.quantity,
    notes: line.notes ?? null,
    orderCode: line.orderCode,
    variantOrderCode: line.variantOrderCode ?? null,
    modifierOrderCodes: line.modifiers.map((m) => m.orderCode),
  }));
}

function BillView({ bill }: { bill: TableBill }) {
  const grand =
    bill.grandTotal ??
    bill.total ??
    bill.orders.reduce((sum, o) => sum + (o.total ?? 0), 0);
  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="My bill">
      <h2 className="mb-3 text-lg font-bold text-ink">My bill</h2>
      {bill.orders.length === 0 ? (
        <p className="text-base text-muted">
          {"You have not ordered anything yet."}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => (
              <li key={o.orderNumber} className="flex items-center justify-between py-2">
                <span className="text-base">
                  <bdi>{o.orderNumber}</bdi>
                  <span className="ms-2 text-sm text-muted">
                    {enumName(o.status, ORDER_STATUS)}
                  </span>
                </span>
                <span className="font-semibold">{pkr(o.total)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between border-t border-line pt-3 text-lg font-bold text-ink">
            <span>Total</span>
            <span>{pkr(grand)}</span>
          </div>
          <p className="mt-2 text-sm text-muted">
            {"Please pay at the counter when you are ready."}
          </p>
        </>
      )}
    </section>
  );
}

/** Dine-in table page (QR on the table). Self-contained: it keeps its own cart
 *  in memory and sends lines to /qr/table/orders — it does NOT reuse the
 *  storefront session cart, because a table order belongs to the table
 *  session, not to a takeaway/delivery checkout. */
export default function TablePage() {
  const { token = "" } = useParams<{ token: string }>();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [bill, setBill] = useState<TableBill | null>(null);
  const [billError, setBillError] = useState<string | null>(null);

  const tableQuery = useQuery({
    queryKey: ["public", "table", token],
    queryFn: () => validateTable(token),
    retry: 0,
  });
  const ctx = tableQuery.data;
  const slug = ctx?.storeSlug ?? ctx?.slug ?? null;

  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, ctx?.branchCode ?? null],
    queryFn: () => getMenu(slug ?? "", ctx?.branchCode ?? null),
    enabled: !!slug,
  });

  const orderMutation = useMutation({
    mutationFn: () => placeTableOrder(token, toOrderLines(lines)),
    onSuccess: (res) => {
      setLines([]);
      setDrawerOpen(false);
      setSendError(null);
      setSentNote(
        `Sent! Your order number is ${res.orderNumber}. The kitchen is making it.`,
      );
    },
    onError: () =>
      setSendError("We could not send your order. Please ask your waiter for help."),
  });

  const billMutation = useMutation({
    mutationFn: () => getTableBill(token),
    onSuccess: (res) => {
      setBill(res);
      setBillError(null);
    },
    onError: () => setBillError("Please ask your waiter to open your table first."),
  });

  const count = cartCount(lines);
  const total = cartDisplayTotal(lines);
  const sections = useMemo(() => menuQuery.data?.sections ?? [], [menuQuery.data]);

  if (tableQuery.isLoading) return <SkeletonPage />;
  if (tableQuery.isError || !ctx) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <ErrorState message="Please ask your waiter to open your table first." />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl p-4 pb-28">
      <header className="mb-4">
        <h1 className="text-2xl font-bold text-ink">{ctx.storeName ?? ""}</h1>
        <p className="text-base text-muted">
          {[ctx.branchName, ctx.tableName].filter(Boolean).join(" · ")}
        </p>
        {slug ? (
          <Link
            to={`/s/${slug}`}
            className="mt-1 inline-block text-base font-semibold text-brand underline"
          >
            {"See the shop page"}
          </Link>
        ) : null}
      </header>

      {sentNote ? (
        <div className="mb-4">
          <SuccessNote>{sentNote}</SuccessNote>
        </div>
      ) : null}
      {sendError ? (
        <p role="alert" className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
          {sendError}
        </p>
      ) : null}

      <Button
        variant="outline"
        className="mb-5 w-full"
        onClick={() => billMutation.mutate()}
        disabled={billMutation.isPending}
      >
        <ReceiptText className="h-5 w-5" aria-hidden /> {"See my bill"}
      </Button>
      {billError ? (
        <p role="alert" className="mb-4 text-sm font-medium text-danger">
          {billError}
        </p>
      ) : null}
      {bill ? (
        <div className="mb-5">
          <BillView bill={bill} />
        </div>
      ) : null}

      {menuQuery.isLoading ? (
        <p role="status" className="text-base text-muted">
          {"Loading…"}
        </p>
      ) : menuQuery.isError ? (
        <ErrorState
          message="The menu is not ready yet. Please call the restaurant."
          onRetry={() => void menuQuery.refetch()}
        />
      ) : (
        sections.map((section, idx) => (
          <section key={`${section.name}-${idx}`} className="pt-4">
            <h2 className="mb-3 text-lg font-bold text-ink">
              {section.name}
              {section.nameUrdu ? (
                <span className="ms-2 font-urdu text-base font-normal text-muted">
                  <bdi>{section.nameUrdu}</bdi>
                </span>
              ) : null}
            </h2>
            <div className="space-y-3">
              {section.items.map((item) => (
                <ItemCard key={item.orderCode} item={item} onSelect={setSelectedItem} />
              ))}
            </div>
          </section>
        ))
      )}

      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        onAdd={(line) => setLines((prev) => addLine(prev, line))}
      />
      <CartBar count={count} total={total} onView={() => setDrawerOpen(true)} />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={lines}
        onSetQty={(key, qty) => setLines((prev) => setQty(prev, key, qty))}
        onRemove={(key) => setLines((prev) => removeLine(prev, key))}
        checkoutLabel={
          orderMutation.isPending
            ? "Loading…"
            : "Send to the kitchen"
        }
        onCheckout={() => {
          if (lines.length > 0) orderMutation.mutate();
        }}
      />
    </main>
  );
}
