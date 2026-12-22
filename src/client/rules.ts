// Which checks count. A reviewer can turn parts of the standard rules off on the Scoring page.
import type { CheckName, GateName } from "@/client/types";

export const CHECKS: Record<CheckName, { name: string; points: number; about: string }> = {
  materials_invoicing: {
    name: "Customer materials invoicing",
    points: 65,
    about: "Prepared or issued customer invoices for physical products.",
  },
  ar_follow_through: {
    name: "AR follow-through",
    points: 10,
    about: "Account reconciliation, cash application or collections.",
  },
  payroll: { name: "Payroll", points: 25, about: "Hands-on employee payroll work." },
};
export const GATES: Record<GateName, { name: string; about: string }> = {
  accounting_degree: {
    name: "Accounting degree",
    about: "Bachelor's degree with an Accounting major or concentration.",
  },
  advanced_excel: {
    name: "Advanced Excel",
    about: "PivotTables with advanced lookups, Power Query, or a specific Excel workflow.",
  },
};

const ALL_CHECKS: CheckName[] = ["materials_invoicing", "ar_follow_through", "payroll"];

export const mostPoints = (off: string[], names: CheckName[] = ALL_CHECKS) =>
  names.filter((name) => !off.includes(name)).reduce((sum, name) => sum + CHECKS[name].points, 0);

export const gatesInUse = (off: string[]) => Object.keys(GATES).filter((name) => !off.includes(name)).length;

export const changed = (off: string[]) => {
  const names = Object.entries({ ...CHECKS, ...GATES }).filter(([key]) => off.includes(key));
  return `Turned off: ${names.map(([, check]) => check.name).join(", ")}.`;
};
