/** Visibility-aware polling (G-12): background tabs on low-end phones
 *  must not keep fetching. TanStack also pauses unfocused intervals by
 *  default; this makes the rule explicit and shared. */
export function visibleRefetchInterval(ms: number): () => number | false {
  return () => (typeof document !== "undefined" && document.hidden ? false : ms);
}
