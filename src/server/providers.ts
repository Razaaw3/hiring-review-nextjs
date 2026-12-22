/** AI providers. Each one takes instructions, input and a schema, and returns that schema. */

import { setTimeout as delay } from "node:timers/promises";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import {
  createCredentialChain,
  fromContainerMetadata,
  fromIni,
  fromInstanceMetadata,
} from "@aws-sdk/credential-providers";
import OpenAI from "openai";
import { z } from "zod";
import { ConfigurationError } from "@/server/config";
import type { Settings } from "@/server/config";

const MAX_TOKENS = 32_000;
const ATTEMPTS = 2;
const STREAM_TIMEOUT = 120_000; // milliseconds without any new text before giving up
const PAUSES = [15, 30, 60]; // seconds to wait when the provider is busy or out of reach
const REFRESH_BEFORE = 300_000; // milliseconds before AWS credentials expire

/** The AI gave no usable answer. The message is safe to show to users. */
export class ProviderError extends Error {
  override name = "ProviderError";
}

/** The reply was cut off, declined or did not match the schema. Trying again can help. */
export class InvalidAnswer extends ProviderError {
  override name = "InvalidAnswer";
}

/** The provider is busy or out of reach for the moment. Waiting can help. */
export class Busy extends ProviderError {
  override name = "Busy";
}

export interface Provider {
  name: string;
  model: string;
  complete<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T>;
}

/** Time in seconds. Tests replace it. */
export interface Clock {
  now(): number;
  sleep(seconds: number): Promise<unknown>;
}

const CLOCK: Clock = { now: () => performance.now() / 1000, sleep: (seconds) => delay(seconds * 1000) };

/** Keeps requests within the account's limit for one minute. No limit means no waiting. */
export class Pace {
  private started: number[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly perMinute: number | null = null,
    private readonly clock: Clock = CLOCK,
  ) {}

  wait(): Promise<void> {
    const limit = this.perMinute;
    if (!limit) return Promise.resolve();
    this.queue = this.queue.then(async () => {
      if (this.started.length === limit) {
        await this.clock.sleep(Math.max(0, this.started[0] + 60 - this.clock.now()));
        this.started.shift();
      }
      this.started.push(this.clock.now());
    }); // others queue here, so requests start in turn
    return this.queue;
  }
}

export interface Waiting {
  pace?: Pace;
  pauses?: readonly number[];
  clock?: Clock;
}

/** Ask, trying once more after an unusable answer and pausing when the provider is busy or out of reach. */
async function answer<T>(call: () => Promise<T>, waiting: Waiting): Promise<T> {
  const { pace, pauses = PAUSES, clock = CLOCK } = waiting;
  let invalid = 0;
  let paused = 0;
  for (;;) {
    await pace?.wait();
    try {
      return await call();
    } catch (error) {
      if (error instanceof InvalidAnswer) {
        invalid += 1;
        if (invalid === ATTEMPTS) throw error;
      } else if (error instanceof Busy && paused < pauses.length) {
        await clock.sleep(pauses[paused] * (1 + Math.random() * 0.3)); // spreads out retries
        paused += 1;
      } else {
        throw error;
      }
    }
  }
}

/** The JSON schema of the answer, without zod's own limits on whole numbers and with choices of type written out. */
export function answerSchema(schema: z.ZodType): Record<string, unknown> {
  const result: Record<string, unknown> = z.toJSONSchema(schema);
  delete result.$schema;
  return JSON.parse(JSON.stringify(result), (_key, value) => {
    if (value?.minimum === Number.MIN_SAFE_INTEGER) delete value.minimum;
    if (value?.maximum === Number.MAX_SAFE_INTEGER) delete value.maximum;
    if (!Array.isArray(value?.type)) return value;
    const { type, ...rest } = value;
    return { ...rest, anyOf: type.map((one: string) => ({ type: one })) };
  });
}

function validate<T>(text: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(JSON.parse(text));
  } catch (error) {
    throw new InvalidAnswer("The AI's answer did not match the expected format.", { cause: error });
  }
}

/** The parts of either client that are used here. */
interface ClaudeClient {
  messages: Pick<Anthropic["messages"], "stream">;
  beta: { messages: Pick<Anthropic["beta"]["messages"], "stream"> };
}

/** Claude through the Anthropic API or the Amazon Bedrock runtime. */
export class ClaudeProvider implements Provider {
  constructor(
    public client: ClaudeClient,
    readonly name: string,
    readonly model: string,
    private readonly serverFallback: boolean,
    private readonly waiting: Waiting = {},
  ) {}

  complete<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    return answer(() => this.once(system, user, schema), this.waiting);
  }

  private async once<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    const reply = await this.ask(system, user, schema).catch((error: unknown) => {
      throw this.explain(error);
    });
    if (reply.stop_reason !== "end_turn") {
      throw new InvalidAnswer(`The AI did not finish its answer (${reply.stop_reason}).`);
    }
    let text = "";
    for (const block of reply.content) if (block.type === "text") text = block.text;
    return validate(text, schema);
  }

  private ask(system: string, user: string, schema: z.ZodType) {
    const request = {
      model: this.model,
      max_tokens: MAX_TOKENS,
      system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }],
      messages: [{ role: "user" as const, content: user }],
      output_config: {
        effort: "medium" as const,
        format: { type: "json_schema" as const, schema: transformJSONSchema(answerSchema(schema)) },
      },
    };
    if (!this.serverFallback) return this.client.messages.stream(request).finalMessage();
    // another model answers if a safety filter declines by mistake
    return this.client.beta.messages
      .stream({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      .finalMessage();
  }

  private explain(error: unknown): ProviderError {
    const cause = { cause: error };
    for (let inner = error; inner instanceof Error; inner = inner.cause) {
      if (inner instanceof ProviderError) return inner; // from loading the AWS credentials
    }
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return new ProviderError(`${this.name} rejected the credentials or model access.`, cause);
    }
    if (error instanceof Anthropic.NotFoundError) {
      return new ProviderError(`${this.name} does not offer the model ${this.model} to this account.`, cause);
    }
    if (error instanceof Anthropic.RateLimitError) {
      return new Busy(`${this.name} rate limit reached. Try again shortly.`, cause);
    }
    if (error instanceof Anthropic.APIError && !(error instanceof Anthropic.APIConnectionError)) {
      return new ProviderError(`${this.name} returned an error (status ${error.status ?? "unknown"}).`, cause);
    }
    return new Busy(`Could not connect to ${this.name}.`, cause);
  }
}

export class OpenAIProvider implements Provider {
  readonly name = "OpenAI";

  constructor(
    public client: OpenAI,
    readonly model: string,
    private readonly waiting: Waiting = {},
  ) {}

  complete<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    return answer(() => this.once(system, user, schema), this.waiting);
  }

  private async once<T>(system: string, user: string, schema: z.ZodType<T>): Promise<T> {
    const format = { type: "json_schema" as const, name: "answer", strict: true, schema: answerSchema(schema) };
    const reply = await this.client.responses
      .create({
        model: this.model,
        instructions: system,
        input: user,
        text: { format },
        max_output_tokens: MAX_TOKENS,
        store: false,
      })
      .catch((error: unknown) => {
        throw this.explain(error);
      });
    if (reply.status !== "completed" || !reply.output_text) {
      throw new InvalidAnswer("The AI did not return a complete answer.");
    }
    return validate(reply.output_text, schema);
  }

  private explain(error: unknown): ProviderError {
    const cause = { cause: error };
    if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
      return new ProviderError("OpenAI rejected the credentials or model access.", cause);
    }
    if (error instanceof OpenAI.NotFoundError) {
      return new ProviderError(`OpenAI does not offer the model ${this.model} to this account.`, cause);
    }
    if (error instanceof OpenAI.RateLimitError) {
      const Kind = error.code === "insufficient_quota" ? ProviderError : Busy; // waiting adds no credit
      return new Kind("OpenAI rate limit or quota reached.", cause);
    }
    if (error instanceof OpenAI.APIError && !(error instanceof OpenAI.APIConnectionError)) {
      return new ProviderError(`OpenAI returned an error (status ${error.status ?? "unknown"}).`, cause);
    }
    return new Busy("Could not connect to OpenAI.", cause);
  }
}

type AwsCredentials = ReturnType<typeof fromIni>;

/** The client asks for credentials on every request, so they are kept until shortly before they expire. */
function keepCredentials(load: AwsCredentials): AwsCredentials {
  let kept: ReturnType<AwsCredentials> | undefined;
  let until = Infinity;
  return () => {
    if (!kept || Date.now() >= until) {
      until = Infinity;
      kept = load().then(
        (found) => {
          until = found.expiration ? found.expiration.getTime() - REFRESH_BEFORE : Date.now() + REFRESH_BEFORE;
          return found;
        },
        (error: unknown) => {
          kept = undefined;
          throw new ProviderError("The AWS credentials for Amazon Bedrock could not be loaded.", { cause: error });
        },
      );
    }
    return kept;
  };
}

/** Credentials must be named for this app, so another project's AWS profile is never used. */
function bedrockClient(): AnthropicBedrock {
  const awsRegion = process.env.BEDROCK_REGION;
  if (!awsRegion) throw new ConfigurationError("Set BEDROCK_REGION to use Amazon Bedrock.");
  const options = { awsRegion, maxRetries: 5, timeout: STREAM_TIMEOUT, streamIdleTimeout: STREAM_TIMEOUT };
  const signed = (load: AwsCredentials): AnthropicBedrock => {
    const credentials = keepCredentials(load);
    return new AnthropicBedrock({ ...options, apiKey: null, providerChainResolver: async () => credentials });
  };
  const token = process.env.AWS_BEARER_TOKEN_BEDROCK;
  if (token) return new AnthropicBedrock({ ...options, apiKey: token });
  const profile = process.env.BEDROCK_AWS_PROFILE;
  if (profile) return signed(fromIni({ profile }));
  if (process.env.BEDROCK_USE_INSTANCE_ROLE?.toLowerCase() === "true") {
    return signed(createCredentialChain(fromContainerMetadata(), fromInstanceMetadata({ maxRetries: 2 })));
  }
  throw new ConfigurationError(
    "Set AWS_BEARER_TOKEN_BEDROCK, BEDROCK_AWS_PROFILE or BEDROCK_USE_INSTANCE_ROLE=true to use Bedrock.",
  );
}

export function createProvider(settings: Settings): Provider {
  const waiting = { pace: new Pace(settings.requests_per_minute) };
  if (settings.provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ConfigurationError("Set ANTHROPIC_API_KEY to use Claude.");
    const client = new Anthropic({
      apiKey,
      maxRetries: 5,
      timeout: STREAM_TIMEOUT,
      streamIdleTimeout: STREAM_TIMEOUT,
    });
    return new ClaudeProvider(client, "Anthropic", settings.model ?? "claude-opus-5-6", true, waiting);
  }
  if (settings.provider === "bedrock") {
    const model = settings.model ?? "global.anthropic.claude-opus-5-6";
    return new ClaudeProvider(bedrockClient(), "Amazon Bedrock", model, false, waiting);
  }
  if (settings.provider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new ConfigurationError("Set OPENAI_API_KEY to use OpenAI.");
    if (!settings.model) {
      throw new ConfigurationError("Set AI_MODEL to an OpenAI model that supports structured outputs.");
    }
    return new OpenAIProvider(new OpenAI({ apiKey, maxRetries: 5 }), settings.model, waiting);
  }
  throw new ConfigurationError("AI_PROVIDER must be anthropic, bedrock or openai.");
}
