import { useEffect, useState } from "react";
import { ACCESS, accessSummary } from "../lib/access";
import { Button, cx, Modal } from "./ui";

/** Tick which sections an admin can use. "Full access" = everything, including sections added later. */
export default function AccessModal({ open, who, value, busy, onClose, onSave }: {
  open: boolean; who: string; value: string[] | null; busy?: boolean; onClose: () => void; onSave: (v: string[] | null) => void;
}) {
  const [full, setFull] = useState(value === null);
  const [keys, setKeys] = useState<string[]>(value ?? []);
  useEffect(() => { if (open) { setFull(value === null); setKeys(value ?? []); } }, [open, value]);
  const toggle = (k: string) => setKeys((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  return (
    <Modal open={open} onClose={onClose} title="Access rights" description={who}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => onSave(full ? null : keys)}>Save access</Button></>}>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2.5">
        <input type="checkbox" className="size-4 accent-wine-700" checked={full} onChange={(e) => setFull(e.target.checked)} />
        <div><div className="text-[14px] font-medium">Full access</div><div className="text-[12px] text-ink-3">Every section, same as the main admin</div></div>
      </label>
      <div className={cx("mt-3 grid gap-1.5 sm:grid-cols-2", full && "pointer-events-none opacity-40")} aria-disabled={full}>
        {ACCESS.map((a) => (
          <label key={a.key} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-ink/[.04]">
            <input type="checkbox" className="size-4 accent-wine-700" disabled={full} checked={full || keys.includes(a.key)} onChange={() => toggle(a.key)} />
            <span className="text-[14px]">{a.label}</span>
          </label>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-ink-3">{full ? "Full access" : `Can use: Dashboard${keys.length ? ", " + accessSummary(keys) : ""}`}. Other sections are hidden and the server blocks saving in them.</p>
    </Modal>
  );
}
