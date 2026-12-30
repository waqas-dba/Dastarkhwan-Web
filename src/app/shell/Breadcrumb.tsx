import { Fragment } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { breadcrumbFor } from "../nav";
import { useT } from "@/lib/messages/messages";
import { commonMessages } from "@/lib/messages/common";

/**
 * Breadcrumb from the nav model / route handle. Top-level screens show
 * only their group (the page H1 already carries the title — never
 * duplicated; Customers/Settings, whose group IS the title, show no
 * breadcrumb); detail screens show Group › Ancestors › Detail, with
 * ancestors as links (receipt nests under its order). Ancestor links
 * keep a ≥44px touch target for the phone parent link (F-6).
 * Renders nothing for unknown paths.
 */
export function Breadcrumb({
  pathname,
  handleGroup,
  origin,
  parentOrigin,
}: {
  pathname: string;
  handleGroup?: string;
  /** NAV: exact screen the person came from; the matching ancestor
   *  link returns there (filters/branch/scroll) instead of the bare
   *  parent. Direct entry has no origin and uses the parent. */
  origin?: { to: string; label: string; scrollY?: number } | null;
  /** The origin's own origin (receipt -> order -> queue): the
   *  earlier ancestor link returns there, and following the origin
   *  ancestor re-arms it so that screen's Back keeps the chain. */
  parentOrigin?: { to: string; label: string; scrollY?: number } | null;
}) {
  const t = useT(commonMessages);
  const crumb = breadcrumbFor(pathname);
  if (!crumb) return null;
  // A group the nav model suppressed (it repeats the title/parent)
  // must not come back through the route handle.
  const group = crumb.group ? (handleGroup ?? crumb.group) : null;
  const segments: { key: string; node: React.ReactNode }[] = [];
  if (group) {
    segments.push({
      key: "group",
      node: <span className="shrink-0 font-medium">{group}</span>,
    });
  }
  for (const ancestor of crumb.ancestors) {
    const matches = <T extends { to: string }>(o?: T | null): T | null =>
      o && o.to.split("?")[0] === ancestor.to ? o : null;
    const useOrigin = matches(origin) ?? matches(parentOrigin);
    // Following the origin ancestor (Order on a receipt, table bill
    // on a session) must re-arm the grandparent, or that screen's
    // Back drops to the bare parent and loses queue filters/scroll.
    const rearm =
      useOrigin && useOrigin === origin && parentOrigin
        ? { origin: parentOrigin }
        : {};
    segments.push({
      key: ancestor.to,
      node: (
        <Link
          to={useOrigin ? useOrigin.to : ancestor.to}
          state={
            useOrigin
              ? {
                  ...(useOrigin.scrollY !== undefined
                    ? { restoreScroll: useOrigin.scrollY }
                    : {}),
                  ...rearm,
                }
              : undefined
          }
          className="inline-flex min-h-touch min-w-0 items-center truncate font-semibold text-brand hover:underline"
        >
          {ancestor.label}
        </Link>
      ),
    });
  }
  if (crumb.current) {
    segments.push({
      key: "current",
      node: (
        <span aria-current="page" className="truncate">
          {crumb.current}
        </span>
      ),
    });
  }
  if (segments.length === 0) return null;
  return (
    <nav aria-label={t("shell.breadcrumb")} className="flex min-w-0 items-center gap-1 text-sm text-muted">
      {segments.map((segment, idx) => (
        <Fragment key={segment.key}>
          {idx > 0 ? <ChevronRight className="h-4 w-4 shrink-0" aria-hidden /> : null}
          {segment.node}
        </Fragment>
      ))}
    </nav>
  );
}
