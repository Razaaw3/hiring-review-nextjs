/**
 * Compare extraction and scoring with a hand-checked answer key. Uses the real AI.
 *
 * Usage: npm run evaluate -- <resume folder> <answer key.json> [--runs 2]
 *
 * The answer key maps a file name to expected results. Leave out anything not checked:
 * {"Jane Doe.pdf": {"materials_invoicing": "Yes", "payroll": "No", "accounting_degree": "Met"}}
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadEnvFile, Settings } from "@/server/config";
import { extractFacts } from "@/server/extraction/service";
import { candidateName } from "@/server/ingest/identity";
import { readPdf } from "@/server/ingest/reader";
import { createProvider, type Provider } from "@/server/providers";
import { scoreResume } from "@/server/scoring/rules";

type Result = Record<string, string | number>;

async function assess(folder: string, name: string, provider: Provider): Promise<Result> {
  const read = await readPdf(new Uint8Array(readFileSync(join(folder, name))));
  const verified = await extractFacts(read.pages, candidateName(read.text, name), provider);
  const score = scoreResume(verified.facts);
  return {
    materials_invoicing: score.materials_invoicing.rating,
    ar_follow_through: score.ar_follow_through.rating,
    payroll: score.payroll.rating,
    vendor_ap: score.vendor_ap.rating,
    accounting_degree: score.accounting_degree.status,
    advanced_excel: score.advanced_excel.status,
    total: score.total.toFixed(2),
    unmatched_quotes: verified.failed_quotes.length,
  };
}

async function assessAll(folder: string, names: string[], provider: Provider, atOnce: number) {
  const results = new Map<string, Result>();
  const waiting = [...names];
  const work = async () => {
    for (let name = waiting.shift(); name !== undefined; name = waiting.shift()) {
      results.set(name, await assess(folder, name, provider));
    }
  };
  await Promise.all(Array.from({ length: atOnce }, work));
  return results;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: "string", default: "1" } },
});
const [folder, keyFile] = positionals;
if (!folder || !keyFile) throw new Error("Usage: npm run evaluate -- <resume folder> <answer key.json> [--runs 2]");
loadEnvFile();
const settings = Settings.fromEnv();
const provider = createProvider(settings);
const key = JSON.parse(readFileSync(keyFile, "utf8")) as Record<string, Record<string, string>>;
const names = Object.keys(key);

const first = await assessAll(folder, names, provider, settings.concurrency);
let checked = 0;
let correct = 0;
for (const name of names) {
  for (const [field, expected] of Object.entries(key[name])) {
    checked += 1;
    const got = first.get(name)?.[field];
    if (got === expected) correct += 1;
    else console.log(`${name}: ${field} expected ${expected}, got ${got}`);
  }
}
console.log(`\n${correct} of ${checked} results match the answer key.`);
console.log(
  `Quotes that did not match a resume: ${[...first.values()].reduce((n, r) => n + Number(r.unmatched_quotes), 0)}`,
);
for (let run = 2; run <= Number(values.runs); run += 1) {
  const again = await assessAll(folder, names, provider, settings.concurrency);
  const changed = names.filter((name) => again.get(name)?.total !== first.get(name)?.total);
  console.log(`Run ${run}: ${changed.length} totals differ from run 1 ${changed.join(", ")}`);
}
process.exitCode = correct === checked ? 0 : 1;
