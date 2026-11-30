import type { Profile } from "./types";

/** Sections an admin can be given. An admin with no list (null) has full access, like the main admin. */
export const ACCESS = [
  { key: "attendance", label: "Attendance", path: "/app/attendance" },
  { key: "roster", label: "Weekly roster", path: "/app/roster" },
  { key: "requests", label: "Leave & claims", path: "/app/requests" },
  { key: "monthly", label: "Monthly inputs", path: "/app/monthly" },
  { key: "payroll", label: "Payroll & slips", path: "/app/payroll" },
  { key: "downloads", label: "Downloads", path: "/app/downloads" },
  { key: "ai", label: "AI assistant", path: "/app/ai" },
  { key: "employees", label: "Employees", path: "/app/employees" },
  { key: "branches", label: "Branches / Office & QR", path: "/app/branches" },
  { key: "settings", label: "Settings", path: "/app/settings" },
] as const;
export type AccessKey = (typeof ACCESS)[number]["key"];

/** Can this login use a section? Everyone except a limited admin can. */
export function canAccess(p: Pick<Profile, "role" | "access"> | null | undefined, key: string) {
  if (!p || p.role !== "hr" || !p.access) return true;
  return p.access.includes(key);
}

/** The section a page belongs to (null = always allowed, e.g. the dashboard). */
export function accessKeyFor(path: string): string | null {
  const hit = ACCESS.find((a) => path === a.path || path.startsWith(a.path + "/"));
  return hit?.key ?? null;
}

/** Short summary for lists: "Full access" or "Attendance, Leave & claims". */
export function accessSummary(list: string[] | null | undefined) {
  if (!list) return "Full access";
  if (!list.length) return "Dashboard only";
  return ACCESS.filter((a) => list.includes(a.key)).map((a) => a.label).join(", ");
}
