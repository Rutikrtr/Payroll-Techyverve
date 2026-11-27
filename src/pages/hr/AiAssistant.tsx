import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { Check, Copy, Link2, ShieldCheck, Sparkles, Unlink } from "lucide-react";
import { aiConnection } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { hasFeature } from "../../lib/features";
import { Badge, Button, Modal, PageHeader, Skeleton, useToast } from "../../components/ui";

type Status = { connected: boolean; created_at?: string; last_used_at?: string | null; use_count?: number };
const when = (s?: string | null) => (s ? new Date(s).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Never");

const ASK = [
  "How many active staff do we have in each branch?",
  "Compare October and September salary cost by branch.",
  "Who was absent or late most in October?",
  "List pending leave requests and expense claims.",
  "Show EMP002's last 6 payslips with PF and net pay.",
];

/** Firm admin: one read-only link that connects the company's data to the owner's ChatGPT. */
export default function AiAssistant() {
  const { firm } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"create" | "revoke" | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = () => aiConnection<Status>({ action: "status" }).then(setStatus).catch((e) => toast("error", e.message));
  useEffect(() => { if (hasFeature(firm, "ai_assistant")) load(); }, [firm]); // eslint-disable-line react-hooks/exhaustive-deps
  if (firm && !hasFeature(firm, "ai_assistant")) return <Navigate to="/app" replace />;

  async function run() {
    setBusy(true);
    try {
      if (confirm === "create") { const r = await aiConnection<{ url: string }>({ action: "create" }); setUrl(r.url); toast("ok", "New link ready. Copy it now."); }
      else { await aiConnection({ action: "revoke" }); setUrl(null); toast("ok", "Disconnected. The old link no longer works."); }
      setConfirm(null); load();
    } catch (e) { toast("error", (e as Error).message); }
    setBusy(false);
  }
  async function copy() {
    await navigator.clipboard.writeText(url!); setCopied(true); setTimeout(() => setCopied(false), 2000);
  }

  return (
    <>
      <PageHeader title="AI assistant" subtitle="Ask ChatGPT about your staff, attendance and payroll in plain language. One read-only link for your company." />

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="card p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-wine-50 text-wine-700"><Sparkles className="size-5" /></div>
              <div><h2 className="text-[16px] font-medium">ChatGPT connection</h2><p className="text-[13px] text-ink-3">Only one link at a time. Making a new one disconnects the old one.</p></div>
            </div>
            {status && <Badge tone={status.connected ? "ok" : "neutral"} dot>{status.connected ? "Link active" : "Not connected"}</Badge>}
          </div>

          {!status ? <Skeleton className="mt-5 h-24" /> : (
            <>
              {status.connected && (
                <dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl bg-canvas p-4 text-[13px]">
                  <div><dt className="text-ink-3">Created</dt><dd className="font-medium">{when(status.created_at)}</dd></div>
                  <div><dt className="text-ink-3">Last used</dt><dd className="font-medium">{when(status.last_used_at)}</dd></div>
                  <div><dt className="text-ink-3">Questions answered</dt><dd className="num font-medium">{status.use_count ?? 0}</dd></div>
                </dl>
              )}

              {url && (
                <div className="mt-5 rounded-xl border border-wine-200 bg-wine-50/60 p-4">
                  <div className="text-[13px] font-medium text-wine-800">Your connection link. Copy it now, it is shown only once.</div>
                  <div className="mt-2 flex gap-2">
                    <input readOnly className="input num flex-1 text-[12px]" value={url} onFocus={(e) => e.target.select()} aria-label="Connection link" />
                    <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
                  </div>
                  <p className="mt-2 text-[12px] text-ink-3">Treat it like a password. Anyone with this link can read your company's data.</p>
                </div>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                <Button icon={<Link2 className="size-4" />} onClick={() => setConfirm("create")}>{status.connected ? "Make a new link" : "Create connection link"}</Button>
                {status.connected && <Button variant="secondary" icon={<Unlink className="size-4" />} onClick={() => setConfirm("revoke")}>Disconnect</Button>}
              </div>
            </>
          )}

          <h3 className="mt-8 text-[14px] font-medium">Add it to ChatGPT</h3>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] text-ink-2">
            <li>Open ChatGPT on the web and go to <b>Settings → Apps &amp; Connectors</b> (in some accounts: <b>Connectors</b>).</li>
            <li>Under <b>Advanced settings</b>, turn on <b>Developer mode</b> if it is off.</li>
            <li>Click <b>Create</b>. Name it <b>{firm?.name ?? "Company"} Payroll</b> and paste the link into <b>MCP server URL</b>.</li>
            <li>Set <b>Authentication</b> to <b>No authentication</b> (the link itself is the key), accept, and click <b>Create</b>.</li>
            <li>In a new chat, pick the connector from the <b>+</b> menu and ask your question.</li>
          </ol>
          <p className="mt-2 text-[12px] text-ink-3">Custom connectors need a ChatGPT plan that supports them (for example Plus, Pro, Business or Enterprise).</p>
        </section>

        <aside className="space-y-4">
          <section className="card p-5">
            <h3 className="flex items-center gap-2 text-[14px] font-medium"><ShieldCheck className="size-4 text-ok" /> What it can see</h3>
            <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
              <li>Branches, employees and salary structure</li><li>Attendance by month</li><li>Payroll runs and payslips (PF, ESI, PT, TDS, net pay)</li>
              <li>Leave, expense claims, loans and holidays</li>
            </ul>
            <p className="mt-3 text-[12px] text-ink-3"><b>Read-only:</b> it cannot add, change, approve or delete anything. Bank account, PAN, UAN and ESI numbers are hidden except the last 4 digits.</p>
          </section>
          <section className="card p-5">
            <h3 className="text-[14px] font-medium">Try asking</h3>
            <ul className="mt-2 space-y-1.5 text-[13px] text-ink-2">{ASK.map((q) => <li key={q} className="rounded-lg bg-canvas px-3 py-2">“{q}”</li>)}</ul>
          </section>
        </aside>
      </div>

      <Modal open={!!confirm} onClose={() => setConfirm(null)}
        title={confirm === "revoke" ? "Disconnect ChatGPT?" : status?.connected ? "Make a new link?" : "Create connection link"}
        description={confirm === "revoke" ? "The current link stops working right away. ChatGPT will no longer see your data." : status?.connected ? "The current link stops working right away. You will need to paste the new link into ChatGPT." : "You will get one link to paste into ChatGPT. It is shown only once."}
        footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Back</Button><Button loading={busy} className={confirm === "revoke" ? "!bg-bad !text-white" : ""} onClick={run}>{confirm === "revoke" ? "Disconnect" : "Create link"}</Button></>}>{null}</Modal>
    </>
  );
}
