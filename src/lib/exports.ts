/**
 * Government and bank files built from payslips: EPFO ECR text file, ESIC monthly sheet, bank salary-transfer
 * sheet and the yearly TDS register. Everything is computed from the payslip snapshots, so it always matches
 * what was actually paid.
 */
import type { Line, Payslip } from "./types";

type Slip = Pick<Payslip, "month" | "employee_id" | "snapshot" | "gross" | "net_pay">;

const find = (lines: Line[], key: string, rx: RegExp) => lines.find((l) => l.key === key || ((!l.key || l.key.startsWith("c:")) && rx.test(l.label)));
export const pfOf = (s: Slip) => find(s.snapshot.deductions, "pf", /provident|\bp\.?f\b|epf/i)?.amount ?? 0;
export const esiOf = (s: Slip) => find(s.snapshot.deductions, "esi", /\besi\b/i)?.amount ?? 0;
export const tdsOf = (s: Slip) => find(s.snapshot.deductions, "tds", /\btds\b|income tax/i)?.amount ?? 0;
export const ptOf = (s: Slip) => find(s.snapshot.deductions, "pt", /professional tax|\bp\.?t\b/i)?.amount ?? 0;
/** Wages for PF/ESI: everything earned except reimbursements (they are not wages). */
export const wagesOf = (s: Slip) => s.snapshot.earnings.filter((l) => l.key !== "reimb").reduce((t, l) => t + l.amount, 0);

export function downloadBlob(data: BlobPart, type: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = fileName; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove(); // attached: some app windows ignore the name otherwise
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** EPFO ECR 2.0 text file (one member per line, fields separated by #~#). Only members with a 12-digit UAN. */
export function buildEcr(slips: Slip[], pfRate: number) {
  const lines: string[] = [], skipped: string[] = [];
  for (const s of slips) {
    const pf = pfOf(s);
    if (!pf) continue;
    const e = s.snapshot.employee;
    const uan = (e.uan ?? "").replace(/\s/g, "");
    if (!/^[0-9]{12}$/.test(uan)) { skipped.push(`${e.emp_code} ${e.full_name}`); continue; }
    const epfWages = Math.round(pf / ((pfRate || 12) / 100));
    const epsWages = Math.min(epfWages, 15000);
    const eps = Math.round(epsWages * 0.0833);
    const name = e.full_name.toUpperCase().replace(/[^A-Z .]/g, "").trim();
    lines.push([uan, name, Math.round(wagesOf(s)), epfWages, epsWages, epsWages, pf, eps, Math.max(0, pf - eps), Math.round(s.snapshot.attendance.lop_days), 0].join("#~#"));
  }
  return { text: lines.join("\n"), count: lines.length, skipped };
}

type Col = { header: string; width: number; money?: boolean; text?: boolean };

/** Plain one-sheet workbook with a title row, bold header, optional money columns and a total row. */
export async function buildSheet(title: string, cols: Col[], rows: (string | number)[][], opts: { total?: boolean; flag?: (r: (string | number)[]) => boolean } = {}) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const head = ws.addRow(cols.map((c) => c.header));
  head.font = { bold: true };
  head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1EDE7" } }; c.border = { bottom: { style: "thin" } }; });
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
  for (const r of rows) {
    const row = ws.addRow(r);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (c.money) cell.numFmt = "#,##,##0.00";
      if (c.text) { cell.value = String(r[i] ?? ""); cell.numFmt = "@"; }
    });
    if (opts.flag?.(r)) row.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDE2E2" } }; });
  }
  if (opts.total && rows.length) {
    const tr = ws.addRow(cols.map((c, i) => (i === 0 ? "Total" : c.money ? rows.reduce((t, r) => t + (Number(r[i]) || 0), 0) : "")));
    tr.font = { bold: true };
    cols.forEach((c, i) => { if (c.money) tr.getCell(i + 1).numFmt = "#,##,##0.00"; });
  }
  ws.views = [{ state: "frozen", ySplit: 3 }];
  return wb.xlsx.writeBuffer();
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** ESIC monthly contribution sheet (IP number, name, days, wages) for employees with ESI deducted. */
export async function downloadEsi(slips: Slip[], monthLabel: string, fileName: string) {
  const rows = slips.filter((s) => esiOf(s) > 0).map((s) => {
    const e = s.snapshot.employee;
    return [e.esi_number ?? "", e.full_name, s.snapshot.attendance.paid_days, Math.round(wagesOf(s)), s.snapshot.attendance.paid_days === 0 ? "1" : "", "", esiOf(s)];
  });
  if (!rows.length) return 0;
  const buf = await buildSheet(`ESI contribution — ${monthLabel}`, [
    { header: "IP Number", width: 16, text: true }, { header: "IP Name", width: 32 }, { header: "No. of days wages paid", width: 12 },
    { header: "Total monthly wages", width: 16, money: true }, { header: "Reason code (0 days)", width: 12 }, { header: "Last working day", width: 14 },
    { header: "Employee ESI deducted", width: 14, money: true },
  ], rows, { total: true, flag: (r) => !/^[0-9]{10}$/.test(String(r[0])) });
  downloadBlob(buf, XLSX_TYPE, fileName);
  return rows.length;
}

/** Bank bulk-upload sheet: account, IFSC and net pay. Rows missing account or IFSC are highlighted red. */
export async function downloadBankFile(slips: Slip[], narration: string, fileName: string) {
  const rows = slips.filter((s) => Number(s.net_pay) > 0).map((s, i) => {
    const e = s.snapshot.employee;
    return [i + 1, e.emp_code, e.full_name, e.bank_account ?? "", (e.ifsc ?? "").toUpperCase(), e.bank_name ?? "", Number(s.net_pay), narration];
  });
  const missing = rows.filter((r) => !r[3] || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(r[4]))).length;
  const buf = await buildSheet(`Salary transfer — ${narration}`, [
    { header: "Sr", width: 5 }, { header: "Emp code", width: 10 }, { header: "Beneficiary name", width: 32 }, { header: "Account number", width: 20, text: true },
    { header: "IFSC", width: 13 }, { header: "Bank", width: 22 }, { header: "Amount", width: 14, money: true }, { header: "Narration", width: 22 },
  ], rows, { total: true, flag: (r) => !r[3] || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(r[4])) });
  downloadBlob(buf, XLSX_TYPE, fileName);
  return { count: rows.length, missing };
}

/** Indian financial year label and its 12 months (April to March). */
export const fyMonths = (fy: number) => Array.from({ length: 12 }, (_, i) => { const m = (3 + i) % 12, y = fy + (3 + i >= 12 ? 1 : 0); return `${y}-${String(m + 1).padStart(2, "0")}-01`; });
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")}`;
export const currentFy = (d = new Date()) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);

/** Yearly TDS register: TDS per month per employee, with gross salary and totals. */
export async function downloadTdsRegister(slips: Slip[], fy: number, firmName: string, fileName: string) {
  const months = fyMonths(fy);
  const byEmp = new Map<string, { e: Slip["snapshot"]["employee"]; tds: number[]; gross: number }>();
  for (const s of slips) {
    const i = months.indexOf(s.month);
    if (i < 0) continue;
    const cur = byEmp.get(s.employee_id) ?? { e: s.snapshot.employee, tds: Array(12).fill(0), gross: 0 };
    cur.tds[i] += tdsOf(s); cur.gross += wagesOf(s);
    byEmp.set(s.employee_id, cur);
  }
  const rows = [...byEmp.values()].sort((a, b) => a.e.emp_code.localeCompare(b.e.emp_code))
    .map((x) => [x.e.emp_code, x.e.full_name, x.e.pan ?? "", Math.round(x.gross), ...x.tds, x.tds.reduce((t, v) => t + v, 0)]);
  const mLabel = (m: string) => new Date(m).toLocaleDateString("en-IN", { month: "short" });
  const buf = await buildSheet(`${firmName} — TDS register ${fyLabel(fy)}`, [
    { header: "Emp code", width: 10 }, { header: "Name", width: 30 }, { header: "PAN", width: 12 }, { header: "Gross salary", width: 14, money: true },
    ...months.map((m) => ({ header: mLabel(m), width: 10, money: true })), { header: "Total TDS", width: 13, money: true },
  ], rows, { total: true, flag: (r) => !r[2] && Number(r[r.length - 1]) > 0 });
  downloadBlob(buf, XLSX_TYPE, fileName);
  return rows.length;
}
