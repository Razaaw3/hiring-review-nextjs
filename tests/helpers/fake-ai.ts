/** A stand-in for the AI, driven by keywords. It exists only to test the code around the AI. */

import type { z } from "zod";
import { ResumeFacts } from "@/server/facts";
import type { Activity, Education, ExcelEvidence, Job } from "@/server/facts";
import type { Provider } from "@/server/providers";
import { Answer, Plan } from "@/server/qa/prompts";

const RULES: [RegExp, Activity][] = [
  [/payroll/i, "payroll_processing"],
  [/collect(ed|ions?)\b|past[- ]due/i, "collections"],
  [/(customer|client) payments|cash application/i, "cash_application"],
  [/accounts receivable/i, "ar_general"],
  [/(vendor|supplier).{0,40}invoice|accounts payable/i, "vendor_ap"],
  [/(customer|client|sales).{0,30}(invoic|bill)/i, "customer_invoicing"],
  [/invoice/i, "invoices_direction_unclear"],
];
const DATE = String.raw`(?:[A-Z][a-z]+\.? \d{4}|\d{1,2}/\d{4}|\d{4})`;
const RANGE = new RegExp(String.raw`(${DATE})\s*[-–—]\s*(${DATE}|Present|Current)`);

export function resumeLines(message: string): string[] {
  const body = /<(resume-\w+)>\n([\s\S]*?)\n<\/\1>/.exec(message);
  if (!body) throw new Error("No resume in the message.");
  return body[2]
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function readFacts(message: string): ResumeFacts {
  const jobs: Job[] = [];
  const education: Education[] = [];
  const excel: ExcelEvidence[] = [];
  const lines = resumeLines(message);
  lines.forEach((line, index) => {
    const dates = RANGE.exec(line);
    if (dates) {
      const title = line.replace(RANGE, "").replace(/^[ \-–|,]+|[ \-–|,]+$/g, "") || lines[Math.max(index - 1, 0)];
      const [, start_text, end_text] = dates;
      jobs.push({ section: "Experience", employer: title, title, start_text, end_text, duties: [] });
      return;
    }
    if (/bachelor|\bB\.?S\.?\b|\bBBA\b/i.test(line)) {
      education.push({
        section: "Education",
        quote: line,
        degree_text: line,
        date_text: null,
        level: "bachelor",
        accounting: line.includes("ccounting") ? "explicit" : "other_field",
        status: "completed",
      });
    }
    if (line.includes("Excel")) excel.push({ section: "Skills", quote: line, kind: "generic" });
    const rule = RULES.find(([pattern]) => pattern.test(line));
    const job = jobs.at(-1);
    if (rule && job && line.length > 12) {
      const goods = /\w*(steel|product|material|parts|equipment)\w*/i.exec(line);
      const proof = rule[1] === "customer_invoicing" && goods ? goods[0] : null;
      job.duties.push({
        quote: line,
        subject_quote: proof,
        activity: rule[1],
        involvement: "personal",
        invoice_subject: proof ? "physical" : "unclear",
      });
    }
  });
  return ResumeFacts.parse({ jobs, education, excel, unlinked: [] });
}

export class FakeAI implements Provider {
  name = "Test";
  model = "keywords";
  calls: { system: string; user: string; schema: z.ZodType }[] = [];
  /** Schema -> a value, an Error to throw, or a function of the message that returns (or resolves to) either. */
  answers = new Map<z.ZodType, unknown>();

  async complete<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    this.calls.push({ system, user, schema });
    let reply = this.answers.get(schema);
    if (typeof reply === "function") reply = await reply(user);
    if (reply instanceof Error) throw reply;
    return schema.parse(reply ?? this.usual(user, schema));
  }

  private usual(user: string, schema: z.ZodType): unknown {
    if (schema === ResumeFacts) return readFacts(user);
    if (schema === Plan) return { mode: "per_resume", criterion: null, minimum_months: null, top: null };
    if (schema !== Answer) throw new Error("Unexpected schema.");
    return {
      refusal: "none",
      claims: [
        {
          text: "Processed payroll",
          source: "resume",
          label: "Documented",
          citations: [{ section: "Professional Experience", quote: "Processed weekly payroll" }],
        },
      ],
    };
  }
}
