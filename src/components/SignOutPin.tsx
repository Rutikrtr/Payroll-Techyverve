import { useState } from "react";
import { supabase } from "../lib/supabase";
import { Button, Field, Modal } from "./ui";

/** Asks for the firm's sign-out password before signing an admin or branch screen out. */
export default function SignOutPin({ onClose }: { onClose: () => void }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr("");
    const { data, error } = await supabase.rpc("check_signout_pin", { p_pin: pin.trim() });
    if (error) { setBusy(false); return setErr(error.message); }
    if (!data) { setBusy(false); setPin(""); return setErr("Wrong sign-out password."); }
    await supabase.auth.signOut();
  }
  return (
    <Modal open onClose={onClose} title="Sign out" description="Enter the sign-out password. If you don't know it, contact your admin or super admin."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="signout-pin" loading={busy}>Sign out</Button></>}>
      <form id="signout-pin" onSubmit={(e) => { e.preventDefault(); if (pin.trim()) go(); }}>
        <Field label="Sign-out password" error={err || undefined}>
          <input className="input" type="password" autoFocus autoComplete="off" value={pin} onChange={(e) => { setPin(e.target.value); setErr(""); }} />
        </Field>
      </form>
    </Modal>
  );
}
