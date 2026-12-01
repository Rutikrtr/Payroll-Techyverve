/** Branches in serial order: by branch number/code (1, 2, 3 … 10, 11), then by name. Branches without a code go last. */
export function sortBranches<T extends { name: string; code?: string | null }>(list: T[] | null | undefined): T[] {
  return [...(list ?? [])].sort((a, b) => {
    const ca = (a.code ?? "").trim(), cb = (b.code ?? "").trim();
    if (ca && !cb) return -1;
    if (!ca && cb) return 1;
    const c = ca.localeCompare(cb, undefined, { numeric: true, sensitivity: "base" });
    return c || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
}
