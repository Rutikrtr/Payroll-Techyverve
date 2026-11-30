import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Building, Building2, CalendarCheck, CalendarClock, ChevronDown, Database, Download, Globe, FileText, ClipboardCheck, LayoutDashboard, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Settings, MessageSquareText, Users, X, CalendarRange } from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { useLive } from "../lib/live";
import { cx, IconButton, Skeleton } from "./ui";
import { initials } from "../lib/format";
import { hasFeature, type FeatureKey } from "../lib/features";
import { accessKeyFor, canAccess } from "../lib/access";

type Item = { to: string; label: string; icon: ReactNode; end?: boolean; multiOnly?: boolean; features?: FeatureKey[]; group?: "master" };

const adminNav: Item[] = [
  { to: "/admin", label: "Overview", icon: <LayoutDashboard className="size-4" />, end: true },
  { to: "/admin/firms", label: "Firms", icon: <Building2 className="size-4" /> },
];
const hrNav: Item[] = [
  { to: "/app", label: "Dashboard", icon: <LayoutDashboard className="size-4" />, end: true },
  { to: "/app/attendance", label: "Attendance", icon: <CalendarCheck className="size-4" /> },
  { to: "/app/roster", label: "Weekly roster", icon: <CalendarRange className="size-4" />, features: ["roster"] },
  { to: "/app/requests", label: "Leave & claims", icon: <ClipboardCheck className="size-4" />, features: ["leave", "reimbursements"] },
  { to: "/app/monthly", label: "Monthly inputs", icon: <CalendarClock className="size-4" /> },
  { to: "/app/payroll", label: "Payroll & Slips", icon: <FileText className="size-4" /> },
  { to: "/app/downloads", label: "Downloads", icon: <Download className="size-4" /> },
  { to: "/app/ai", label: "AI assistant", icon: <MessageSquareText className="size-4" />, features: ["ai_assistant"] },
  // Master data (grouped in a dropdown)
  { to: "/app/employees", label: "Employees", icon: <Users className="size-4" />, group: "master" },
  { to: "/app/branches", label: "Branches", icon: <Building className="size-4" />, multiOnly: true, group: "master" },
  { to: "/app/settings", label: "Settings", icon: <Settings className="size-4" />, group: "master" },
];

function LogoMark() {
  return (
    <img src="/icons/icon-192.png" alt="" width={32} height={32} className="size-8 shrink-0 rounded-[10px] shadow-[0_0_0_1px_rgba(255,255,255,.12),0_6px_14px_-6px_rgba(0,0,0,.6)]" />
  );
}

export function Logo({ light }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      <div className="leading-none">
        <div className={cx("font-display text-[16px] font-semibold tracking-tight", light ? "text-white" : "text-ink")}>Payverve</div>
      </div>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-56" /><Skeleton className="mt-2 h-4 w-80" />
      <div className="mt-6 grid gap-4 grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[124px]" />)}</div>
      <Skeleton className="mt-4 h-72" />
    </div>
  );
}

const COLLAPSE_KEY = "sidebar-collapsed";
const readCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; } };

/** A limited admin opened a section they don't have. */
function NoSection() {
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <div className="text-[17px] font-medium">No access to this section</div>
      <p className="mt-2 text-[14px] text-ink-3">Your admin login can't use this page. Ask the main admin to give you access.</p>
      <NavLink to="/app" className="mt-5 inline-flex rounded-xl border border-line px-4 py-2 text-[14px] font-medium hover:bg-ink/[.04]">Go to dashboard</NavLink>
    </div>
  );
}

export default function Layout() {
  const { profile, firm, session, signOut } = useAuth();
  const brand = firm?.branding ?? "snmastermind"; // company credit chosen by the super admin for this firm
  const loc = useLocation();
  const [open, setOpen] = useState(false); // mobile drawer
  const [collapsed, setCollapsed] = useState(readCollapsed); // desktop: icons only
  const nav = profile?.role === "superadmin" ? adminNav : hrNav
    .filter((n) => !n.features || n.features.some((k) => hasFeature(firm, k)))
    .filter((n) => n.to === "/app/settings" || canAccess(profile, accessKeyFor(n.to) ?? "")) // limited admin: only their sections (Settings keeps the Account tab)
    .map((n) => (n.multiOnly && !firm?.multi_branch ? { ...n, label: "Office & QR" } : n.to === "/app/requests" ? { ...n, label: hasFeature(firm, "leave") && hasFeature(firm, "reimbursements") ? "Leave & claims" : hasFeature(firm, "leave") ? "Leave requests" : "Expense claims" } : n));

  useEffect(() => { try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* private mode */ } }, [collapsed]);

  // Warm every page chunk after login so later navigation never waits on a download.
  useEffect(() => {
    const t = setTimeout(() => {
      if (profile?.role === "superadmin") { import("../pages/admin/Overview"); import("../pages/admin/Firms"); import("../pages/admin/FirmDetail"); }
      else { import("../pages/hr/Dashboard"); import("../pages/hr/Attendance"); import("../pages/hr/Employees"); import("../pages/hr/Branches"); import("../pages/hr/Payroll"); import("../pages/hr/Settings"); }
    }, 300);
    return () => clearTimeout(t);
  }, [profile?.role]);
  const name = profile?.role === "superadmin" ? (profile.full_name || "Super Admin") : (firm?.name ?? "");

  const master = nav.filter((n) => n.group === "master");
  const masterActive = master.some((n) => loc.pathname.startsWith(n.to));
  const [masterOpen, setMasterOpen] = useState(masterActive);
  useEffect(() => { if (masterActive) setMasterOpen(true); }, [masterActive]);
  // Live count of leave and claims waiting for the admin (leave still with a branch manager isn't counted).
  const [pendingReq, setPendingReq] = useState(0);
  const countPending = useCallback(async () => {
    if (profile?.role !== "hr" || !(hasFeature(firm, "leave") || hasFeature(firm, "reimbursements"))) return;
    const [{ count: a }, { count: b }] = await Promise.all([
      hasFeature(firm, "leave") ? supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending").or("branch_status.is.null,branch_status.eq.approved") : Promise.resolve({ count: 0 }),
      hasFeature(firm, "reimbursements") ? supabase.from("reimbursements").select("id", { count: "exact", head: true }).eq("status", "pending") : Promise.resolve({ count: 0 }),
    ]);
    setPendingReq((a ?? 0) + (b ?? 0));
  }, [profile?.role, firm]);
  useEffect(() => { countPending(); }, [countPending]);
  useLive(["leave_requests", "reimbursements"], countPending, profile?.role === "hr");

  const link = (n: Item, mini: boolean) => (
    <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} title={mini ? n.label : undefined} aria-label={mini ? n.label : undefined}
      className={({ isActive }) => cx(
        "group flex h-9 items-center rounded-lg text-[14px] transition-colors",
        mini ? "justify-center" : "gap-3 px-3",
        isActive ? "nav-active text-white" : "text-white/65 hover:bg-white/[.07] hover:text-white",
      )}>
      <span className="relative">{n.icon}{mini && n.to === "/app/requests" && pendingReq > 0 && <span className="absolute -right-1.5 -top-1.5 size-2 rounded-full bg-amber-400" aria-hidden />}</span>
      {!mini && n.label}
      {!mini && n.to === "/app/requests" && pendingReq > 0 && <span className="num ml-auto rounded-full bg-amber-400/90 px-1.5 text-[11px] font-semibold leading-[18px] text-[#3a0f20]" aria-label={`${pendingReq} waiting`}>{pendingReq}</span>}
    </NavLink>
  );

  /** mini = desktop collapsed rail (icons only). The mobile drawer is always full width. */
  const sidebar = (mini: boolean) => (
    <div className="sidebar-gloss relative flex h-full flex-col text-white">
      <div className={cx("flex h-16 items-center", mini ? "justify-center px-2" : "justify-between px-4")}>
        {mini ? (
          // Collapsed: the T mark turns into an "open" button on hover / focus.
          <button type="button" onClick={() => setCollapsed(false)} aria-label="Open sidebar" title="Open sidebar"
            className="group relative flex size-10 items-center justify-center rounded-lg cursor-pointer hover:bg-white/10">
            <span className="transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0"><LogoMark /></span>
            <PanelLeftOpen className="absolute size-5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          </button>
        ) : (
          <>
            <Logo light />
            <IconButton label="Close sidebar" className="hidden lg:inline-flex text-white/60 hover:bg-white/10 hover:text-white" onClick={() => setCollapsed(true)}><PanelLeftClose className="size-4" /></IconButton>
            <IconButton label="Close menu" className="lg:hidden text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setOpen(false)}><X className="size-4" /></IconButton>
          </>
        )}
      </div>
      <nav className={cx("flex-1 space-y-0.5 overflow-y-auto py-3", mini ? "px-2" : "px-3")} aria-label="Main">
        {nav.filter((n) => !n.group).map((n) => link(n, mini))}
        {master.length > 0 && (mini ? (
          <div className="mt-2 space-y-0.5 border-t border-white/10 pt-2">{master.map((n) => link(n, true))}</div>
        ) : (
          <div>
            <button type="button" onClick={() => setMasterOpen(!masterOpen)} aria-expanded={masterOpen}
              className={cx("flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-[14px] transition-colors",
                masterActive && !masterOpen ? "bg-white/[.08] text-white" : "text-white/65 hover:bg-white/[.07] hover:text-white")}>
              <Database className="size-4" />Master data
              <ChevronDown className={cx("ml-auto size-4 transition-transform duration-200", masterOpen && "rotate-180")} />
            </button>
            <div className={cx("grid transition-[grid-template-rows] duration-200", masterOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
              <div className="overflow-hidden">
                <div className="ml-[20px] mt-0.5 space-y-0.5 border-l border-white/10 pl-2.5">{master.map((n) => link(n, false))}</div>
              </div>
            </div>
          </div>
        ))}
      </nav>
      {!mini && brand !== "none" && (
        <div className="mx-3 mb-3 rounded-lg border-[0.5px] border-white/25 px-2.5 py-2">
          {brand === "techyverve" ? <>
            <div className="text-[11.5px] font-medium text-white">Techyverve Payroll</div>
            <div className="text-[10px] leading-snug text-white/50">By SN Mastermind Software Private Limited</div>
          </> : <>
            <div className="text-[10px] text-white/50">Powered by</div>
            <div className="text-[11.5px] font-medium leading-snug text-white">SN Mastermind Software Pvt Ltd</div>
          </>}
          <div className="mt-1.5 space-y-1 text-[11px]">
            {brand === "techyverve" && <a href="https://www.techyverve.in" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-white/70 transition-colors hover:text-white"><Globe className="size-3 text-white/40" />www.techyverve.in</a>}
            <a href="https://www.snmastermind.co.in/" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-white/70 transition-colors hover:text-white"><Globe className="size-3 text-white/40" />www.snmastermind.co.in</a>
          </div>
        </div>
      )}
      {/* Firm admins sign out from Settings → Account; the super admin (no Settings page) keeps it here. */}
      {profile?.role === "superadmin" && <div className={cx("border-t border-white/10", mini ? "p-2" : "p-3")}>
        {mini ? (
          <div className="flex flex-col items-center gap-2">
            <div title={session?.user.email ?? ""} className="flex size-9 items-center justify-center rounded-full bg-wine-500/30 text-[13px] font-semibold text-wine-200">{initials(name || "U")}</div>
            <IconButton label="Sign out" className="text-white/60 hover:bg-white/10 hover:text-white" onClick={signOut}><LogOut className="size-4" /></IconButton>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-wine-500/30 text-[13px] font-semibold text-wine-200">{initials(name || "U")}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{profile?.role === "superadmin" ? name : "HR Manager"}</div>
              <div className="truncate text-[12px] text-white/50">{session?.user.email}</div>
            </div>
            <IconButton label="Sign out" className="text-white/60 hover:bg-white/10 hover:text-white" onClick={signOut}><LogOut className="size-4" /></IconButton>
          </div>
        )}
      </div>}
    </div>
  );

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <aside className={cx("no-print fixed inset-y-0 left-0 z-30 hidden overflow-hidden transition-[width] duration-200 lg:block", collapsed ? "w-[72px]" : "w-64")}>{sidebar(collapsed)}</aside>
      {open && (
        <div className="no-print fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/50 backdrop-blur-[2px]" onClick={() => setOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 w-72 animate-pop">{sidebar(false)}</aside>
        </div>
      )}
      <div className={cx("transition-[padding] duration-200", collapsed ? "lg:pl-[72px]" : "lg:pl-64")}>
        <div className="wco-bar no-print" aria-hidden />
        <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-canvas/75 px-4 backdrop-blur-md lg:hidden">
          <IconButton label="Open menu" onClick={() => setOpen(true)}><Menu className="size-5" /></IconButton>
          <Logo />
        </header>
        <main id="main" className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          <Suspense fallback={<PageSkeleton />}><div key={loc.pathname} className="page-in">{(() => { const k = accessKeyFor(loc.pathname); return k && k !== "settings" && !canAccess(profile, k) ? <NoSection /> : <Outlet />; })()}</div></Suspense>
        </main>
      </div>
    </div>
  );
}
