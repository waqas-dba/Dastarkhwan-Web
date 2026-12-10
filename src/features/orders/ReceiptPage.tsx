import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { ErrorState, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { ordersApi } from "./api";

/** Itemized bill / receipt. The data is the backend's receipt projection; the
 *  print rendering is a frontend concern (browser print, print CSS hides the
 *  app chrome). */
export default function ReceiptPage() {
  const { id = "" } = useParams();
  const receipt = useQuery({ queryKey: ["orders", id, "receipt"], queryFn: () => ordersApi.receipt(id) });
  if (receipt.isLoading) return <SkeletonPage />;
  if (receipt.isError || !receipt.data)
    return <ErrorState message={problemMessage(receipt.error)} onRetry={() => void receipt.refetch()} />;
  const r = receipt.data;
  return (
    <div>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to={`/app/orders/${id}`} className="inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
          <ArrowLeft className="h-5 w-5" aria-hidden /> Back to order
        </Link>
        <Button onClick={() => window.print()}>
          <Printer className="h-5 w-5" aria-hidden /> Print bill
        </Button>
      </div>
      <div className="mx-auto max-w-md rounded-xl border border-line bg-surface p-6">
        <h1 className="text-center text-xl font-bold">{r.storeName ?? "Receipt"}</h1>
        {r.branchName ? <p className="text-center text-sm text-muted">{r.branchName}</p> : null}
        <p className="mb-4 text-center text-sm">
          Order <bdi className="font-bold">{r.orderNumber}</bdi>
        </p>
        <ul className="divide-y divide-line">
          {(r.items ?? []).map((item, i) => (
            <li key={item.id ?? i} className="py-2">
              <div className="flex justify-between">
                <span>
                  {item.quantity} × {item.productName}
                  {item.variantName ? ` (${item.variantName})` : ""}
                </span>
                <bdi>{pkr(item.lineTotal)}</bdi>
              </div>
              {(item.modifiers ?? []).length > 0 ? (
                <p className="text-sm text-muted">
                  {item.modifiers.map((m) => `${m.modifierName}${m.priceDelta > 0 ? ` +${pkr(m.priceDelta)}` : ""}`).join(", ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 border-t border-line pt-3">
          <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(r.subtotal)}</dd></div>
          {r.discountAmount > 0 ? <div className="flex justify-between"><dt>Discount</dt><dd>−{pkr(r.discountAmount)}</dd></div> : null}
          {r.taxAmount > 0 ? <div className="flex justify-between"><dt>Tax</dt><dd>{pkr(r.taxAmount)}</dd></div> : null}
          {r.serviceChargeAmount > 0 ? <div className="flex justify-between"><dt>Service charge</dt><dd>{pkr(r.serviceChargeAmount)}</dd></div> : null}
          {r.deliveryCharge > 0 ? <div className="flex justify-between"><dt>Delivery</dt><dd>{pkr(r.deliveryCharge)}</dd></div> : null}
          <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{pkr(r.total)}</dd></div>
          <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(r.amountPaid)}</dd></div>
        </dl>
        <p className="mt-4 text-center text-sm text-muted">Thank you!</p>
      </div>
    </div>
  );
}
