import type { ReactNode } from "react";
import { useFitHeight } from "../lib/fitHeight";
import { cx } from "./ui";

/** Scroll box for big tables: fills the screen below it, so only the table scrolls (header stays on top). */
export default function FitScroll({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useFitHeight<HTMLDivElement>();
  return <div ref={ref} className={cx("table-scroll overflow-auto", className)}>{children}</div>;
}
