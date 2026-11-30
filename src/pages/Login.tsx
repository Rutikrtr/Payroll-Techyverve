import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { ArrowRight, CalendarCheck, Eye, EyeOff, FileText, ShieldCheck } from "lucide-react";
import { codeLogin, loginEmail, supabase } from "../lib/supabase";
import { isStandalone } from "../lib/install";
import { HOME, useAuth } from "../lib/auth";
import { Button, cx, Field } from "../components/ui";
import { Logo } from "../components/Layout";

export default function Login() {
  const { session, profile, loading } = useAuth();
  const [setup, setSetup] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Why we came back to sign-in (session ended, account not set up, workspace suspended).
  const [why] = useState(() => { try { return sessionStorage.getItem("signin-why"); } catch { return null; } });
  useEffect(() => { try { sessionStorage.removeItem("signin-why"); } catch { /* private mode */ } }, []);
  const WHY: Record<string, { t: string; d: string }> = {
    expired: { t: "You were signed out", d: "This login was opened on another device, or the session ended. An admin login works on one device at a time. If this wasn't you, contact your super admin." },
    "no-profile": { t: "This login isn't set up yet", d: "The account exists but isn't linked to a firm. Contact your super admin (SN Mastermind support, www.snmastermind.co.in)." },
    suspended: { t: "Workspace paused", d: "Your firm's workspace is currently paused. Contact SN Mastermind support at www.snmastermind.co.in to restore access." },
  };

  const [params] = useSearchParams();
  const next = params.get("next");
  // Installed app / shared employee link opens straight on the employee code sign-in.
  const standalone = typeof window !== "undefined" && isStandalone();
  const [mode, setMode] = useState<"employee" | "admin">(params.get("as") === "employee" || standalone ? "employee" : "admin");
  const [code, setCode] = useState("");

  useEffect(() => { supabase.rpc("setup_required").then(({ data }) => setSetup(!!data)); }, []);

  // Only follow ?next= to an in-app path: one leading "/", then no "/" or "\" (browsers treat "/\x" and "//x"
  // as another site), no backslashes or control characters anywhere.
  const safeNext = next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : null;
  if (!loading && session && profile) return <Navigate to={safeNext ?? HOME[profile.role]} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(""); setNotice("");
    if (setup) {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name } } });
      if (error) setError(error.message);
      else if (!data.session) setNotice("Super admin created. Check your inbox to confirm the email, then sign in.");
      setSetup(false);
    } else if (mode === "employee") {
      try { await codeLogin(email, code); }
      catch (err) { setError((err as Error).message); }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(email), password });
      if (error) setError(error.message === "Invalid login credentials" ? "Login ID / email or password is incorrect." : error.message);
      else await supabase.rpc("claim_single_session").then(() => undefined, () => undefined); // admin: one device at a time
    }
    setBusy(false);
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <section className="relative hidden overflow-hidden bg-[#3a0f20] p-12 text-white lg:flex lg:flex-col">
        <Logo light />
        <div className="relative mt-auto max-w-lg">
          <h1 className="font-display text-[48px] font-medium leading-[1.05] tracking-[-0.04em] text-white">
            From the attendance register<br />to every payslip
          </h1>
          <p className="mt-4 text-[16px] text-white/60">Daily attendance, PF, PT and monthly allowances become a salary sheet and payslips for every branch</p>
          <div className="mt-10 max-w-sm rounded-xl bg-[#fbfaf8] p-5 text-[#1c181a] shadow-[0_24px_48px_-24px_rgba(0,0,0,.6)]" aria-hidden>
            <div className="flex items-baseline justify-between border-b-2 border-wine-700 pb-3">
              <div><div className="text-[14px] font-medium">Payslip</div><div className="text-[12px] text-[#706a6c]">Ramesh Pawar · Shirur branch</div></div>
              <div className="text-[12px] text-[#706a6c]">October 2026</div>
            </div>
            <div className="num mt-3 space-y-1.5 font-mono text-[12px]">
              {[["Basic", "18,400.00"], ["Dearness allowance", "6,250.00"], ["Travel allowance", "1,320.00"], ["Provident fund", "−2,208.00"], ["Professional tax", "−200.00"]].map(([k, v]) => (
                <div key={k} className="flex justify-between"><span className="font-sans text-[#464043]">{k}</span><span>{v}</span></div>
              ))}
            </div>
            <div className="mt-3 flex items-baseline justify-between border-t border-dashed border-[#d9d4d1] pt-3">
              <span className="text-[13px] text-[#706a6c]">Net pay</span><span className="num font-mono text-[20px] font-medium text-wine-700">₹ 23,562.00</span>
            </div>
          </div>
        </div>
      </section>

      {/* Form */}
      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-[400px]">
          <div className="lg:hidden mb-10"><Logo /></div>
          <h2 className="text-[28px] font-medium tracking-[-0.02em]">{setup ? "Set up your platform" : "Sign in to Payverve"}</h2>
          <p className="mt-1.5 text-ink-3">
            {setup ? "Create the super admin account. You'll use it to onboard firms."
              : mode === "employee" ? "Enter your login ID and the one-time code from your admin. You stay signed in on this phone."
              : "Sign in with your admin email, or your branch login ID and password."}
          </p>
          {!setup && setup !== null && (
            <div role="tablist" aria-label="Sign in as" className="mt-6 grid grid-cols-2 rounded-xl bg-ink/[.05] p-1">
              {([["employee", "Employee"], ["admin", "Admin / Branch"]] as const).map(([m, label]) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(""); }}
                  className={cx("h-9 rounded-lg text-[14px] font-medium transition-colors cursor-pointer", mode === m ? "bg-white text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>
                  {label}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={submit} className="mt-8 space-y-4" noValidate={false}>
            {setup && (
              <Field label="Full name">
                <input className="input" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
            )}
            <Field label={setup ? "Email" : mode === "employee" ? "Login ID" : "Email or branch login ID"}>
              <input className="input" type={setup ? "email" : "text"} required value={email} onChange={(e) => setEmail(e.target.value)}
                autoComplete="username" autoCapitalize="none" spellCheck={false}
                placeholder={setup ? "you@company.com" : mode === "employee" ? "yourfirm-emp001" : "hr@yourfirm.com or yourfirm-branch"} />
            </Field>
            {!setup && mode === "employee" ? (
              <Field label="One-time code" hint="6 digits, valid for 15 minutes. Ask your admin for a new one if it expired.">
                <input className="input num text-center font-display text-[22px] tracking-[0.5em]" required inputMode="numeric" autoComplete="one-time-code"
                  pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} placeholder="••••••" />
              </Field>
            ) : (
            <Field label="Password" hint={setup ? "At least 8 characters." : undefined}>
              <div className="relative">
                <input className="input pr-11" type={show ? "text" : "password"} required minLength={setup ? 8 : undefined} value={password}
                  onChange={(e) => setPassword(e.target.value)} autoComplete={setup ? "new-password" : "current-password"} />
                <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-md text-ink-3 hover:text-ink cursor-pointer">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            )}
            {why && WHY[why] && !error && <div role="status" className="rounded-lg bg-amber-50 px-3 py-2.5 text-[13px] text-amber-800 ring-1 ring-amber-200"><div className="font-medium">{WHY[why].t}</div><div className="mt-0.5">{WHY[why].d}</div></div>}
            {error && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2.5 text-[13px] text-rose-700 ring-1 ring-rose-200">{error}</div>}
            {notice && <div role="status" className="rounded-lg bg-emerald-50 px-3 py-2.5 text-[13px] text-emerald-800 ring-1 ring-emerald-200">{notice}</div>}
            <Button type="submit" className="w-full h-11" loading={busy} disabled={setup === null}>
              {setup ? "Create super admin" : "Sign in"} {!busy && <ArrowRight className="size-4" />}
            </Button>
          </form>
          <p className="mt-8 text-center text-[12px] text-ink-4">© {new Date().getFullYear()} Payverve · Powered by SN Mastermind Software Pvt Ltd</p>
        </div>
      </section>
    </div>
  );
}
