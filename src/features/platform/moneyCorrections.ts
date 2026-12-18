import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import type { PaymentDto } from "./api";

/**
 * MVP-05 money corrections (platform admin only): void invoice/payment,
 * credit, refund record, extend paid period. Every correction needs a
 * plain reason and is kept on the correction history with before/after
 * facts. No online payment exists — a refund records money handed back
 * outside the system.
 */

export interface MoneyCorrectionDto {
  id: string;
  tenantId: string;
  invoiceId?: string | null;
  paymentId?: string | null;
  /** 0 VoidInvoice, 1 VoidPayment, 2 Credit, 3 Refund,
   *  4 OverpaymentCredit, 5 ExtendPaidPeriod, 6 CreditApplied,
   *  7 CreditRefunded, 8 CreditReversed, 9 CreditRestored,
   *  10 CreditClawedBack (or the name). */
  kind: number | string;
  amount: number;
  currency: string;
  days: number;
  reason: string;
  before: string;
  after: string;
  actorId?: string | null;
  createdAtUtc: string;
}

export function correctionKindLabel(kind: number | string): string {
  switch (kind) {
    case 0:
    case "VoidInvoice":
      return "Invoice cancelled";
    case 1:
    case "VoidPayment":
      return "Payment cancelled";
    case 2:
    case "Credit":
      return "Credit given";
    case 3:
    case "Refund":
      return "Money handed back";
    case 4:
    case "OverpaymentCredit":
      return "Extra payment held as credit";
    case 5:
    case "ExtendPaidPeriod":
      return "Paid period extended";
    case 6:
    case "CreditApplied":
      return "Extra credit used on this bill";
    case 7:
    case "CreditRefunded":
      return "Extra credit handed back";
    case 8:
    case "CreditReversed":
      return "Extra credit removed";
    case 9:
    case "CreditRestored":
      return "Extra credit returned to balance";
    case 10:
    case "CreditClawedBack":
      return "Extra credit taken back";
    default:
      return "Correction";
  }
}

const base = "/platform/subscriptions";

export function voidInvoice(tenantId: string, invoiceId: string, reason: string) {
  return apiRequest<MoneyCorrectionDto>(`${base}/${tenantId}/invoices/${invoiceId}/void`, {
    auth: "platform",
    body: { reason: reason.trim() },
  });
}

export function voidPayment(paymentId: string, reason: string) {
  return apiRequest<MoneyCorrectionDto>(`${base}/payments/${paymentId}/void`, {
    auth: "platform",
    body: { reason: reason.trim() },
  });
}

export function grantCredit(tenantId: string, invoiceId: string, amount: number, reason: string) {
  return apiRequest<MoneyCorrectionDto>(`${base}/${tenantId}/credit`, {
    auth: "platform",
    body: { invoiceId, amount, reason: reason.trim() },
  });
}

export function recordRefund(paymentId: string, amount: number, reason: string) {
  return apiRequest<MoneyCorrectionDto>(`${base}/payments/${paymentId}/refund`, {
    auth: "platform",
    body: { amount, reason: reason.trim() },
  });
}

export function extendPaidPeriod(tenantId: string, additionalDays: number, reason: string) {
  return apiRequest<MoneyCorrectionDto>(`${base}/${tenantId}/extend-paid-period`, {
    auth: "platform",
    body: { additionalDays, reason: reason.trim() },
  });
}

export function listMoneyCorrections(tenantId: string): Promise<Page<MoneyCorrectionDto>> {
  return apiRequest(`${base}/${tenantId}/corrections?page=1&pageSize=50`, {
    auth: "platform",
  }).then(toPage<MoneyCorrectionDto>);
}

export function listTenantPayments(tenantId: string): Promise<Page<PaymentDto>> {
  return apiRequest(`${base}/${tenantId}/payments?page=1&pageSize=50`, {
    auth: "platform",
  }).then(toPage<PaymentDto>);
}
