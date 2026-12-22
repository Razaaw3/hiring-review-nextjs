/** The HTTP API. Every request to /api goes through `handle`. */

import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Services } from "./app";
import { InvalidCorrection } from "./corrections";
import { buildWorkbook } from "./export";
import { InvalidRules } from "./reviews";
import { COOKIE, HttpError, SESSION_SECONDS } from "./sessions";
import type { FileRecord } from "./store";
import { candidateView } from "./views";

const MAX_BODY_BYTES = 64 * 1024; // any request except an upload
const MAX_FILES_PER_UPLOAD = 20;
const MAX_PAGE = 100;
const MEGABYTE = 1024 * 1024;
const PUBLIC = new Set(["/api/login", "/api/status", "/api/health"]);
const HEADERS = {
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};
const INVALID = "Check the values and try again.";

// What requests may contain
const length = (text: string) => Array.from(text).length; // characters, not UTF-16 units
const limited = (most: number) => z.string().refine((text) => length(text) <= most);
const trimmed = (least: number, most: number) =>
  z
    .string()
    .trim()
    .refine((text) => length(text) >= least && length(text) <= most);
const ShortText = trimmed(1, 500);
const Id = z.number().int().min(1); // int() also refuses numbers too large to be real records
const Ids = z.array(Id).max(5000);
const Offset = z.number().int().min(0);
const Limit = z.number().int().min(1).max(MAX_PAGE);
const digits = z.string().regex(/^\d+$/).transform(Number);

const RankingSearch = z.object({
  search: limited(100).default(""),
  filter: z.enum(["all", "gates", "check"]).default("all"),
  only: Ids.nullable().default(null),
  exclude: Ids.default([]),
  offset: Offset.default(0),
  limit: Limit.default(50),
});
const FileSearch = z.object({
  state: z.enum(["all", "done", "waiting", "problem"]).default("all"),
  search: limited(100).default(""),
  offset: digits.pipe(Offset).default(0),
  limit: digits.pipe(Limit).default(50),
});
const Seen = z.object({ opened: Ids.default([]), starred: Ids.default([]) });
const Login = z.object({ password: z.string() });
const Question = z.object({ question: trimmed(3, 1000), file_id: Id.nullable().default(null) });
const Correction = z.object({
  path: ShortText,
  value: limited(100).nullable(),
  note: ShortText,
  reviewer: ShortText,
});
const Rules = z.object({ off: z.array(ShortText).max(10) });

interface Call {
  request: Request;
  services: Services;
  ids: number[];
}
type Work = (call: Call) => unknown;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(422, INVALID);
  return result.data;
}

/** The JSON body. Any other content type is refused, because other websites can send those without permission. */
async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new HttpError(422, INVALID);
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new HttpError(422, INVALID);
  }
  return parse(schema, value);
}

function sessionCookie(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}

function setCookie(value: string, seconds: number, secure: boolean): HeadersInit {
  const parts = [`${COOKIE}=${value}`, "HttpOnly", `Max-Age=${seconds}`, "Path=/", "SameSite=strict"];
  return { "Set-Cookie": [...parts, ...(secure ? ["Secure"] : [])].join("; ") };
}

/** Refuse a body that is too large, or of unknown size, before any of it is read. */
function checkBodySize(request: Request, limit: number): void {
  const size = request.headers.get("content-length");
  if (size === null && request.headers.has("transfer-encoding")) {
    throw new HttpError(411, "The request must state its size.");
  }
  if (size !== null && !(/^\d+$/.test(size) && Number(size) <= limit)) {
    throw new HttpError(413, "The request is too large.");
  }
}

function findFile({ services, ids }: Call, id = ids[0]): FileRecord {
  const file = services.reviews.store.file(id);
  if (!file) throw new HttpError(404, "This resume was not found.");
  return file;
}

function findQuestion({ services, ids }: Call) {
  const item = services.reviews.store.question(ids[0]);
  if (!item) throw new HttpError(404, "This question was not found.");
  return item;
}

/** The last part of a path, so a file name can never point to a folder. */
function baseName(name: string): string {
  const parts = name.split("/").filter((part) => part && part !== ".");
  return parts.at(-1) ?? "";
}

function inlineName(filename: string): string {
  const encoded = encodeURIComponent(filename.toWellFormed()).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return encoded === filename ? `inline; filename="${filename}"` : `inline; filename*=utf-8''${encoded}`;
}

const status: Work = ({ request, services: { reviews, sessions, settings } }) => {
  const signed_in = sessions.valid(sessionCookie(request));
  const reply = { signed_in, password_required: Boolean(settings.password) };
  if (!signed_in) return reply;
  const active = reviews.provider;
  return { ...reply, model: active ? `${active.name}: ${active.model}` : null, problem: reviews.providerError };
};

const login: Work = async ({ request, services: { sessions, settings } }) => {
  const { password } = await body(request, Login);
  if (!sessions.checkPassword(password)) throw new HttpError(401, "The password is not correct.");
  const headers = setCookie(sessions.create(), SESSION_SECONDS, settings.production);
  return Response.json({ signed_in: true }, { headers });
};

const logout: Work = ({ services: { settings } }) =>
  Response.json({ signed_in: false }, { headers: setCookie("", 0, settings.production) });

const listFiles: Work = ({ request, services: { reviews } }) => {
  const query = parse(FileSearch, Object.fromEntries(new URL(request.url).searchParams));
  const [found, total] = reviews.store.listFiles(query.state, query.search, query.offset, query.limit);
  const files = found.map(({ sha256, ...file }) => ({ ...file, viewable: reviews.store.viewable(sha256) }));
  return { files, total, counts: reviews.store.fileCounts() };
};

const upload: Work = async ({ request, services: { reviews, settings } }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(422, INVALID);
  }
  const files = form.getAll("files").filter((item) => typeof item !== "string");
  if (files.length === 0 || files.length !== form.getAll("files").length) throw new HttpError(422, INVALID);
  if (files.length > MAX_FILES_PER_UPLOAD) {
    throw new HttpError(413, `Upload at most ${MAX_FILES_PER_UPLOAD} files at a time.`);
  }
  if (reviews.store.fileCounts().all + files.length > settings.max_files) {
    throw new HttpError(413, `The limit is ${settings.max_files} resumes.`);
  }
  const most = settings.max_file_mb * MEGABYTE + 1; // one byte too many is enough to see that it is too large
  const results = [];
  for (const file of files) {
    const content = new Uint8Array(await file.slice(0, most).arrayBuffer());
    results.push(reviews.upload(baseName(file.name || "Unnamed file"), content));
  }
  return results;
};

const retry: Work = (call) => {
  if (findFile(call).status !== "failed") throw new HttpError(409, "Only a resume that failed can be tried again.");
  call.services.reviews.retry(call.ids[0]);
  return { ok: true };
};

const deleteFile: Work = (call) => {
  if (["queued", "processing"].includes(findFile(call).status)) {
    throw new HttpError(409, "Wait until this resume has been processed.");
  }
  call.services.reviews.delete(call.ids[0]);
  return { ok: true };
};

const original: Work = async (call) => {
  const { store } = call.services.reviews;
  const file = findFile(call);
  if (!store.viewable(file.sha256)) throw new HttpError(404, "The original cannot be shown.");
  const headers = { "Content-Type": "application/pdf", "Content-Disposition": inlineName(file.filename) };
  return new Response(new Uint8Array(await readFile(store.pdfPath(file.sha256))), { headers });
};

/** One page. Sent with POST because a shortlist can be longer than an address allows. */
const ranking: Work = async ({ request, services: { reviews } }) => {
  const [candidates, total] = reviews.index.page(await body(request, RankingSearch));
  return { candidates, total };
};

/** Figures about the whole batch, and how many of the reviewer's own opened and starred candidates remain. */
const overview: Work = async ({ request, services: { reviews } }) => {
  const seen = await body(request, Seen);
  const counts = reviews.store.fileCounts();
  return {
    ...reviews.index.overview(),
    uploaded: counts.all,
    waiting: counts.waiting,
    off: [...reviews.off].sort(),
    not_assessed: counts.problem,
    opened: reviews.index.count(seen.opened),
    starred: reviews.index.count(seen.starred),
  };
};

const scoring: Work = ({ services: { reviews } }) => ({ off: [...reviews.off].sort() });

const changeScoring: Work = async (call) => {
  const { off } = await body(call.request, Rules);
  call.services.reviews.turnOff(new Set(off));
  return scoring(call);
};

const exportAll: Work = async ({ services: { reviews } }) =>
  new Response(new Uint8Array(await buildWorkbook(reviews)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="candidate-review.xlsx"',
    },
  });

const candidate: Work = (call) => {
  const { reviews } = call.services;
  findFile(call);
  const review = reviews.review(call.ids[0]);
  if (!review) throw new HttpError(409, "This resume has not been assessed.");
  return candidateView(reviews, review);
};

const correct: Work = async (call) => {
  const { reviews } = call.services;
  const { path, value, note, reviewer } = await body(call.request, Correction);
  findFile(call);
  return candidateView(reviews, reviews.correct(call.ids[0], path, value, note, reviewer));
};

const undo: Work = (call) => {
  findFile(call);
  call.services.reviews.undo(call.ids[0], call.ids[1]);
  return candidate(call);
};

const ask: Work = async (call) => {
  const { reviews, questions } = call.services;
  const { question, file_id } = await body(call.request, Question);
  if (file_id !== null) findFile(call, file_id);
  return reviews.store.question(questions.ask(question, file_id));
};

const confirm: Work = (call) => {
  if (findQuestion(call).status !== "needs_confirmation") {
    throw new HttpError(409, "This question is not waiting for confirmation.");
  }
  call.services.questions.confirm(call.ids[0]);
  return findQuestion(call);
};

const ROUTES: [string, Record<string, Work>][] = [
  ["/api/health", { GET: () => ({ ok: true }) }],
  ["/api/status", { GET: status }],
  ["/api/login", { POST: login }],
  ["/api/logout", { POST: logout }],
  ["/api/files", { GET: listFiles, POST: upload }],
  ["/api/files/:id", { DELETE: deleteFile }],
  ["/api/files/:id/retry", { POST: retry }],
  ["/api/files/:id/pdf", { GET: original }],
  ["/api/ranking", { POST: ranking }],
  ["/api/overview", { POST: overview }],
  ["/api/scoring", { GET: scoring, PUT: changeScoring }],
  ["/api/export", { GET: exportAll }],
  ["/api/candidates/:id", { GET: candidate }],
  ["/api/candidates/:id/corrections", { POST: correct }],
  ["/api/candidates/:id/corrections/:id", { DELETE: undo }],
  ["/api/questions", { GET: ({ services }) => services.reviews.store.questions(), POST: ask }],
  ["/api/questions/:id", { GET: findQuestion }],
  ["/api/questions/:id/confirm", { POST: confirm }],
];
const PATTERNS = ROUTES.map(([path, methods]) => ({
  pattern: new RegExp(`^${path.replaceAll(":id", "([^/]+)")}$`),
  methods,
}));

function route(path: string, method: string): { work: Work; ids: number[] } {
  for (const { pattern, methods } of PATTERNS) {
    const found = pattern.exec(path);
    if (!found) continue;
    if (!Object.hasOwn(methods, method)) throw new HttpError(405, "Method Not Allowed");
    return { work: methods[method], ids: found.slice(1).map((id) => parse(digits.pipe(Id), id)) };
  }
  throw new HttpError(404, "Not Found");
}

async function answer(request: Request, services: Services): Promise<Response> {
  const path = new URL(request.url).pathname;
  const changesData = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  if (changesData && request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError(403, "Requests from other websites are not allowed.");
  }
  if (!PUBLIC.has(path) && !services.sessions.valid(sessionCookie(request))) {
    throw new HttpError(401, "Sign in first.");
  }
  const uploadLimit = MAX_FILES_PER_UPLOAD * (services.settings.max_file_mb + 1) * MEGABYTE;
  checkBodySize(request, path === "/api/files" ? uploadLimit : MAX_BODY_BYTES);
  const { work, ids } = route(path, request.method);
  const reply = await work({ request, services, ids });
  return reply instanceof Response ? reply : Response.json(reply);
}

function refusal(error: unknown): Response {
  if (error instanceof HttpError) return Response.json({ detail: error.message }, { status: error.status });
  if (error instanceof InvalidCorrection || error instanceof InvalidRules) {
    return Response.json({ detail: error.message }, { status: 422 });
  }
  console.error("Could not answer a request", error);
  return Response.json({ detail: "An unexpected error occurred. Try again." }, { status: 500 });
}

export async function handle(request: Request, services: Services): Promise<Response> {
  const response = await answer(request, services).catch(refusal);
  for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
  if (services.settings.production) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
