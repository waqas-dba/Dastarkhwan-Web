/**
 * Single-branch convergence (J-05): ONE shared predicate so daily-work
 * screens cannot drift back to four different branch-selector rules.
 * A selector is shown only when there is a real choice (>1 branch the
 * person can work in); at one branch the scope line names that branch
 * and "All branches" words never appear. Count keys off branches that
 * exist/are authorized, never the plan limit — an over-limit shop keeps
 * its multi-branch controls.
 */
export interface BranchOption {
  id: string;
  name: string;
}

export function showBranchSelector(branchCount: number): boolean {
  return branchCount > 1;
}

/** Scope-line words: selected branch, else the only branch, else all. */
export function branchScopeName(
  options: readonly BranchOption[],
  selectedId: string | null | undefined,
): string {
  const selected = options.find((b) => b.id === selectedId);
  if (selected) return selected.name;
  if (options.length === 1) return options[0]!.name;
  return "All branches";
}

export function branchScopeLine(
  prefix: string,
  options: readonly BranchOption[],
  selectedId: string | null | undefined,
): string {
  return `${prefix}: ${branchScopeName(options, selectedId)}`;
}

/**
 * Resolve a ?branchId= URL param against the branches that actually
 * exist/are authorized. A stale param (deleted branch, another
 * shop's link, an old bookmark) must never filter a screen to a
 * ghost branch while the scope line names a real one:
 * - exactly one branch → that branch, whatever the param says;
 * - param names a known branch → the param;
 * - branches known and param names none of them → null (no branch
 *   filter / whole business, and the caller replaces the URL);
 * - branches not loaded yet (empty options) → the param unchanged,
 *   because it cannot be judged yet.
 */
export function resolveBranchIdParam(
  paramId: string | null | undefined,
  options: readonly BranchOption[],
): string | null {
  if (options.length === 1) return options[0]!.id;
  if (!paramId) return null;
  if (options.length === 0) return paramId;
  return options.some((b) => b.id === paramId) ? paramId : null;
}
