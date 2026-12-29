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
}: {
  pathname: string;
  handleGroup?: string;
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
    segments.push({
      key: ancestor.to,
      node: (
        <Link
          to={ancestor.to}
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
