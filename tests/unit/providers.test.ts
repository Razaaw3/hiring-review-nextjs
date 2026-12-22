/** Run the real SDK clients against a local server, to check requests and error handling. */

import { createServer } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { ConfigurationError, Settings } from "@/server/config";
import { ResumeFacts } from "@/server/facts";
import {
  answerSchema,
  ClaudeProvider,
  createProvider,
  InvalidAnswer,
  OpenAIProvider,
  Pace,
  ProviderError,
} from "@/server/providers";
import type { Provider, Waiting } from "@/server/providers";
import { Plan } from "@/server/qa/prompts";

interface Reply {
  status: number;
  type: string;
  content: string;
}
interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

const EMPTY = { jobs: [], education: [], excel: [], unlinked: [] };
const ANSWER = JSON.stringify(EMPTY);
const CUT_OFF = '{"jobs": [';
const KEYS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "BEDROCK_REGION",
  "AWS_BEARER_TOKEN_BEDROCK",
  "BEDROCK_AWS_PROFILE",
  "BEDROCK_USE_INSTANCE_ROLE",
];

let server: Server;
let url: string;
let replies: Reply[];
let requests: Received[];

beforeEach(async () => {
  for (const key of KEYS) vi.stubEnv(key, undefined);
  replies = [];
  requests = [];
  server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(parts).toString()) as Record<string, unknown>;
      requests.push({ path: request.url ?? "", headers: request.headers, body });
      const reply = replies.shift() ?? { status: 500, type: "application/json", content: "{}" };
      response.writeHead(reply.status, { "content-type": reply.type }).end(reply.content);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

function claudeReply(text: string, stop = "end_turn"): Reply {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = { id: "m", type: "message", role: "assistant", model: "x", content: [], usage };
  const events = [
    { type: "message_start", message: { ...message, stop_reason: null, stop_sequence: null } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage },
    { type: "message_stop" },
  ];
  const content = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return { status: 200, type: "text/event-stream", content };
}

function openaiReply(text: string, status = "completed"): Reply {
  const part = { type: "output_text", text, annotations: [] };
  const output = [{ type: "message", id: "o", role: "assistant", status, content: [part] }];
  const body = { id: "r", object: "response", created_at: 1, model: "x", status, output, tools: [] };
  return { status: 200, type: "application/json", content: JSON.stringify(body) };
}

function failure(status: number): Reply {
  const content = JSON.stringify({ type: "error", error: { type: "e", message: "secret detail" } });
  return { status, type: "application/json", content };
}

const claude = (waiting?: Waiting): Provider =>
  new ClaudeProvider(new Anthropic({ apiKey: "k", baseURL: url, maxRetries: 0 }), "Anthropic", "m", true, waiting);
const openai = (waiting?: Waiting): Provider =>
  new OpenAIProvider(new OpenAI({ apiKey: "k", baseURL: url, maxRetries: 0 }), "m", waiting);

describe.each([
  { name: "Claude", make: claude, reply: claudeReply },
  { name: "OpenAI", make: openai, reply: openaiReply },
])("$name", ({ make, reply }) => {
  it("returns the answer in the requested shape", async () => {
    replies = [reply(ANSWER)];
    expect(await make().complete("rules", "resume", ResumeFacts)).toEqual(EMPTY);
    expect(JSON.stringify(requests[0].body)).toContain('"additionalProperties":false');
  });

  it("is asked once more after a bad answer, which is then reported", async () => {
    replies = [reply(CUT_OFF), reply(ANSWER)];
    expect((await make().complete("r", "u", ResumeFacts)).jobs).toEqual([]);
    replies = [reply(CUT_OFF), reply(CUT_OFF)];
    await expect(make().complete("r", "u", ResumeFacts)).rejects.toThrow(InvalidAnswer);
    expect(requests).toHaveLength(4);
  });

  it.each([
    [401, "credentials"],
    [404, "model"],
    [429, "rate limit"],
    [500, "500"],
  ])("explains error %i without details", async (status, words) => {
    replies = [failure(status)];
    const error: unknown = await make({ pauses: [] })
      .complete("r", "u", ResumeFacts)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(String(error)).toContain(words);
    expect(String(error)).not.toContain("secret");
  });

  it("is asked again when busy, after longer and longer pauses", async () => {
    const waits: number[] = [];
    const clock = { now: () => 0, sleep: async (seconds: number) => waits.push(seconds) };
    replies = [failure(429), failure(429), reply(ANSWER)];
    expect(await make({ clock, pauses: [10, 100] }).complete("r", "u", ResumeFacts)).toEqual(EMPTY);
    expect(requests).toHaveLength(3);
    expect(waits[0]).toBeGreaterThanOrEqual(10);
    expect(waits[1]).toBeGreaterThanOrEqual(100);
    expect(waits[1]).toBeLessThanOrEqual(130);
  });

  it("is reported when it cannot be reached", async () => {
    url = "http://127.0.0.1:1";
    await expect(make({ pauses: [] }).complete("r", "u", ResumeFacts)).rejects.toThrow("Could not connect");
  });
});

test("the Claude request caches the instructions and lets another model step in", async () => {
  replies = [claudeReply(ANSWER)];
  await claude().complete("rules", "resume", ResumeFacts);
  const { headers, body } = requests[0];
  expect(body).toMatchObject({
    stream: true,
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema" } },
    system: [{ type: "text", text: "rules", cache_control: { type: "ephemeral" } }],
  });
  expect(headers["anthropic-beta"]).toContain("server-side-fallback");
});

test("OpenAI does not store resumes", async () => {
  replies = [openaiReply(ANSWER)];
  await openai().complete("rules", "resume", ResumeFacts);
  expect(requests[0].body.store).toBe(false);
});

test.each(["max_tokens", "refusal", "schema_enforcement_failed"])(
  "an unfinished Claude answer is never used: %s",
  async (stop) => {
    replies = [claudeReply(ANSWER, stop), claudeReply(ANSWER, stop)];
    const answer = claude().complete("r", "u", ResumeFacts);
    await expect(answer).rejects.toThrow(InvalidAnswer);
    await expect(answer).rejects.toThrow(stop);
  },
);

test("whole numbers are described without limits", () => {
  expect(JSON.stringify(answerSchema(Plan))).not.toMatch(/minimum"|maximum"|\$schema/);
});

describe("Amazon Bedrock", () => {
  const bedrock = (): ClaudeProvider => {
    const provider = createProvider(new Settings({ provider: "bedrock" }));
    if (!(provider instanceof ClaudeProvider) || !(provider.client instanceof AnthropicBedrock)) throw new Error();
    provider.client = provider.client.withOptions({ baseURL: url, maxRetries: 0 });
    return provider;
  };
  beforeEach(() => vi.stubEnv("BEDROCK_REGION", "us-east-1"));

  it("is called with the token", async () => {
    vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "token");
    await expect(bedrock().complete("rules", "resume", ResumeFacts)).rejects.toThrow(ProviderError);
    const { path, headers, body } = requests[0];
    expect(decodeURIComponent(path)).toContain("global.anthropic.claude-opus-5-6");
    expect(headers.authorization).toBe("Bearer token");
    expect(body).not.toHaveProperty("fallbacks");
    expect(body).toMatchObject({ output_config: { format: { type: "json_schema" } } });
  });

  describe("with a named profile", () => {
    let folder: string;
    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), "aws-"));
      const command = `printf '{"Version":1,"AccessKeyId":"NAMEDKEY","SecretAccessKey":"s","SessionToken":"t"}'`;
      writeFileSync(join(folder, "run.sh"), command);
      const lines = ["[default]", "aws_access_key_id = OTHERKEY", "aws_secret_access_key = other"];
      lines.push("[profile reviews]", `credential_process = sh ${join(folder, "run.sh")}`);
      writeFileSync(join(folder, "config"), lines.join("\n"));
      vi.stubEnv("AWS_CONFIG_FILE", join(folder, "config"));
      vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(folder, "none"));
      vi.stubEnv("AWS_ACCESS_KEY_ID", "OTHERKEY");
      vi.stubEnv("AWS_SECRET_ACCESS_KEY", "other");
    });
    afterEach(() => rmSync(folder, { recursive: true }));

    it("signs with that profile", async () => {
      vi.stubEnv("BEDROCK_AWS_PROFILE", "reviews");
      await expect(bedrock().complete("rules", "resume", ResumeFacts)).rejects.toThrow("status 500");
      expect(requests[0].headers.authorization).toContain("Credential=NAMEDKEY/");
    });

    it("uses no other account when the profile is missing", async () => {
      vi.stubEnv("BEDROCK_AWS_PROFILE", "missing");
      await expect(bedrock().complete("rules", "resume", ResumeFacts)).rejects.toThrow("credentials");
      expect(requests).toEqual([]);
    });
  });

  it("never picks up another project's AWS account", () => {
    vi.stubEnv("AWS_PROFILE", "some-other-project");
    expect(() => createProvider(new Settings({ provider: "bedrock" }))).toThrow("BEDROCK_AWS_PROFILE");
  });
});

test.each([
  ["anthropic", "ANTHROPIC_API_KEY"],
  ["openai", "OPENAI_API_KEY"],
  ["bedrock", "BEDROCK_REGION"],
  ["x", "AI_PROVIDER"],
])("a missing setting is named: %s", (provider, missing) => {
  const create = (): Provider => createProvider(new Settings({ provider }));
  expect(create).toThrow(ConfigurationError);
  expect(create).toThrow(missing);
});

test("requests stay within the limit for a minute", async () => {
  let now = 100;
  const waits: number[] = [];
  const sleep = async (seconds: number): Promise<void> => {
    waits.push(seconds);
    now += seconds;
  };
  const pace = new Pace(2, { now: () => now, sleep });
  for (let request = 0; request < 3; request += 1) {
    await pace.wait();
    now += 5;
  }
  expect(waits).toEqual([50]); // the third request waits until a minute after the first
});
