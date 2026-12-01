import { useEffect, useState } from "react";
import { CalendarDays, Download } from "lucide-react";
import { supabase } from "../lib/supabase";
import { parseYmd, today } from "../lib/format";
import type { Holiday } from "../lib/types";
import { Badge, Button, Skeleton } from "./ui";

/** Branch screen: the coming holidays and the downloadable holiday list. */
export default function BranchHolidays() {
  const year = new Date().getFullYear();
  const [list, setList] = useState<Holiday[] | null>(null);
  useEffect(() => {
    supabase.from("holidays").select("*").gte("date", today()).order("date").limit(12).then(({ data }) => setList(data ?? []));
  }, []);
  const t = today();
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[15px] font-medium"><CalendarDays className="size-4 text-wine-700" />Upcoming holidays</h2>
        <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => window.open(`/print/holidays/${year}?print=1`, "_blank")}>List {year}</Button>
      </div>
      {list === null ? <Skeleton className="h-24" /> : list.length === 0 ? <p className="text-[14px] text-ink-3">No upcoming holidays announced yet.</p> : (
        <ul className="divide-y divide-line">
          {list.map((h) => {
            const d = parseYmd(h.date);
            return (
              <li key={h.id} className="flex items-center gap-3 py-2">
                <div className="w-12 shrink-0 text-center"><div className="text-[11px] font-semibold uppercase text-wine-700">{d.toLocaleDateString("en-IN", { month: "short" })}</div><div className="num font-display text-[18px] font-semibold leading-none">{d.getDate()}</div></div>
                <div className="min-w-0 flex-1"><div className="truncate font-medium">{h.name}</div><div className="text-[12px] text-ink-3">{d.toLocaleDateString("en-IN", { weekday: "long" })}{d.getFullYear() !== year ? ` · ${d.getFullYear()}` : ""}</div></div>
                {h.date === t && <Badge tone="ok">Today</Badge>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
