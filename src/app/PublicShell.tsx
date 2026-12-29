import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Menu, Store as StoreIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { SkipLink, useFocusMainOnRouteChange } from "./shell/shared";
import { useT } from "@/lib/i18n/messages";
import { workflowMessages, type WorkflowKey } from "@/lib/i18n/workflows";
import { LanguageSelector } from "@/lib/i18n/LanguageSelector";

/** Lazy-loaded by the router (2026-12-26 bundle trim): the marketing
 *  header/footer is not part of a customer's first load, so it must
 *  not sit in the entry chunk every storefront guest downloads.
 *  Keep this module out of shells.tsx / any entry-graph import. */
/** Marketing/public shell — header and footer. */
export function PublicShell() {
  const t = useT(workflowMessages);
  useFocusMainOnRouteChange();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);
  const links: { to: string; labelKey: WorkflowKey }[] = [
    { to: "/features", labelKey: "public.features" },
    { to: "/how-it-works", labelKey: "public.howItWorks" },
    { to: "/pricing", labelKey: "public.prices" },
    { to: "/faq", labelKey: "public.questions" },
    { to: "/contact", labelKey: "public.contact" },
  ];
  return (
    <div className="marketing-shell flex min-h-screen flex-col bg-warm">
      <SkipLink />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4">
          {/* Brand never truncates: it is shrink-0 and the theme toggle
              moves into the mobile menu below sm, where brand + toggle +
              CTA + hamburger cannot all fit at 360px ("Dasta…" before). */}
          <Link to="/" className="flex min-h-touch shrink-0 items-center gap-1.5 whitespace-nowrap text-base font-bold text-brand-deep sm:gap-2 sm:text-lg">
            <StoreIcon className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" aria-hidden /> Dastarkhwan
          </Link>
          <nav className="hidden items-center gap-1 text-sm lg:flex" aria-label={t("public.main")}>
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-touch lg:min-h-control items-center rounded-control px-3 font-medium hover:bg-brand-soft hover:text-brand-deep",
                    isActive && "bg-brand-soft font-bold text-brand-deep",
                  )
                }
              >
                {t(l.labelKey)}
              </NavLink>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <LanguageSelector className="hidden md:inline-flex" />
            <ThemeToggle className="hidden px-2 text-xs sm:inline-flex sm:px-3 sm:text-sm" />
            <Link to="/login" className="hidden min-h-touch lg:min-h-control items-center rounded-control px-3 font-semibold text-brand sm:inline-flex">
              {t("public.signIn")}
            </Link>
            <Link to="/register" className="inline-flex min-h-touch lg:min-h-control items-center whitespace-nowrap rounded-control bg-brand px-2.5 text-sm font-semibold text-on-brand sm:px-4 sm:text-base">
              {t("public.getStarted")}
            </Link>
            <button
              type="button"
              className="flex min-h-touch lg:min-h-control min-w-touch items-center justify-center rounded-control text-brand-deep lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="public-mobile-nav"
              aria-label={menuOpen ? t("public.closeMenu") : t("public.openMenu")}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
            </button>
          </div>
        </div>
        {menuOpen ? (
          <nav id="public-mobile-nav" aria-label={t("public.main")} className="border-t border-line px-4 py-2 lg:hidden">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-touch lg:min-h-control items-center rounded-control px-2 text-base font-semibold text-ink hover:bg-brand-soft"
              >
                {t(l.labelKey)}
              </Link>
            ))}
            <Link
              to="/login"
              onClick={() => setMenuOpen(false)}
              className="flex min-h-touch lg:min-h-control items-center rounded-control px-2 text-base font-semibold text-brand sm:hidden"
            >
              {t("public.signIn")}
            </Link>
            {/* Below sm the header has no room for the toggle beside the
                brand, so it lives here with its plain Dark/Light label. */}
            <div className="flex min-h-touch lg:min-h-control items-center px-0 py-1 sm:hidden">
              <ThemeToggle className="text-base" />
            </div>
            <div className="flex min-h-touch items-center px-0 py-1 md:hidden">
              <LanguageSelector />
            </div>
          </nav>
        ) : null}
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-4 outline-none sm:px-6 md:py-6">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 text-sm text-muted">
          <span className="flex items-center gap-2 font-semibold text-ink">
            <StoreIcon className="h-5 w-5 text-brand" aria-hidden /> Dastarkhwan
          </span>
          <nav className="flex flex-wrap gap-x-2" aria-label={t("public.footer")}>
            {[...links, { to: "/privacy", labelKey: "public.privacy" as WorkflowKey }, { to: "/terms", labelKey: "public.terms" as WorkflowKey }].map((l) => (
              <Link key={l.to} to={l.to} className="flex min-h-touch items-center rounded-control px-2 hover:text-brand-deep">
                {t(l.labelKey)}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
