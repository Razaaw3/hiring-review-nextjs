/** Gate statuses, following section 7 of the Scoring Rules. Gates never change points. */

import { AccountingField, DegreeLevel, DegreeStatus, ExcelKind } from "@/server/facts";
import type { Education, ExcelEvidence } from "@/server/facts";
import { EVALUATION_DATE, rangeEnd } from "@/server/scoring/dates";
import { Gate, makeEvidence } from "@/server/scoring/results";
import type { GateResult } from "@/server/scoring/results";

function unfinished(item: Education): boolean {
  if (item.status === DegreeStatus.IN_PROGRESS || item.status === DegreeStatus.NOT_COMPLETED) return true;
  const graduation = rangeEnd(item.date_text);
  const today = EVALUATION_DATE.year * 12 + EVALUATION_DATE.month;
  return graduation !== null && graduation.first > today;
}

function gate(status: Gate, explanation: string, items: readonly (Education | ExcelEvidence)[] = []): GateResult {
  const evidence = items.map(({ quote, section }) => makeEvidence({ quote, section }));
  return { status, explanation, evidence };
}

export function rateAccountingDegree(education: readonly Education[]): GateResult {
  const accounting = education.filter((e) => e.accounting === AccountingField.EXPLICIT);
  const bachelors = accounting.filter((e) => e.level === DegreeLevel.BACHELOR);

  const done = bachelors.filter((e) => !unfinished(e));
  if (done.length) {
    return gate(Gate.MET, "Bachelor's degree with an explicit Accounting major or concentration.", done);
  }
  if (bachelors.length) {
    return gate(Gate.UNVERIFIED, "Bachelor's degree in Accounting is not shown as finished.", bachelors);
  }

  const finishedElsewhere = education.filter((e) => e.accounting === AccountingField.OTHER_FIELD && !unfinished(e));
  const otherBachelors = finishedElsewhere.filter((e) => e.level === DegreeLevel.BACHELOR);
  if (otherBachelors.length) {
    let note = "Bachelor's degree is in another field, with no Accounting major or concentration.";
    if (accounting.length) note += " Other accounting study is listed, so a person should review this.";
    return gate(Gate.MISMATCH, note, [...otherBachelors, ...accounting]);
  }
  if (accounting.length) {
    return gate(Gate.UNVERIFIED, "Accounting study is listed, but no bachelor's degree in Accounting.", accounting);
  }

  if (education.some((e) => e.level === DegreeLevel.BACHELOR && e.accounting === AccountingField.NOT_STATED)) {
    return gate(Gate.UNVERIFIED, "A bachelor's degree is listed, but its major is unclear.", education);
  }
  const levels: readonly DegreeLevel[] = [DegreeLevel.ASSOCIATE, DegreeLevel.MASTER, DegreeLevel.DOCTORATE];
  const other = finishedElsewhere.filter((e) => levels.includes(e.level));
  if (other.length) return gate(Gate.MISMATCH, "The documented degree is in another field.", other);
  if (education.length) {
    return gate(Gate.UNVERIFIED, "No finished bachelor's degree with a clear major is listed.", education);
  }
  return gate(Gate.UNVERIFIED, "No degree information found.");
}

export function rateAdvancedExcel(excel: readonly ExcelEvidence[]): GateResult {
  const kinds = new Set(excel.map((e) => e.kind));
  const result = (status: Gate, text: string, ...wanted: ExcelKind[]): GateResult =>
    gate(status, text, wanted.length ? excel.filter((e) => wanted.includes(e.kind)) : excel);

  if (kinds.has(ExcelKind.PIVOT_TABLES) && kinds.has(ExcelKind.ADVANCED_LOOKUP)) {
    const text = "PivotTables together with advanced lookups.";
    return result(Gate.MET, text, ExcelKind.PIVOT_TABLES, ExcelKind.ADVANCED_LOOKUP);
  }
  if (kinds.has(ExcelKind.POWER_QUERY)) return result(Gate.MET, "Power Query.", ExcelKind.POWER_QUERY);
  if (kinds.has(ExcelKind.WORKFLOW)) {
    return result(Gate.MET, "A specific Excel workflow is described.", ExcelKind.WORKFLOW);
  }
  if (kinds.has(ExcelKind.DOES_NOT_USE)) {
    return result(Gate.MISMATCH, "The resume states the candidate does not use Excel.", ExcelKind.DOES_NOT_USE);
  }
  if (kinds.has(ExcelKind.PIVOT_TABLES)) {
    return result(Gate.UNVERIFIED, "PivotTables are listed, but no advanced lookups.");
  }
  if (kinds.has(ExcelKind.ADVANCED_LOOKUP)) {
    return result(Gate.UNVERIFIED, "Advanced lookups are listed, but no PivotTables.");
  }
  if (kinds.has(ExcelKind.MACROS_VBA)) {
    return result(Gate.UNVERIFIED, "Macros or VBA are listed without describing what was built.");
  }
  if (excel.length) return result(Gate.UNVERIFIED, "Excel is mentioned only in general terms.");
  return gate(Gate.UNVERIFIED, "Excel is not mentioned.");
}
