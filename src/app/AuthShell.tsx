import { Link, Outlet } from "react-router-dom";
import { SectionCard } from "@/components/shared";
import { Store as StoreIcon } from "lucide-react";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { useT } from "@/lib/i18n/messages";
import { workflowMessages } from "@/lib/i18n/workflows";
import { LanguageSelector } from "@/lib/i18n/LanguageSelector";

/** Lazy-loaded by the router (2026-12-26 bundle trim): sign-in
 *  framing is not part of a customer's first load, so it must not
 *  sit in the entry chunk every storefront guest downloads.
 *  Keep this module out of shells.tsx / any entry-graph import. */
/** Auth shell — sign-in / sign-up / recovery pages get the same framed,
 *  centered card as the platform login (brand block + card, max-w-md).
 *  Before this existed the five auth routes rendered bare: inputs stretched
 *  the full viewport width on desktop and sat flush against the screen
 *  edges on mobile (owner-reported, Auth Forms Review 2026-12-10 F1/F2). */
export function AuthShell() {
  const t = useT(workflowMessages);
  return (
    <div className="auth-shell flex min-h-screen items-center justify-center bg-warm px-4 py-6">
      {/* One main landmark for the whole auth card (axe landmark-one-main). */}
      <main id="main" tabIndex={-1} className="w-full max-w-md outline-none">
        {/* Wrap, never squeeze: at 360px (Urdu back label + selector
            + theme) one row crowds/overflows; controls drop to their
            own end-aligned line instead. */}
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link to="/" className="flex min-h-touch min-w-0 items-center rounded-control px-2 font-semibold text-brand lg:min-h-control">
            {t("auth.backHome")}
          </Link>
          <span className="ms-auto flex shrink-0 items-center gap-2"><LanguageSelector /><ThemeToggle /></span>
        </div>
        <div className="mb-4 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-card bg-brand text-on-brand">
            <StoreIcon className="h-6 w-6" aria-hidden />
          </span>
          <span className="text-xl font-bold text-brand-deep">Dastarkhwan</span>
        </div>
        <SectionCard className="mb-0">
          <Outlet />
        </SectionCard>
      </main>
    </div>
  );
}
