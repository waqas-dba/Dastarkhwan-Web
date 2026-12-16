import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { Field } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listTenants, listUsers, type PlatformUserDto, type TenantDto } from "./api";

/**
 * Search-and-pick controls for platform jobs that used to ask for a raw
 * GUID (create-tenant owner, erasure tenant, member/role assignment).
 * Identity is chosen from real server results and echoed back in full —
 * name plus the facts that distinguish it — before anything is done.
 * Search runs on the server (users: identity.users.read; tenants:
 * tenants.platform); callers gate rendering on those permissions and
 * explain honestly when the role cannot search.
 */

const RESULT_LIMIT = 10;

function PickerShell({
  label,
  htmlFor,
  optional,
  helper,
  search,
  onSearch,
  placeholder,
  children,
}: {
  label: string;
  htmlFor: string;
  optional?: boolean;
  helper?: string;
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  children: React.ReactNode;
}) {
  return (
    <Field label={label} htmlFor={htmlFor} optional={optional} helper={helper}>
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <Input
          id={htmlFor}
          className="ps-9"
          placeholder={placeholder}
          autoComplete="off"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </div>
      {children}
    </Field>
  );
}

function ResultList({
  searching,
  isLoading,
  isError,
  onRetry,
  total,
  noun,
  children,
}: {
  searching: boolean;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  total: number;
  noun: string;
  children: React.ReactNode;
}) {
  if (!searching) return null;
  if (isLoading) return <Skeleton className="mt-2 h-16 w-full" />;
  if (isError)
    return (
      <p className="mt-2 text-sm text-danger" role="alert">
        Search could not be loaded.{" "}
        <button type="button" className="font-semibold underline" onClick={onRetry}>
          Try again
        </button>
      </p>
    );
  if (total === 0)
    return (
      <p className="mt-2 text-sm text-muted" role="status">
        No {noun} match that search. Check the spelling, or search by a different detail.
      </p>
    );
  return (
    <div className="mt-2">
      <ul className="divide-y divide-line/70 rounded-card border border-line bg-surface">{children}</ul>
      <p className="mt-1 text-xs text-muted" role="status">
        {total > RESULT_LIMIT
          ? `Showing the first ${RESULT_LIMIT} of ${total} matches — type more to narrow it down.`
          : `${total} match${total === 1 ? "" : "es"}.`}
      </p>
    </div>
  );
}

export function userLabel(user: PlatformUserDto): string {
  return user.displayName?.trim() || user.email;
}

export function UserPicker({
  idPrefix,
  label,
  optional,
  helper,
  value,
  onChange,
}: {
  idPrefix: string;
  label: string;
  optional?: boolean;
  helper?: string;
  value: PlatformUserDto | null;
  onChange: (user: PlatformUserDto | null) => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim();
  const results = useQuery({
    queryKey: ["platform", "users", "picker", query],
    queryFn: () => listUsers({ search: query, page: 1, pageSize: RESULT_LIMIT }),
    enabled: query.length >= 2 && !value,
  });
  if (value) {
    return (
      <Field label={label} htmlFor={`${idPrefix}-selected`} optional={optional} helper={helper}>
        <div
          id={`${idPrefix}-selected`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-brand/50 bg-brand-soft/50 px-3 py-2"
          role="status"
        >
          <span className="min-w-0 text-sm">
            <span className="font-semibold text-ink">{userLabel(value)}</span>
            <span className="block break-all text-muted">
              {value.email}
              {value.mobile ? ` · ${value.mobile}` : ""} ·{" "}
              {value.isActive ? "Active account" : "Deactivated account"}
              {value.isPlatformMember ? " · platform staff" : ""}
            </span>
            <span className="block break-all font-mono text-xs text-muted">{value.id}</span>
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => onChange(null)}>
            <X className="h-4 w-4" aria-hidden /> Change
          </Button>
        </div>
      </Field>
    );
  }
  return (
    <PickerShell
      label={label}
      htmlFor={`${idPrefix}-search`}
      optional={optional}
      helper={helper ?? "Type at least 2 letters of their name, email or mobile, then pick the person."}
      search={search}
      onSearch={setSearch}
      placeholder="Search by name, email or mobile"
    >
      <ResultList
        searching={query.length >= 2}
        isLoading={results.isLoading}
        isError={results.isError}
        onRetry={() => void results.refetch()}
        total={results.data?.totalCount ?? 0}
        noun="users"
      >
        {(results.data?.items ?? []).map((u) => (
          <li key={u.id}>
            <button
              type="button"
              className="flex min-h-touch sm:min-h-[38px] w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-start hover:bg-brand-soft/50"
              onClick={() => onChange(u)}
            >
              <span className="min-w-0 text-sm">
                <span className="font-medium text-ink">{userLabel(u)}</span>
                <span className="block break-all text-muted">
                  {u.email}
                  {u.mobile ? ` · ${u.mobile}` : ""}
                </span>
              </span>
              <span className="flex gap-1">
                {u.isPlatformMember ? <Badge tone="brand">Platform staff</Badge> : null}
                {u.isActive ? (
                  <Badge tone="success">Active</Badge>
                ) : (
                  <Badge tone="danger">Deactivated</Badge>
                )}
              </span>
            </button>
          </li>
        ))}
      </ResultList>
    </PickerShell>
  );
}

export function TenantPicker({
  idPrefix,
  label,
  optional,
  helper,
  value,
  onChange,
}: {
  idPrefix: string;
  label: string;
  optional?: boolean;
  helper?: string;
  value: TenantDto | null;
  onChange: (tenant: TenantDto | null) => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim();
  const results = useQuery({
    queryKey: ["platform", "tenants", "picker", query],
    queryFn: () => listTenants({ search: query, page: 1, pageSize: RESULT_LIMIT }),
    enabled: query.length >= 2 && !value,
  });
  if (value) {
    return (
      <Field label={label} htmlFor={`${idPrefix}-selected`} optional={optional} helper={helper}>
        <div
          id={`${idPrefix}-selected`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-brand/50 bg-brand-soft/50 px-3 py-2"
          role="status"
        >
          <span className="min-w-0 text-sm">
            <span className="font-semibold text-ink">{value.name}</span>{" "}
            <Badge tone={value.status === "Active" ? "success" : "warning"}>{value.status}</Badge>
            <span className="block text-muted">
              Joined {formatDate(value.createdAt)}
              {value.statusReason ? ` · ${value.statusReason}` : ""}
            </span>
            <span className="block break-all font-mono text-xs text-muted">{value.id}</span>
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => onChange(null)}>
            <X className="h-4 w-4" aria-hidden /> Change
          </Button>
        </div>
      </Field>
    );
  }
  return (
    <PickerShell
      label={label}
      htmlFor={`${idPrefix}-search`}
      optional={optional}
      helper={helper ?? "Type at least 2 letters of the business name, then pick the business."}
      search={search}
      onSearch={setSearch}
      placeholder="Search by business name"
    >
      <ResultList
        searching={query.length >= 2}
        isLoading={results.isLoading}
        isError={results.isError}
        onRetry={() => void results.refetch()}
        total={results.data?.totalCount ?? 0}
        noun="businesses"
      >
        {(results.data?.items ?? []).map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="flex min-h-touch sm:min-h-[38px] w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-start hover:bg-brand-soft/50"
              onClick={() => onChange(t)}
            >
              <span className="min-w-0 text-sm">
                <span className="font-medium text-ink">{t.name}</span>
                <span className="block text-muted">
                  Joined {formatDate(t.createdAt)}
                  {t.statusReason ? ` · ${t.statusReason}` : ""}
                </span>
              </span>
              <Badge tone={t.status === "Active" ? "success" : "warning"}>{t.status}</Badge>
            </button>
          </li>
        ))}
      </ResultList>
    </PickerShell>
  );
}
