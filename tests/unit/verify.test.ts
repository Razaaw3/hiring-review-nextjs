import { describe, expect, it, test } from "vitest";
import { SYSTEM } from "@/server/extraction/prompt";
import { extractFacts } from "@/server/extraction/service";
import { NOT_CONFIRMED, verify } from "@/server/extraction/verify";
import { ResumeFacts } from "@/server/facts";
import type { Duty, Education, Job } from "@/server/facts";
import { candidateName, contactKeys, maskIdentity } from "@/server/ingest/identity";
import { ResumeText } from "@/server/quotes";
import { FakeAI, readFacts } from "../helpers/fake-ai";

const PAGE = `JANE DOE
Professional Experience
Billing Clerk, Bayou Steel Supply    March 2021 – Present
• Prepared customer invoices for steel
products shipped to fabricators
• Prepared customer invoices for clients
• Processed payroll for 40 employees
Education
B.S. in Accounting, May 2015
Skills: Excel (PivotTables, VLOOKUP)`;

const duty = (changes: Partial<Duty>): Duty => ({
  quote: "Prepared customer invoices",
  subject_quote: null,
  activity: "customer_invoicing",
  invoice_subject: "unclear",
  involvement: "personal",
  ...changes,
});
const job = (changes: Partial<Job>): Job => ({
  section: "Experience",
  employer: "Acme",
  title: "Clerk",
  start_text: "January 2020",
  end_text: "Present",
  duties: [],
  ...changes,
});
const degree = (quote: string, changes: Partial<Education> = {}): Education => ({
  section: "Education",
  quote,
  degree_text: quote,
  date_text: null,
  level: "bachelor",
  accounting: "explicit",
  status: "completed",
  ...changes,
});
const facts = (changes: Partial<ResumeFacts> = {}): ResumeFacts => ({
  jobs: [],
  education: [],
  excel: [],
  unlinked: [],
  ...changes,
});

function check(changes: Partial<Duty>) {
  const item = job({
    duties: [duty(changes)],
    start_text: "March 2021",
    title: "Billing Clerk",
    employer: "Bayou Steel Supply",
  });
  const out = verify(facts({ jobs: [item] }), [PAGE]);
  return { ...out, duties: out.facts.jobs[0].duties };
}

describe("quotes", () => {
  const text = new ResumeText([PAGE]);

  it("match whatever the layout, but only with the same words", () => {
    expect(text.find("prepared customer invoices for steel products")?.page).toBe(1);
    expect(text.find("Prepared vendor invoices")).toBeNull();
    expect(text.find("roll for 40")).toBeNull(); // not whole words
    expect(text.find("")).toBeNull();
    expect(text.find("•")).toBeNull();
  });

  it("can cross a page break", () => {
    expect(new ResumeText(["Processed weekly", "payroll for staff"]).find("Processed weekly payroll")?.page).toBe(1);
  });

  it("get their section from the resume", () => {
    expect(text.section("PROFESSIONAL EXPERIENCE", "Processed payroll")).toBe("Professional Experience");
    expect(text.section("Invented heading", "Processed payroll for 40 employees")).toBe("Professional Experience");
    expect(text.section(null, "JANE DOE")).toBe("Section not labelled");
  });
});

describe("duties", () => {
  it("are kept when the resume supports them", () => {
    const quote = "Prepared customer invoices for steel products shipped to fabricators";
    const out = check({ quote, invoice_subject: "physical", subject_quote: "steel products" });
    expect(out.duties[0].invoice_subject).toBe("physical");
    expect(out.failed_quotes).toEqual([]);
  });

  it("are dropped when the quote is invented", () => {
    const quote = "Processed payroll for 400 employees";
    const out = check({ quote, activity: "payroll_processing", invoice_subject: "not_applicable" });
    expect(out.duties).toEqual([]);
    expect(out.failed_quotes).toEqual([quote]);
  });

  it("are dropped when the label does not fit the quoted words", () => {
    expect(check({ activity: "payroll_processing", quote: "Prepared customer invoices for clients" }).duties).toEqual(
      [],
    );
  });

  it("do not take the employer name as proof of materials", () => {
    const quote = "Prepared customer invoices for clients";
    const out = check({ quote, invoice_subject: "physical", subject_quote: "clients" });
    expect(out.duties[0].invoice_subject).toBe("unclear");
    expect(out.notes).toHaveLength(1);
  });

  it.each([
    ["Prepared resident utility billing and invoices", "resident utility billing", "service_only"],
    ["Prepared client invoices", null, "unclear"],
    ["Prepared client invoices", "client invoices", "unclear"],
    ["Prepared client invoices", "legal services never mentioned", "unclear"],
    ["Prepared client invoices", "Example Law Services", "unclear"],
  ])("need words from the job to count as service only: %s, %s", (quote, subject_quote, expected) => {
    const employer = "Example Law Services";
    const item = job({ employer, duties: [duty({ quote, subject_quote, invoice_subject: "service_only" })] });
    const out = verify(facts({ jobs: [item] }), [`${employer}\n${quote}`]);
    expect(out.facts.jobs[0].duties[0].invoice_subject).toBe(expected);
  });

  it.each(["PO's shipment, billing and shipping addresses", "sales orders", "bookkeeping", "signed bills"])(
    "do not take shipping or paperwork as proof of materials: %s",
    (proof) => {
      const quote = "Corrected customer invoices";
      const item = job({ duties: [duty({ quote, subject_quote: proof, invoice_subject: "physical" })] });
      const out = verify(facts({ jobs: [item] }), [`${quote}\n${proof}`]);
      expect(out.facts.jobs[0].duties[0].invoice_subject).toBe("unclear");
    },
  );
});

test("invented dates and employers are removed", () => {
  const item = job({ start_text: "May 2009", title: "Billing Clerk", employer: "Invented Corp" });
  const [found] = verify(facts({ jobs: [item] }), [PAGE]).facts.jobs;
  expect(found.start_text).toBeNull();
  expect(found.employer).toBe(NOT_CONFIRMED);
});

test("degree and Excel labels without support are lowered", () => {
  const excel = [{ section: "Skills", quote: "Skills: Excel", kind: "power_query" as const }];
  const out = verify(facts({ education: [degree("May 2015")], excel }), [PAGE]).facts;
  expect(out.education[0]).toMatchObject({ accounting: "not_stated", level: "unclear" });
  expect(out.excel[0].kind).toBe("generic");
});

test("Excel techniques the AI missed are found by code", () => {
  expect(verify(facts(), [PAGE]).facts.excel.map((e) => e.kind)).toEqual(["pivot_tables", "advanced_lookup"]);
});

test("names and contact details are found and masked", () => {
  const text =
    "JANE DOE | Houston\njane@x.com | (713) 555-0100\n12 Main Street\nGender: Female\nJane Doe billed Doe Steel";
  expect(candidateName(text, "Jane Doe.pdf")).toBe("JANE DOE");
  const masked = maskIdentity(text, "JANE DOE");
  for (const hidden of ["jane@x.com", "555-0100", "Main Street", "Female", "JANE DOE", "Jane Doe"]) {
    expect(masked).not.toContain(hidden);
  }
  expect(masked).toContain("billed Doe Steel");
  expect(contactKeys(text)).toEqual(new Set(["jane@x.com", "7135550100"]));
  expect(candidateName("Resume\nMaria Lopez\nHouston", "scan01.pdf")).toBe("Maria Lopez");
  expect(candidateName("JOSÉ NUÑEZ\nHouston", "Jose Nunez.pdf")).toBe("JOSÉ NUÑEZ");
});

test.each([
  ["May 2027", "in_progress"],
  ["Expected 2026", "in_progress"],
  ["May 2015", "completed"],
])("an unfinished degree is recognised from the resume itself: %s", (ending, status) => {
  const quote = "Bachelor of Science in Accounting";
  const out = verify(facts({ education: [degree(quote)] }), [`Education\n${quote} ${ending}\nHouston`]);
  expect(out.facts.education[0].status).toBe(status);
});

test.each([
  ["December 2025", "completed"],
  ["Graduated November 2026", "completed"],
  ["August 2022 - August 2026", "completed"],
  ["2022-2025", "completed"],
  ["12/2025", "completed"],
  ["December 2026", "in_progress"], // may still be ahead on the evaluation date
  ["2022-2026", "in_progress"],
  ["May 2027", "in_progress"],
  ["Expected May 2026", "in_progress"],
  ["2021 - Present", "in_progress"],
  ["January 2019 Continuing", "in_progress"],
])("a recent graduation is not taken for a future one: %s", (date_text, status) => {
  const line = `Bachelor of Science in Accounting ${date_text}`;
  const item = degree(line, { date_text, status: "in_progress" });
  const out = verify(facts({ education: [item] }), [`Education\n${line}\nHouston`]);
  expect(out.facts.education[0].status).toBe(status);
});

describe("extraction", () => {
  it("asks again about passages that are not in the resume, and hides the name", async () => {
    const ai = new FakeAI();
    const invented = "Processed payroll for 400 employees";
    ai.answers.set(ResumeFacts, (message: string) => {
      const found = readFacts(message);
      if (ai.calls.length === 1) found.unlinked.push({ section: "", quote: invented, activity: "payroll_processing" });
      return found;
    });
    const out = await extractFacts([PAGE], "Jane Doe", ai);
    expect(out.failed_quotes).toEqual([]);
    expect(ai.calls).toHaveLength(2);
    expect(ai.calls[0].system).toBe(SYSTEM);
    expect(ai.calls[0].user).not.toMatch(/jane doe/i);
    expect(ai.calls[1].user).toContain(`- ${invented}`);
  });

  it("says when a passage still does not match", async () => {
    const ai = new FakeAI();
    const unlinked = [{ section: "", quote: "Never written", activity: "collections" }];
    ai.answers.set(ResumeFacts, { ...facts(), unlinked });
    const out = await extractFacts([PAGE], "Jane Doe", ai);
    expect(out.notes.at(-1)).toMatch(/^1 extracted passage did not match/);
  });
});
