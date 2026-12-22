/**
 * Starts the built app on a free port with a stand-in for the AI, and prints its address.
 * Started by fixtures.ts, which sets DATA_DIR to a temporary folder.
 */

import { createServer } from "node:http";
import { registerHooks } from "node:module";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import next from "next";
import type { z } from "zod";

// The source files import each other as "@/name" and without an extension.
registerHooks({
  resolve(name, context, resolve) {
    const own = name.startsWith("@/") || (name.startsWith(".") && !context.parentURL?.includes("/node_modules/"));
    if (!own || /\.\w+$/.test(name)) return resolve(name, context);
    return resolve(
      `${name.startsWith("@/") ? new URL(`../../src/${name.slice(2)}`, import.meta.url) : name}.ts`,
      context,
    );
  },
});
const { FakeAI } = await import("../helpers/fake-ai");
const { ResumeFacts } = await import("@/server/facts");
const { Answer, Plan } = await import("@/server/qa/prompts");

const ai = new FakeAI();
ai.answers.set(Plan, { mode: "criterion", criterion: "materials_invoicing", minimum_months: 12, top: null });

/** The built app has its own copies of the schemas, so they are recognised by their fields. */
function sameSchema(schema: z.ZodType): z.ZodType {
  const fields = "shape" in schema ? Object.keys(schema.shape as object).join() : "";
  const found = [ResumeFacts, Plan, Answer].find((own) => Object.keys(own.shape).join() === fields);
  if (!found) throw new Error("Unexpected schema.");
  return found;
}
Object.assign(globalThis, {
  __hiringReviewProvider: {
    name: ai.name,
    model: ai.model,
    complete: async <T>(system: string, user: string, schema: z.ZodType<T>) =>
      schema.parse(await ai.complete(system, user, sameSchema(schema))),
  },
});

const app = next({ dev: false, dir: fileURLToPath(new URL("../..", import.meta.url)) });
await app.prepare();
const handle = app.getRequestHandler();
const server = createServer((request, response) => void handle(request, response));
server.listen(0, "127.0.0.1", () => {
  console.log(`READY http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
process.on("disconnect", () => process.exit()); // never outlive the tests
