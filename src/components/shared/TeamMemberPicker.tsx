import { useQuery } from "@tanstack/react-query";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { PERM } from "@/lib/permissions";
import { teamApi } from "@/features/team/api";
import { memberLabel } from "@/features/team/model";

/**
 * Pick a team member by name from the team list (GET /tenants/{id}/members)
 * instead of typing a raw user ID. The member list carries display names
 * since D-146A; a person with no name falls back to their email, then the
 * honest person label.
 * The signed-in person is always offered as "Me" — a waiter opening a
 * table assigns themselves, and waiters cannot read the member list,
 * so without this they faced a raw account-number box for their own
 * name. The member list is only requested with tenants.members.read
 * (whole-business) — asking without it only earned a 403; branch staff
 * (access.assignments.read in the selected branch) is the fallback for
 * branch managers and other branch jobs. When neither list can load,
 * the picker still offers nobody + Me instead of blocking the action.
 */
export function TeamMemberPicker({
  id,
  value,
  onChange,
  nobodyLabel,
  disabled,
  branchId,
}: {
  id: string;
  /** Selected user ID; "" means nobody. */
  value: string;
  onChange: (userId: string) => void;
  /** Label for the empty choice, e.g. "No rider" / "No waiter". */
  nobodyLabel: string;
  disabled?: boolean;
  /** Override branch scope (e.g. Delivery/Tables row under "All branches"). */
  branchId?: string | null;
}) {
  const tenant = useCurrentTenant();
  const { user } = useTenantSession();
  const { canTenant, canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const tenantId = tenant?.tenantId ?? "";
  const canReadMembers = canTenant(PERM.tenantsMembersRead);
  const members = useQuery({
    queryKey: ["tenants", tenantId, "members"],
    queryFn: () => teamApi.members(tenantId),
    enabled: !!tenantId && canReadMembers,
    retry: false,
  });
  // Working in a branch: offer the people who work at that branch first
  // (branch staff), not the whole business list.
  const selectedBranchId = branchId ?? branchCtx.selectedBranchId;
  const branchStaff = useQuery({
    queryKey: ["access", "branch-staff", selectedBranchId ?? ""],
    queryFn: () => teamApi.branchStaff(selectedBranchId as string),
    enabled: !!selectedBranchId && canInBranch(PERM.accessAssignmentsRead, selectedBranchId),
    retry: false,
  });

  const items =
    branchStaff.isSuccess && branchStaff.data.length > 0
      ? branchStaff.data.map((person) => ({
          userId: person.userId,
          displayName: person.displayName,
          email: person.email,
          isOwner: person.isTenantOwner,
        }))
      : members.isError
        ? []
        : (members.data?.items ?? []);
  const known = items.some((m) => m.userId === value) || value === user?.id;
  // §17: staff lists can be long — searchable picker, same values.
  return (
    <SearchableSelect
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      loading={members.isLoading && !!tenantId}
      placeholder="Search a name"
      emptyText="No person found."
      options={[
        { value: "", label: nobodyLabel },
        ...(user
          ? [{ value: user.id, label: `Me${user.displayName ? ` (${user.displayName})` : ""}` }]
          : []),
        ...(value && !known ? [{ value, label: `${value} (current)` }] : []),
        ...items
          .filter((m) => m.userId !== user?.id)
          .map((m) => ({
            value: m.userId,
            label: `${memberLabel(m)}${m.isOwner ? " — owner" : ""}`,
          })),
      ]}
    />
  );
}
