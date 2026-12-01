import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useFileTitle } from "../lib/print";
import { Button, Skeleton } from "../components/ui";
import { Banner, useWideLogo } from "../components/Letterhead";
import { parseYmd } from "../lib/format";
import type { Holiday } from "../lib/types";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A4 holiday list for a year with the firm's letterhead (admin, branch and employee). ?print=1 opens print. */
export default function HolidayPrint() {
  const { year: y } = useParams<{ year: string }>();
  const year = Number(y) || new Date().getFullYear();
  const [params] = useSearchParams();
  const { firm } = useAuth();
  const [list, setList] = useState<Holiday[] | null>(null);
  const [heading, setHeading] = useState<{ name: string | null; logo: boolean; offs: number[] }>({ name: null, logo: true, offs: [] });
  const printed = useRef(false);

  useEffect(() => {
    supabase.from("holidays").select("*").gte("date", `${year}-01-01`).lte("date", `${year}-12-31`).order("date").then(({ data }) => setList(data ?? []));
    supabase.from("firm_settings").select("slip_firm_name, slip_show_logo, weekly_offs").maybeSingle()
      .then(({ data }) => data && setHeading({ name: data.slip_firm_name, logo: data.slip_show_logo !== false, offs: data.weekly_offs ?? [] }));
  }, [year]);
  useFileTitle(`Holiday-List-${year}`);
  const logo = heading.logo ? firm?.logo_url ?? null : null;
  const wide = useWideLogo(logo);
  useEffect(() => {
    if (list && firm && params.get("print") && !printed.current) { printed.current = true; setTimeout(() => window.print(), 600); }
  }, [list, firm, params]);

  if (!list || !firm) return <div className="p-10"><Skeleton className="mx-auto h-[800px] max-w-[794px]" /></div>;
  const name = heading.name?.trim() || firm.legal_name || firm.name;
  const address = [firm.address, firm.city, firm.state, firm.pincode].filter(Boolean).join(", ");
  const offs = heading.offs.map((i) => WEEKDAYS[i]);
  const cell = "border border-[#d6d0c8] px-3 py-2";

  return (
    <div className="min-h-screen bg-canvas py-6 print:bg-white print:py-0">
      <style>{`@media print { @page { size: A4; margin: 14mm; } .a4 { box-shadow: none !important; margin: 0 !important; padding: 0 !important; width: auto !important; min-height: 0 !important; } }`}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[794px] items-center justify-between px-4">
        <div><h1 className="text-[20px] font-medium">Holiday list {year}</h1><p className="text-[13px] text-ink-3">A4 · {list.length} holiday{list.length === 1 ? "" : "s"}</p></div>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>Print / Save PDF</Button>
      </div>
      <article className="a4 mx-auto flex min-h-[1123px] w-[794px] max-w-full flex-col bg-white p-12 text-[13px] leading-relaxed text-[#1c181a] shadow-card">
        <header className="border-b-2 border-[#7b1e3a] pb-4 text-center">
          {wide ? <Banner src={wide} height={78} className="mx-auto" /> : (
            <div className="flex items-center justify-center gap-4">
              {logo && <img src={logo} alt="" style={{ height: 56, width: "auto" }} />}
              <div><div className="text-[19px] font-semibold">{name}</div>{heading.name?.trim() && <div className="text-[12px]">{firm.legal_name || firm.name}</div>}</div>
            </div>
          )}
          {address && <div className="mt-2 text-[12px] text-[#5b5357]">{address}</div>}
        </header>
        <h2 className="mt-5 text-center text-[17px] font-semibold tracking-wide text-[#7b1e3a]">HOLIDAY LIST {year}</h2>
        {list.length === 0 ? <p className="mt-8 text-center text-[#5b5357]">No holidays announced for {year}.</p> : (
          <table className="mt-4 w-full border-collapse">
            <thead><tr className="bg-[#7b1e3a] text-left text-white">{["Sr. no.", "Date", "Day", "Holiday"].map((h) => <th key={h} className="border border-[#7b1e3a] px-3 py-1.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{list.map((h, i) => {
              const d = parseYmd(h.date);
              return (
                <tr key={h.id} className={i % 2 ? "bg-[#faf8f6]" : ""}>
                  <td className={`${cell} w-16 text-center`}>{i + 1}</td>
                  <td className={`${cell} whitespace-nowrap`}>{d.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" })}</td>
                  <td className={cell}>{WEEKDAYS[d.getDay()]}</td>
                  <td className={cell}><b>{h.name}</b></td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
        {offs.length > 0 && <p className="mt-4 text-[12px] text-[#5b5357]">Weekly off: every {offs.join(" and ")}. Holidays and weekly offs are paid.</p>}
        <div className="mt-auto grid grid-cols-2 gap-8 pt-16 text-center text-[12px]">
          <div />
          <div><div className="h-10" /><div className="border-t border-[#1c181a] pt-1">Authorised signatory</div></div>
        </div>
        <footer className="mt-6 border-t border-[#e6e3e1] pt-2 text-center text-[11px] text-[#8a8386]">Generated from Payverve on {new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</footer>
      </article>
    </div>
  );
}
