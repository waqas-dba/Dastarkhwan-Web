import { useQuery } from "@tanstack/react-query";
import { Input, Select } from "@/components/ui/input";
import { useCurrentTenant } from "@/lib/auth/useSession";
import { teamApi } from "@/features/team/api";

/**
 * Pick a team member by name from the team list (GET /tenants/{id}/members)
 * instead of typing a raw user ID. The member list carries user IDs only,
 * so options show the ID — the same identifier the Team page shows.
 * Graceful fallback: if the team list cannot load (or there is no tenant
 * context), a plain ID box is shown so the action is never blocked.
 */
export function TeamMemberPicker({
  id,
  value,
  onChange,
  nobodyLabel,
  disabled,
}: {
  id: string;
  /** Selected user ID; "" means nobody. */
  value: string;
  onChange: (userId: string) => void;
  /** Label for the empty choice, e.g. "No rider" / "No waiter". */
  nobodyLabel: string;
  disabled?: boolean;
}) {
  const tenant = useCurrentTenant();
  const tenantId = tenant?.tenantId ?? "";
  const members = useQuery({
    queryKey: ["tenants", tenantId, "members"],
    queryFn: () => teamApi.members(tenantId),
    enabled: !!tenantId,
  });

  if (!tenantId || members.isError) {
    return (
      <Input
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Team member ID"
      />
    );
  }
  if (members.isLoading) {
    return (
      <Select id={id} disabled value="">
        <option value="">Loading your team…</option>
      </Select>
    );
  }
  const items = members.data?.items ?? [];
  const known = items.some((m) => m.userId === value);
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{nobodyLabel}</option>
      {value && !known ? <option value={value}>{value} (current)</option> : null}
      {items.map((m) => (
        <option key={m.userId} value={m.userId}>
          {m.userId}
          {m.isOwner ? " — owner" : ""}
        </option>
      ))}
    </Select>
  );
}
