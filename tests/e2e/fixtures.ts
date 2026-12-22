/** Each test file gets its own server and data, so the files can run side by side. */

import { fork } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Page } from "@playwright/test";
import { makePdf, resume } from "../helpers/pdfs";

interface Upload {
  name: string;
  content: Uint8Array;
}

const UPLOAD_AT_ONCE = 20;
const MANY = 120;
const LONG_NAME = "Maximiliana Konstantinopoulou-Featherstonehaugh Vandenberghe";
const SCAN = "A_scanned_file_with_a_very_long_name_and_no_spaces_that_keeps_going_Software_Engineer_Systems.pdf";

/** The pages every layout and accessibility test visits. */
export const PAGES = [
  "/",
  "/resumes",
  "/ranking",
  "/ranking/shortlist",
  "/candidate/1",
  "/candidate/2",
  "/questions",
  "/questions/2",
  "/scoring",
];

async function fewPeople(): Promise<Upload[]> {
  const people = [
    ["Jane Doe", "steel parts"],
    [LONG_NAME, "clients"],
    ["Bo Ray", "clients"],
  ];
  const files = people.map(async ([name, subject], i) => ({
    name: `${name}.pdf`,
    content: await makePdf(resume(name, { subject, email: `p${i}@example.com` })),
  }));
  return [...(await Promise.all(files)), { name: SCAN, content: await makePdf("", { imageOnly: true }) }];
}

function manyPeople(): Promise<Upload[]> {
  const letter = (number: number) => String.fromCharCode(65 + number);
  return Promise.all(
    Array.from({ length: MANY }, async (_, i) => {
      const name = `Person${letter(i % 26)} Lee${letter(Math.floor(i / 26))}`;
      return { name: `${name}.pdf`, content: await makePdf(resume(name, { email: `p${i}@example.com` })) };
    }),
  );
}

async function until(done: () => Promise<boolean>) {
  const end = Date.now() + 60_000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("The test data was not ready in time.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function call<T>(address: string, options?: RequestInit): Promise<T> {
  const reply = await fetch(address, options);
  if (!reply.ok) throw new Error(`${address}: ${reply.status} ${await reply.text()}`);
  return (await reply.json()) as T;
}

async function fill(site: string, files: Upload[]) {
  for (let i = 0; i < files.length; i += UPLOAD_AT_ONCE) {
    const form = new FormData();
    for (const { name, content } of files.slice(i, i + UPLOAD_AT_ONCE)) {
      form.append("files", new Blob([new Uint8Array(content)], { type: "application/pdf" }), name);
    }
    await call(`${site}/api/files`, { method: "POST", body: form });
  }
  type Files = { counts: { waiting: number } };
  await until(async () => (await call<Files>(`${site}/api/files?limit=1`)).counts.waiting === 0);
}

async function askFirst(site: string) {
  const { id } = await call<{ id: number }>(`${site}/api/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Who has at least 12 months issuing customer invoices for steel?" }),
  });
  await until(async () => (await call<{ status: string }>(`${site}/api/questions/${id}`)).status !== "running");
}

interface WorkerFixtures {
  /** A name for the data. Files that use different names never share a server. */
  data: string;
  people: "few" | "many";
  site: string;
}

export const test = base.extend<object, WorkerFixtures>({
  data: ["shared", { option: true, scope: "worker" }],
  people: ["few", { option: true, scope: "worker" }],
  site: [
    async ({ people, data }, provide) => {
      const folder = await mkdtemp(join(tmpdir(), `hiring-review-${data}-`));
      const server = fork(fileURLToPath(new URL("server.ts", import.meta.url)), {
        env: { ...process.env, NODE_ENV: "production", APP_ENV: "test", APP_PASSWORD: "", DATA_DIR: folder },
        execArgv: ["--disable-warning=ExperimentalWarning"],
        stdio: ["ignore", "pipe", "inherit", "ipc"],
      });
      try {
        const site = await new Promise<string>((resolve, reject) => {
          let output = "";
          server.stdout?.on("data", (text: Buffer) => {
            output += text.toString();
            const address = /READY (\S+)/.exec(output)?.[1];
            if (address) resolve(address);
          });
          server.once("exit", () => reject(new Error(`The app did not start. ${output}`)));
        });
        await fill(site, await (people === "many" ? manyPeople() : fewPeople()));
        if (people === "few") await askFirst(site);
        await provide(site);
      } finally {
        if (server.exitCode === null) {
          const stopped = new Promise((resolve) => server.once("exit", resolve));
          server.kill("SIGKILL");
          await stopped;
        }
        await rm(folder, { recursive: true, force: true });
      }
    },
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ site }, provide) => provide(site),
  page: async ({ page }, provide) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await provide(page);
    expect(problems).toEqual([]);
  },
});
export { expect };

/** Open a page and wait until its data is shown. */
export async function openPage(page: Page, path: string) {
  await page.goto(path);
  await page.locator("main h1").first().waitFor();
}

/** Where something is on the screen. Fails when it is not shown. */
export async function boxOf(locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Not on the screen.");
  return box;
}

/** How far the content is wider than its box. */
export const cutOff = (locator: ReturnType<Page["locator"]>) =>
  locator.evaluate((node) => node.scrollWidth - node.clientWidth);
