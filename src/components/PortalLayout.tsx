import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { CalendarCheck, CalendarDays, ClipboardList, FileText, House, LogOut, Moon, ScanLine, Sun } from "lucide-react";
import { useAuth } from "../lib/auth";
import { hasFeature } from "../lib/features";
import { useApplyTheme, useTheme } from "../lib/theme";
import { initials } from "../lib/format";
import { Logo } from "./Layout";
import { cx, IconButton } from "./ui";

/** Employee bottom bar (phones): a floating pill like a native app, with Scan in the middle. */
function EmployeeTabBar() {
  const loc = useLocation();
  const { firm } = useAuth();
  const tab = loc.pathname === "/scan" ? "scan" : new URLSearchParams(loc.search).get("tab") ?? "today";
  const requestsOn = hasFeature(firm, "leave") || hasFeature(firm, "reimbursements");
  const item = (to: string, key: string, label: string, icon: ReactNode) => {
    const on = tab === key;
    return (
      <Link to={to} replace aria-label={label} aria-current={on ? "page" : undefined}
        className="flex flex-1 flex-col items-center justify-center gap-0.5">
        <span className={cx("flex h-10 w-12 items-center justify-center rounded-full transition-colors duration-200",
          on ? "bg-wine-700/15 text-wine-700" : "text-ink-3 active:scale-95")}>{icon}</span>
        <span className={cx("text-[11px] font-medium leading-none transition-colors", on ? "text-ink" : "text-ink-4")}>{label}</span>
      </Link>
    );
  };
  return (
    <nav aria-label="App" className="no-print fixed inset-x-0 bottom-0 z-30 px-3 sm:hidden" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}>
      <div className="mx-auto flex h-[68px] max-w-md items-center rounded-full bg-[rgb(var(--surface)/.92)] px-2 shadow-[0_10px_30px_-14px_rgba(0,0,0,.35),0_0_0_1px_rgb(var(--line))] backdrop-blur-xl">
        {item("/me?tab=today", "today", "Home", <House className="size-[21px]" />)}
        {item("/me?tab=attendance", "attendance", "Attendance", <CalendarCheck className="size-[21px]" />)}
        <Link to="/scan" aria-label="Scan QR to check in or out" aria-current={tab === "scan" ? "page" : undefined} className="flex flex-1 items-center justify-center">
          <span className="-mt-9 flex size-[60px] items-center justify-center rounded-full bg-wine-700 text-white ring-[5px] ring-canvas shadow-[0_6px_16px_-8px_rgba(0,0,0,.35)] transition-transform active:scale-95">
            <ScanLine className="size-6" />
          </span>
        </Link>
        {requestsOn
          ? item("/me?tab=requests", "requests", "Leave", <ClipboardList className="size-[21px]" />)
          : item("/me?tab=holidays", "holidays", "Holidays", <CalendarDays className="size-[21px]" />)}
        {item("/me?tab=payslips", "payslips", "Payslips", <FileText className="size-[21px]" />)}
      </div>
    </nav>
  );
}

function EmployeeHeader({ subtitle }: { subtitle: string }) {
  const { firm, profile } = useAuth();
  const { theme, toggle } = useTheme();
  const name = profile?.full_name || subtitle;
  return (
    <><div className="wco-bar no-print" aria-hidden /><header className="no-print sticky top-0 z-20 hidden bg-canvas/80 backdrop-blur-xl sm:block" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <div className="hidden sm:block"><Logo /></div>
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-wine-700 text-[14px] font-semibold text-white ring-2 ring-wine-700/30 sm:hidden" aria-hidden>
          {initials(name || "E")}
        </div>
        <div className="hidden min-w-0 sm:ml-2 sm:block sm:border-l sm:border-line sm:pl-3">
          <div className="truncate text-[15px] font-semibold leading-tight">{firm?.name}</div>
          <div className="hidden truncate text-[12px] text-ink-3 sm:block">{subtitle}</div>
        </div>
        <button type="button" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          className="ml-auto flex size-10 cursor-pointer items-center justify-center rounded-full text-ink-2 ring-1 ring-line transition-colors hover:text-ink active:scale-95">
          {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
        </button>
      </div>
    </header></>
  );
}

/** Slim top-bar shell for branch kiosks and employees (no admin sidebar). */
export default function PortalLayout({ subtitle, children }: { subtitle: string; children: ReactNode }) {
  const { firm, profile, signOut } = useAuth();
  const employee = profile?.role === "employee";
  return employee ? <EmployeeShell subtitle={subtitle}>{children}</EmployeeShell> : (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Logo />
          <div className="ml-2 hidden min-w-0 border-l border-line pl-3 sm:block">
            <div className="truncate text-[13px] font-medium">{firm?.name}</div>
            <div className="truncate text-[12px] text-ink-3">{subtitle}</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {/* No sign-out button on the branch screen: tapping the login ID opens sign-out (asks the password if set). */}
            <button type="button" onClick={signOut} title="Sign out" className="rounded px-1 font-mono text-[12px] text-ink-3 hover:text-ink">{profile?.login_id}</button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-4 sm:px-6 lg:py-8">{children}</main>
    </div>
  );
}

/** Employee app: no top bar on phones (pages start with their own heading), floating nav. */
function EmployeeShell({ subtitle, children }: { subtitle: string; children: ReactNode }) {
  useApplyTheme();
  return (
    <div className="min-h-[100dvh]">
      <EmployeeHeader subtitle={subtitle} />
      <main id="main" className="mx-auto max-w-6xl px-4 pb-32 sm:px-6 sm:pb-8 sm:pt-4 lg:pt-8" style={{ paddingTop: "max(20px, calc(env(safe-area-inset-top) + 16px))" }}>{children}</main>
      <EmployeeTabBar />
    </div>
  );
}
