/** Talks to the API like a browser, without a network. */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CandidateDetail, FileRow, Person, QuestionItem } from "@/client/types";
import { createServices, type Services } from "@/server/app";
import { Settings } from "@/server/config";
import { handle } from "@/server/http";
import { FakeAI } from "./fake-ai";

export type Upload = [name: string, content: Uint8Array];
export type Ranking = { candidates: Person[]; total: number; not_assessed: FileRow[] };

export const temporaryFolder = () => mkdtempSync(join(tmpdir(), "reviews-"));

export class Client {
  cookie = "";
  readonly services: Services;

  constructor(settings: Partial<Settings> = {}, ai: FakeAI | null = new FakeAI()) {
    this.services = createServices(new Settings({ data_dir: temporaryFolder(), ...settings }), ai ?? undefined);
  }

  close = () => this.services.close();

  async send(method: string, path: string, body?: BodyInit | null, headers: Record<string, string> = {}) {
    const request = new Request(`http://localhost/api/${path}`, { method, body });
    if (body && !headers["transfer-encoding"]) {
      const size = (await request.clone().arrayBuffer()).byteLength;
      request.headers.set("content-length", String(size)); // browsers always send it
    }
    for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
    if (this.cookie) request.headers.set("cookie", this.cookie);
    const reply = await handle(request, this.services);
    const cookie = reply.headers.get("set-cookie");
    if (cookie) this.cookie = cookie.split(";")[0];
    return reply;
  }

  get = (path: string, headers?: Record<string, string>) => this.send("GET", path, null, headers);
  delete = (path: string) => this.send("DELETE", path);
  json = (method: string, path: string, value: unknown, headers: Record<string, string> = {}) =>
    this.send(method, path, JSON.stringify(value), { "content-type": "application/json", ...headers });
  post = (path: string, value: unknown = {}, headers?: Record<string, string>) =>
    this.json("POST", path, value, headers);
  put = (path: string, value: unknown) => this.json("PUT", path, value);

  sendFiles(...files: Upload[]): Promise<Response> {
    const form = new FormData();
    for (const [name, content] of files) {
      form.append("files", new File([new Uint8Array(content)], name, { type: "application/pdf" }));
    }
    return this.send("POST", "files", form);
  }

  async upload(...files: Upload[]): Promise<{ result: string; id?: number; duplicate_of?: string }[]> {
    return (await this.sendFiles(...files)).json();
  }

  /** Waits until every file has been processed. Newest first. */
  async settle(): Promise<FileRow[]> {
    await this.services.reviews.idle();
    return (await (await this.get("files?limit=100")).json()).files;
  }

  async ranking(query: object = {}): Promise<Ranking> {
    const { files } = await (await this.get("files?state=problem")).json();
    return { ...(await (await this.post("ranking", query)).json()), not_assessed: files };
  }

  async candidate(id: number): Promise<CandidateDetail> {
    return (await this.get(`candidates/${id}`)).json();
  }

  async ask(question: string, file_id: number | null = null): Promise<QuestionItem> {
    const { id } = await (await this.post("questions", { question, file_id })).json();
    await this.services.questions.idle();
    return (await this.get(`questions/${id}`)).json();
  }
}
