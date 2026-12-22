import { globSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { BatchAnswer, Claim, MessageAnswer, PeopleAnswer, RankingAnswer } from "@/client/types";
import { ConfigurationError, Settings } from "@/server/config";
import { buildWorkbook } from "@/server/export";
import { ResumeFacts } from "@/server/facts";
import { ProviderError } from "@/server/providers";
import { Answer, Plan } from "@/server/qa/prompts";
import { LIMITS } from "@/server/qa/service";
import { Client, temporaryFolder, type Upload } from "../helpers/client";
import { FakeAI } from "../helpers/fake-ai";
import { makePdf, resume } from "../helpers/pdfs";

const PLAN = { mode: "criterion", criterion: "materials_invoicing", minimum_months: 12, top: null };
const NO_PLAN = { criterion: null, minimum_months: null, top: null };

let ai: FakeAI;
let client: Client;
const opened: Client[] = [];

function open(settings: Partial<Settings> = {}, provider: FakeAI | null = new FakeAI()): Client {
  const made = new Client(settings, provider);
  opened.push(made);
  return made;
}

beforeEach(() => {
  ai = new FakeAI();
  client = open({}, ai);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const one of opened.splice(0)) await one.close();
});

async function pdf(name = "Jane Doe", options: Parameters<typeof resume>[1] = {}): Promise<Upload> {
  const sum = Array.from(name).reduce((total, char) => total + (char.codePointAt(0) ?? 0), 0);
  const email = `${name.split(" ")[0].toLowerCase()}@example.com`;
  const text = resume(name, { email, ...options }).replace("555-0100", `555-${(sum % 9000) + 1000}`);
  return [`${name}.pdf`, await makePdf(text)];
}
const scan = async (name = "scan.pdf"): Promise<Upload> => [name, await makePdf("", { imageOnly: true })];
const bytes = (text: string) => new TextEncoder().encode(text);
const people = (count: number) =>
  Promise.all(
    Array.from({ length: count }, (_, i) =>
      pdf(`Person${String.fromCharCode(65 + i)} Lee`, { email: `p${i}@example.com` }),
    ),
  );

function claim(text: string, quote: string | null = null, source = "resume") {
  const citations = quote ? [{ section: "Professional Experience", quote }] : [];
  return { refusal: "none", claims: [{ text, label: "Documented", source, citations }] };
}

async function workbook(from: Client): Promise<ExcelJS.Workbook> {
  return load(await (await from.get("export")).arrayBuffer());
}
async function load(content: ArrayBuffer | Uint8Array): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(new Uint8Array(content).buffer);
  return book;
}
function cell(book: ExcelJS.Workbook, tab: string, row: number, column: number): ExcelJS.CellValue {
  const sheet = book.getWorksheet(tab);
  if (!sheet) throw new Error(`No tab ${tab}`);
  return sheet.getRow(row).getCell(column).value;
}
const databaseFiles = (folder: string) => globSync(join(folder, "**/*.{pdf,sqlite,sqlite-wal,sqlite-shm}"));

describe("resumes", () => {
  test("upload, score and evidence", async () => {
    await client.upload(await pdf());
    await client.settle();
    const row = (await client.ranking()).candidates[0];
    expect(row).toMatchObject({ rank: 1, name: "Jane Doe", total: "100.00", ar_score: "75.00" });
    expect(row.vendor_ap.rating).toBe("Yes");
    expect(row.meets_both_gates).toBe(true);
    const evidence = (await client.candidate(row.id)).score.materials_invoicing.evidence[0];
    expect(evidence).toMatchObject({
      quote: "Prepared customer invoices for steel products shipped to fabricators",
      page: 1,
      tenure: "69 months",
    });
    expect(await (await client.get(`files/${row.id}/pdf`)).text()).toMatch(/^%PDF/);
  });

  test("unreadable files are listed with a reason and never scored", async () => {
    await client.upload(
      await pdf(),
      await scan(),
      ["locked.pdf", await makePdf(resume(), { password: "x" })],
      ["broken.pdf", bytes("%PDF-1.7 broken")],
      ["notes.pdf", bytes("just text")],
      ["empty.pdf", new Uint8Array()],
    );
    const files = (await client.settle()).filter((f) => f.status === "unreadable");
    const reasons = Object.fromEntries(files.map((f) => [f.filename, f.reason]));
    expect(reasons["scan.pdf"]).toContain("scanned image");
    expect(reasons["locked.pdf"]).toContain("password");
    expect(reasons["broken.pdf"]).toContain("damaged");
    expect(reasons["notes.pdf"]).toContain("not a PDF");
    expect(reasons["empty.pdf"]).toContain("empty");
    const ranking = await client.ranking();
    expect(ranking.candidates.map((c) => c.name)).toEqual(["Jane Doe"]);
    expect(ranking.not_assessed).toHaveLength(5);
  });

  test("an AI failure is not a zero and can be retried", async () => {
    ai.answers.set(ResumeFacts, new ProviderError("Rate limit reached."));
    await client.upload(await pdf());
    expect((await client.settle())[0].status).toBe("failed");
    expect((await client.ranking()).candidates).toEqual([]);
    ai.answers.clear();
    expect((await client.send("POST", "files/1/retry")).status).toBe(200);
    expect((await client.settle())[0].status).toBe("done");
    expect((await client.send("POST", "files/1/retry")).status).toBe(409);
  });

  test("a missing setup is explained", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    const unset = open({}, null);
    expect((await (await unset.get("status")).json()).problem).toContain("ANTHROPIC_API_KEY");
    await unset.upload(await pdf());
    expect((await unset.settle())[0].reason).toContain("ANTHROPIC_API_KEY");
  });

  test("duplicates", async () => {
    const first = await pdf();
    await client.upload(first);
    expect((await client.upload(["copy.pdf", first[1]]))[0].duplicate_of).toBe("Jane Doe.pdf");
    await client.upload(["Jane Doe v2.pdf", await makePdf(resume("Jane Doe", { extra: "Updated" }))]);
    await client.settle();
    const rows = (await client.ranking()).candidates;
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.flags[0]).toContain("same person");
  });

  test("contact details and the name are not sent for scoring", async () => {
    await client.upload(await pdf());
    await client.settle();
    const sent = ai.calls.find((call) => call.schema === ResumeFacts)?.user ?? "";
    expect(sent).toContain("Billing Clerk");
    expect(sent).not.toMatch(/Jane Doe|@example\.com|555-/);
  });

  test("the same file sent many times at once is added once", async () => {
    const file = await pdf();
    const results = await Promise.all(Array.from({ length: 16 }, () => client.upload(file)));
    const kinds = results.map(([one]) => one.result).sort();
    expect(kinds).toEqual(["added", ...Array.from({ length: 15 }, () => "duplicate")]);
  });

  test("limits and deletion", async () => {
    const data_dir = temporaryFolder();
    const small = open({ data_dir, max_file_mb: 1, max_files: 2 });
    await small.upload(["big.pdf", bytes(`%PDF-${"x".repeat(1_100_000)}`)], await pdf());
    expect((await small.settle()).at(-1)?.reason).toContain("larger than 1 MB");
    expect((await small.sendFiles(await pdf("Ann Lee"))).status).toBe(413);
    await small.ask("Jane Doe payroll?");
    expect((await small.delete("files/2")).status).toBe(200);
    expect(await (await small.get("questions")).json()).toEqual([]);
    expect(readdirSync(join(data_dir, "uploads"))).toHaveLength(1);
    expect((await small.delete("files/2")).status).toBe(404);
  });

  test("a deleted resume leaves nothing on disk", async () => {
    const data_dir = temporaryFolder();
    const one = open({ data_dir });
    await one.upload(await pdf("Zebedee Quill"));
    await one.settle();
    await one.ask("What did Zebedee Quill do?");
    const found = () => databaseFiles(data_dir).some((path) => readFileSync(path).includes("Zebedee"));
    expect(found()).toBe(true);
    await one.delete("files/1");
    expect(databaseFiles(data_dir).length).toBeGreaterThan(0);
    expect(found()).toBe(false);
  });

  test("the original can be viewed only if it is a PDF", async () => {
    await client.upload(await pdf(), await scan(), ["page.pdf", bytes("<html><script>alert(1)</script>")]);
    const files = await client.settle();
    expect(files.map((f) => f.viewable)).toEqual([false, true, true]);
    for (const { id, viewable } of files) {
      const reply = await client.get(`files/${id}/pdf`);
      expect(reply.status).toBe(viewable ? 200 : 404);
      expect(reply.headers.get("x-content-type-options")).toBe("nosniff");
      if (viewable) {
        expect(reply.headers.get("content-type")).toBe("application/pdf");
        expect(await reply.text()).toMatch(/^%PDF-/);
      }
    }
  });

  test("file names are kept, without folders, and are safe in a header", async () => {
    const [, content] = await pdf();
    await client.upload(["../../José's (CV).pdf", content]);
    expect((await client.settle())[0].filename).toBe("José's (CV).pdf");
    const header = (await client.get("files/1/pdf")).headers.get("content-disposition");
    expect(header).toBe("inline; filename*=utf-8''Jos%C3%A9%27s%20%28CV%29.pdf");
    await client.upload(["plain.pdf", (await pdf("Ann Lee"))[1]]);
    await client.settle();
    const plain = (await client.get("files/2/pdf")).headers.get("content-disposition");
    expect(plain).toBe('inline; filename="plain.pdf"');
  });

  test("lists come in pages", async () => {
    await client.upload(...(await people(7)));
    await client.settle();
    const [first, second] = [await client.ranking({ limit: 5 }), await client.ranking({ limit: 5, offset: 5 })];
    expect([first.candidates.length, second.candidates.length, first.total]).toEqual([5, 2, 7]);
    expect((await client.post("ranking", { limit: 101 })).status).toBe(422);
    const files = await (await client.get("files?limit=3&search=persona")).json();
    expect(files.files.map((f: { filename: string }) => f.filename)).toEqual(["PersonA Lee.pdf"]);
    expect(files.counts.all).toBe(7);
    for (const query of ["limit=101", "limit=0", "limit=", "offset=-1", "state=odd", `search=${"x".repeat(101)}`]) {
      expect((await client.get(`files?${query}`)).status).toBe(422);
    }
    const detail = await client.candidate(first.candidates[0].id);
    expect(detail).toMatchObject({ previous: null, next: first.candidates[1].id, ranked: 7 });
  });
});

describe("corrections", () => {
  test("a correction recalculates and keeps a record", async () => {
    await client.upload(await pdf("Jane Doe", { subject: "clients" }));
    await client.settle();
    expect((await client.candidate(1)).score.total).toBe("67.50");
    const path = "jobs.0.duties.0.invoice_subject";
    const body = { path, value: "physical", note: "Confirmed by phone", reviewer: "Sam" };
    const changed = await (await client.post("candidates/1/corrections", body)).json();
    expect(changed.score.total).toBe("100.00");
    const [record] = changed.corrections;
    expect(record).toMatchObject({ old: "unclear", new: "physical", total_before: "67.50", total_after: "100.00" });
    const undone = await (await client.delete(`candidates/1/corrections/${record.id}`)).json();
    expect(undone.score.total).toBe("67.50");
    expect(undone.corrections[0].undone_at).toBeTruthy();
    expect((await client.delete(`candidates/1/corrections/${record.id}`)).status).toBe(422);
  });

  test.each([
    ["jobs.0.duties.0.invoice_subject", "gold"],
    ["jobs.0.start_text", "whenever"],
    ["jobs.0.start_text", "Present"],
    ["jobs.9.start_text", "May 2020"],
    ["total", "100"],
    ["jobs.0.employer", "Other"],
    ["excel.0.kind", null],
  ])("an invalid correction is refused: %s = %s", async (path, value) => {
    await client.upload(await pdf());
    await client.settle();
    const reply = await client.post("candidates/1/corrections", { path, value, note: "n", reviewer: "r" });
    expect(reply.status).toBe(422);
    expect((await client.candidate(1)).corrections).toEqual([]);
  });
});

describe("questions", () => {
  async function ready(...files: Upload[]) {
    await client.upload(...files);
    await client.settle();
  }
  const firstClaim = async (question: string): Promise<Claim> =>
    ((await client.ask(question, 1)).answer as PeopleAnswer).people[0].claims[0];

  test("a batch question covers every resume", async () => {
    const services = await pdf("Bo Ray", { subject: "consulting services" });
    await ready(await pdf(), await pdf("Ann Lee", { subject: "clients" }), services, await scan());
    ai.answers.set(Plan, PLAN);
    const question = "Who has at least 12 months issuing customer invoices for physical products?";
    const answer = (await client.ask(question)).answer as BatchAnswer;
    expect(answer.reviewed).toBe(3);
    expect(answer.not_assessed.map((f) => f.filename)).toEqual(["scan.pdf"]);
    expect(answer.counts).toEqual({ Documented: 1, Uncertain: 2, "Not found in reviewed documents": 0 });
    const [best] = answer.people[0].claims;
    expect(best.text).toContain("69 months");
    expect(best.citations[0].section).toBeTruthy();
  });

  test("minimum months in the question are applied", async () => {
    await ready(await pdf());
    ai.answers.set(Plan, { ...PLAN, minimum_months: 70 });
    expect(((await client.ask("70 months of invoicing?")).answer as BatchAnswer).counts.Documented).toBe(0);
  });

  test("an open batch question checks each resume and reports failures", async () => {
    await ready(await pdf(), await pdf("Ann Lee"), await pdf("Bo Ray"));
    ai.answers.set(Answer, (message: string) =>
      message.includes("Ann Lee") ? new ProviderError("Timed out.") : undefined,
    );
    const item = await client.ask("Who used weekly payroll?");
    const answer = item.answer as BatchAnswer;
    expect([answer.reviewed, item.done, item.total]).toEqual([2, 3, 3]);
    expect(answer.not_assessed[0]).toEqual({ filename: "Ann Lee.pdf", reason: "Timed out." });
  });

  test("an unexpected error fails the question, not the app", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await ready(await pdf(), await pdf("Ann Lee"));
    ai.answers.set(Answer, new Error("private detail"));
    const item = await client.ask("Who used weekly payroll?");
    expect(item.status).toBe("failed");
    expect((item.answer as MessageAnswer).message).toBe("An unexpected error occurred. Try again.");
    log.mockRestore();
  });

  test("a large open question waits for confirmation", async () => {
    client = open({ confirm_above: 1 }, ai);
    await ready(await pdf(), await pdf("Ann Lee"));
    const waiting = await client.ask("Who knows SAP?");
    expect(waiting).toMatchObject({ status: "needs_confirmation", total: 2 });
    expect(ai.calls.some((call) => call.schema === Answer)).toBe(false);
    expect((await client.send("POST", `questions/${waiting.id}/confirm`)).status).toBe(200);
    expect((await client.send("POST", `questions/${waiting.id}/confirm`)).status).toBe(409);
    await client.services.questions.idle();
    expect((await (await client.get(`questions/${waiting.id}`)).json()).status).toBe("done");
  });

  test("citations are checked", async () => {
    await ready(await pdf());
    ai.answers.set(Answer, claim("Billing Clerk since March 2021", "Billing Clerk, Bayou Steel Supply"));
    let got = await firstClaim("Current job?");
    expect(got.label).toBe("Documented");
    expect(got.citations[0].section).toBe("Professional Experience");

    ai.answers.set(Answer, claim("Was chief executive", "Chief Executive Officer"));
    got = await firstClaim("Current job?");
    expect(got.label).toBe("Uncertain");
    expect(got.text).toContain("withheld");
    expect(got.text.toLowerCase()).not.toContain("chief");

    ai.answers.set(Answer, claim("Processed payroll for 400 employees", "Processed weekly payroll for 40 employees"));
    got = await firstClaim("Payroll?");
    expect(got.label).toBe("Uncertain");
    expect(got.warning).toContain("400");

    ai.answers.set(Answer, claim("Total is 12.00", null, "calculated"));
    expect((await firstClaim("Score?")).text).toContain("withheld");
  });

  test("a named candidate is answered from their resume", async () => {
    await ready(await pdf(), await pdf("Ann Lee"));
    const answer = (await client.ask("What did Ann Lee do most recently?")).answer as PeopleAnswer;
    expect(answer.kind).toBe("people");
    expect(answer.people.map((p) => p.name)).toEqual(["Ann Lee"]);
  });

  test("a ranking question uses the calculated ranking", async () => {
    await ready(await pdf(), await pdf("Ann Lee", { subject: "clients" }));
    ai.answers.set(Plan, { ...NO_PLAN, mode: "ranking", top: 1 });
    const answer = (await client.ask("Who is top?")).answer as RankingAnswer;
    expect(answer.rows.map((r) => r.name)).toEqual(["Jane Doe"]);
  });

  test("questions about personal traits are declined", async () => {
    await ready(await pdf());
    ai.answers.set(Plan, { ...PLAN, mode: "declined" });
    expect(((await client.ask("Who is youngest?")).answer as MessageAnswer).message).toContain("personal traits");
  });

  test("off topic questions are flagged and never checked on every resume", async () => {
    await ready(await pdf(), await pdf("Ann Lee"));
    const flag = async (question: string, id: number | null = null) =>
      ((await client.ask(question, id)).answer as MessageAnswer).flag;
    ai.answers.set(Plan, { ...NO_PLAN, mode: "off_topic" });
    const before = ai.calls.length;
    const answer = (await client.ask("What is the weather today?")).answer as MessageAnswer;
    expect(answer.flag).toBe("Off topic");
    expect(answer.message).toContain("not about the candidates");
    expect(ai.calls).toHaveLength(before + 1); // only the plan
    ai.answers.set(Answer, { refusal: "off_topic", claims: [] });
    expect(await flag("Who won the World Cup?", 1)).toBe("Off topic");
    ai.answers.set(Plan, { ...NO_PLAN, mode: "declined" });
    expect(await flag("Rank them by age")).toBe("Declined");
    ai.answers.set(Plan, { ...NO_PLAN, mode: "per_resume" });
    expect(await flag("Something odd")).toBe("Off topic");
  });

  test("long answers and exports stay bounded", async () => {
    await ready(...(await people(4)));
    ai.answers.set(Plan, { ...NO_PLAN, mode: "criterion", criterion: "payroll" });
    const usual = LIMITS.listed;
    LIMITS.listed = 2;
    try {
      const answer = (await client.ask("Who has done payroll?")).answer as BatchAnswer;
      expect(answer.reviewed).toBe(4);
      expect(Object.values(answer.counts).reduce((a, b) => a + b)).toBe(4);
      expect(answer.people).toHaveLength(2);
    } finally {
      LIMITS.listed = usual;
    }
    const book = await load(await buildWorkbook(client.services.reviews, 3));
    const names = ["Ranking", "Ranking 2"].flatMap((tab) => [2, 3].map((row) => cell(book, tab, row, 2)));
    expect(names).toEqual((await client.ranking()).candidates.map((c) => c.name));
  });
});

describe("export and scoring rules", () => {
  test("Excel export", async () => {
    await client.upload(await pdf(), await pdf("Ann Lee", { subject: "clients" }), await scan("=cmd.pdf"));
    await client.settle();
    const book = await workbook(client);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["Ranking", "Evidence", "Scoring Rules"]);
    expect([1, 2, 14].map((column) => cell(book, "Ranking", 2, column))).toEqual([1, "Jane Doe", 100]);
    expect(cell(book, "Ranking", 3, 14)).toBe(67.5);
    expect(cell(book, "Ranking", 4, 1)).toBe("Not assessed");
    expect(cell(book, "Ranking", 4, 14)).toBeNull();
    expect(cell(book, "Ranking", 4, 15)).toContain("scanned");
    for (const sheet of book.worksheets) {
      sheet.eachRow((row) => row.eachCell((one) => expect(one.type).not.toBe(ExcelJS.ValueType.Formula)));
    }
  });

  test("turning checks off ranks everyone again", async () => {
    await client.upload(await pdf(), await pdf("Ann Lee", { subject: "clients" }));
    await client.settle();
    const calls = ai.calls.length;
    const standard = (await client.ranking()).candidates;
    expect(await (await client.get("scoring")).json()).toEqual({ off: [] });
    const off = ["accounting_degree", "materials_invoicing"];
    expect(await (await client.put("scoring", { off })).json()).toEqual({ off });
    const ranked = (await client.ranking()).candidates;
    expect(ranked.map((p) => [p.rank, p.name, p.total, p.maximum])).toEqual([
      [1, "Jane Doe", "35.00", "35.00"],
      [1, "Ann Lee", "35.00", "35.00"],
    ]);
    expect(ranked[0].materials_invoicing.counted).toBe(false);
    expect(ranked[1].flags).toEqual([]);
    expect((await (await client.post("overview")).json()).off).toEqual(off);
    const book = await workbook(client);
    expect([5, 14].map((column) => cell(book, "Ranking", 2, column))).toEqual(["Not counted", 35]);
    expect(cell(book, "Scoring Rules", 2, 3)).toContain("Customer materials invoicing");
    ai.answers.set(Plan, { ...NO_PLAN, mode: "ranking", top: 5 });
    expect(((await client.ask("Who is on top?")).answer as RankingAnswer).method).toContain("Turned off");
    await client.put("scoring", { off: [] });
    expect((await client.ranking()).candidates).toEqual(standard);
    expect(ai.calls.filter((call) => call.schema === ResumeFacts)).toHaveLength(calls); // no resume was read again
  });

  test("scoring choices are checked and kept", async () => {
    const data_dir = temporaryFolder();
    const before = open({ data_dir });
    await before.upload(await pdf());
    await before.settle();
    const everything = ["materials_invoicing", "ar_follow_through", "payroll"];
    for (const off of [everything, ["vendor_ap"], ["tenure"], "payroll", [1]]) {
      expect((await before.put("scoring", { off })).status).toBe(422);
    }
    expect(await (await before.get("scoring")).json()).toEqual({ off: [] });
    expect((await before.ranking()).candidates[0].total).toBe("100.00");
    await before.put("scoring", { off: ["payroll"] });
    await before.upload(await pdf("Ann Lee"));
    await before.settle();
    await before.close();
    const after = open({ data_dir });
    expect((await after.ranking()).candidates.map((p) => p.total)).toEqual(["75.00", "75.00"]);
  });
});

describe("restarts", () => {
  test("work continues after a restart", async () => {
    const data_dir = temporaryFolder();
    const before = open({ data_dir });
    await before.upload(await pdf());
    await before.settle();
    before.services.reviews.store.updateFile(1, { status: "processing", facts: null });
    before.services.reviews.store.addQuestion("Stopped?", null);
    await before.close();
    const after = open({ data_dir });
    expect((await after.settle())[0].status).toBe("done");
    expect((await (await after.get("questions/1")).json()).status).toBe("failed");
  });

  test("a change to the scoring code scores everyone again", async () => {
    const data_dir = temporaryFolder();
    const before = open({ data_dir });
    await before.upload(await pdf());
    await before.settle();
    const { store } = before.services.reviews;
    store.run("UPDATE ranking SET minus = 0");
    store.saveSetting("ranking_version", "older code");
    await before.close();
    const after = open({ data_dir });
    expect((await after.ranking()).candidates[0].rank).toBe(1);
    expect(after.services.reviews.index.groups()[0].minus).toBe(-10000);
  });
});

describe("safety", () => {
  test("the password protects everything", async () => {
    const locked = open({ password: "right" });
    for (const path of ["files", "ranking", "export", "candidates/1", "questions", "files/1/pdf", "scoring", "odd"]) {
      expect((await locked.get(path)).status).toBe(401);
    }
    expect((await locked.put("scoring", { off: [] })).status).toBe(401);
    expect(await (await locked.get("status")).json()).toEqual({ signed_in: false, password_required: true });
    for (const forged of ["9999999999.forged", "9999999999.", "9999999999", ".", ""]) {
      locked.cookie = `session=${forged}`;
      expect((await locked.get("files")).status).toBe(401);
    }
    locked.cookie = "";
    expect((await locked.post("login", { password: "wrong" })).status).toBe(401);
    const reply = await locked.post("login", { password: "right" });
    expect(reply.status).toBe(200);
    expect(reply.headers.get("set-cookie")).toMatch(/; HttpOnly; Max-Age=43200; Path=\/; SameSite=strict$/);
    expect((await locked.get("files")).status).toBe(200);
    const { cookie } = locked;
    await locked.send("POST", "logout");
    expect((await locked.get("files")).status).toBe(401);
    locked.cookie = cookie;
    vi.useFakeTimers({ now: Date.now() + 12 * 60 * 60 * 1000 + 1000, toFake: ["Date"] });
    expect((await locked.get("files")).status).toBe(401); // signed in too long ago
    vi.useRealTimers();
    for (let i = 0; i < 10; i++) await locked.post("login", { password: "wrong" });
    expect((await locked.post("login", { password: "right" })).status).toBe(429);
  });

  test("production needs a password", () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("APP_PASSWORD", undefined);
    expect(() => Settings.fromEnv()).toThrow(ConfigurationError);
  });

  test("https is enforced in production", async () => {
    const live = open({ password: "local-test", production: true });
    expect((await live.get("health")).headers.get("strict-transport-security")).toContain("max-age");
    const reply = await live.post("login", { password: "local-test" });
    expect(reply.headers.get("set-cookie")).toContain("; Secure");
  });

  test("every reply has safe headers", async () => {
    for (const path of ["health", "files", "odd", "candidates/9"]) {
      const { headers } = await client.get(path);
      expect(headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("cache-control")).toBe("no-store");
    }
  });

  test("pages never insert text as markup", () => {
    const files = globSync("src/{app,client,components}/**/*.{ts,tsx}");
    expect(files.length).toBeGreaterThan(5);
    const unsafe = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/i;
    for (const path of files) expect(readFileSync(path, "utf8"), path).not.toMatch(unsafe);
  });

  test("other websites cannot change data", async () => {
    const headers = { "sec-fetch-site": "cross-site" };
    expect((await client.post("questions", { question: "Who?" }, headers)).status).toBe(403);
    expect((await client.get("files", headers)).status).toBe(200);
    const plain = await client.send("POST", "questions", '{"question": "Who?"}', { "content-type": "text/plain" });
    expect(plain.status).toBe(422);
  });

  test("resume markup is never served as a page", async () => {
    const content = await makePdf(resume("Jane <script>alert(1)</script> Doe"));
    await client.upload(["<img src=x onerror=alert(1)>.pdf", content]);
    await client.settle();
    const { headers } = await client.post("ranking");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("oversized requests are refused before sign-in and before they are read", async () => {
    const locked = open({ password: "local-test" });
    expect((await locked.post("login", { password: "x".repeat(70_000) })).status).toBe(413);
    const json = { "content-type": "application/json" };
    const body = '{"password": "x"}';
    expect((await locked.send("POST", "login", body, { ...json, "transfer-encoding": "chunked" })).status).toBe(411);
    expect((await locked.post("login", { password: "local-test" })).status).toBe(200);
    const huge = { ...json, "content-length": String(20 * 11 * 1024 * 1024 + 1) };
    expect((await locked.send("POST", "files", body, huge)).status).toBe(413);
  });

  test("uploads are limited in number and must contain files", async () => {
    const many = Array.from({ length: 21 }, (_, i): Upload => [`${i}.pdf`, bytes(String(i))]);
    expect((await client.sendFiles(...many)).status).toBe(413);
    expect((await client.sendFiles()).status).toBe(422);
    const text = new FormData();
    text.append("files", "text");
    expect((await client.send("POST", "files", text)).status).toBe(422);
    expect((await client.settle()).length).toBe(0);
  });

  test("impossible numbers are refused politely", async () => {
    const huge = 10 ** 30;
    expect((await client.get(`candidates/1${"0".repeat(30)}`)).status).toBe(422);
    expect((await client.get("candidates/one")).status).toBe(422);
    expect((await client.post("questions", { question: "Who is this?", file_id: huge })).status).toBe(422);
    expect((await client.post("ranking", { only: [huge] })).status).toBe(422);
    expect((await client.post("ranking", { exclude: Array.from({ length: 5001 }, () => 1) })).status).toBe(422);
  });

  test("unknown addresses, methods and records are refused", async () => {
    expect((await client.get("odd")).status).toBe(404);
    expect((await client.put("files", {})).status).toBe(405);
    for (const path of ["files/9/pdf", "candidates/9", "questions/9"]) {
      expect((await client.get(path)).status).toBe(404);
    }
    expect((await client.post("questions", { question: "  a " })).status).toBe(422);
    expect((await client.post("questions", { question: "Who?", file_id: 9 })).status).toBe(404);
  });
});
