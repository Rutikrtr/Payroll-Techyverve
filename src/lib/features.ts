/** Optional modules the super admin switches on per firm (stored in firms.features). */
export type FeatureKey = "leave" | "reimbursements" | "statutory" | "bank_file" | "tds" | "ai_assistant" | "mid_verify" | "roster";
export type Features = Partial<Record<FeatureKey, boolean>>;

export const FEATURES: { key: FeatureKey; title: string; description: string }[] = [
  { key: "leave", title: "Leave applications & approvals", description: "Employees apply from the app; HR approves and it is marked in attendance." },
  { key: "reimbursements", title: "Reimbursements & expenses", description: "Employees submit claims; approved claims are paid with the next salary." },
  { key: "statutory", title: "PF ECR & ESI return files", description: "Download the EPFO ECR text file and the ESIC monthly contribution sheet." },
  { key: "bank_file", title: "Bank salary-transfer file", description: "Excel file with account, IFSC and net pay for bulk salary upload." },
  { key: "tds", title: "Form 16 & TDS register", description: "Yearly TDS register and Form 16 (Part B) salary statements." },
  { key: "mid_verify", title: "Mid-shift verification scan", description: "Employees scan the branch QR once more in the middle of the shift (e.g. 3:00–3:30 PM). The firm admin sets the time." },
  { key: "roster", title: "Weekly roster (rota)", description: "Chosen employees get a 7-day rota: each day a shift or a weekly off (e.g. counter staff 8–2 / 2–8, cashier with a break). Scans, late marks and payroll follow it." },
  { key: "ai_assistant", title: "AI assistant (ChatGPT) connection", description: "One read-only link the company owner adds to ChatGPT to ask about staff, attendance and payroll." },
];

export const hasFeature = (firm: { features?: Features | null } | null | undefined, key: FeatureKey) => !!firm?.features?.[key];
