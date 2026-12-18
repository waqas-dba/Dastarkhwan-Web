/**
 * MVP-01 / OB-13 launch-data checker (frontend leg).
 *
 * The backend check (GET /platform/subscriptions/launch-readiness)
 * covers the seeded catalogue it owns: features, sellable plans with
 * every entitlement key set, placeholder prices, payment instructions.
 * Support contacts live only in this app's site config
 * (src/lib/siteConfig.ts), so that leg is checked here and merged into
 * the same plain pass/fail list. Nothing is invented: an empty contact
 * is reported as missing, never filled in.
 */
import type { SUPPORT_CONTACT } from "@/lib/siteConfig";

export interface LaunchCheck {
  code: string;
  title: string;
  passed: boolean;
  detail: string;
  /** Non-blocking line (e.g. a second payment method switched off while
   * another is active): shown as a warning, never blocks readiness. */
  warning?: boolean;
  /** Set on an unacknowledged placeholder-price line: the plan code a
   * platform admin can confirm ("these prices are correct") instead of
   * publishing a different price. */
  acknowledgePlanCode?: string | null;
}

/** LaunchReadinessDto — backend-owned checks only. */
export interface LaunchReadinessDto {
  ready: boolean;
  checks: LaunchCheck[];
  checkedAtUtc: string;
}

type SupportContact = typeof SUPPORT_CONTACT;

function present(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** Support email / phone / WhatsApp as three plain pass/fail lines. */
export function supportContactChecks(contact: SupportContact): LaunchCheck[] {
  const emailOk = present(contact.email) && contact.email.includes("@");
  const phoneOk = present(contact.phone);
  const whatsAppOk = present(contact.whatsApp);
  return [
    {
      code: "support.email",
      title: "Support email",
      passed: emailOk,
      detail: emailOk
        ? `Customers can reach support at ${contact.email.trim()}.`
        : "No support email is set in the site config — customers have no email address for help.",
    },
    {
      code: "support.phone",
      title: "Support phone",
      passed: phoneOk,
      detail: phoneOk
        ? `Customers can call support on ${contact.phone.trim()}.`
        : "No support phone number is set in the site config (src/lib/siteConfig.ts) — add the real number before launch.",
    },
    {
      code: "support.whatsapp",
      title: "Support WhatsApp",
      passed: whatsAppOk,
      detail: whatsAppOk
        ? "A support WhatsApp number is set in the site config."
        : "No support WhatsApp number is set in the site config (src/lib/siteConfig.ts) — add the real number before launch.",
    },
  ];
}

export interface MergedLaunchReadiness {
  ready: boolean;
  checks: LaunchCheck[];
  /** Blocking failures only — warnings are not failures. */
  failing: LaunchCheck[];
  warnings: LaunchCheck[];
}

/** Backend checks + support-contact leg = the one list the admin sees. */
export function mergeLaunchReadiness(
  backend: LaunchReadinessDto,
  contact: SupportContact,
): MergedLaunchReadiness {
  const checks = [...backend.checks, ...supportContactChecks(contact)];
  const failing = checks.filter((c) => !c.passed && !c.warning);
  const warnings = checks.filter((c) => !c.passed && c.warning);
  return { ready: failing.length === 0, checks, failing, warnings };
}
