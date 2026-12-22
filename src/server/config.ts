/** Settings, read from environment variables or a local .env file. */

import { existsSync, readFileSync } from "node:fs";

export class ConfigurationError extends Error {
  override name = "ConfigurationError";
}

/** Load simple KEY=value lines. Variables that are already set take priority. */
export function loadEnvFile(path = ".env"): void {
  if (!existsSync(/* turbopackIgnore: true */ path)) return;
  for (const line of readFileSync(/* turbopackIgnore: true */ path, "utf8").split(/\r\n|\r|\n/)) {
    const at = line.indexOf("=");
    const value = line.slice(at + 1).trim();
    if (at < 0 || line.trimStart().startsWith("#") || !value) continue;
    process.env[line.slice(0, at).trim()] ??= value.replace(/^["']+|["']+$/g, "");
  }
}

function whole(name: string, fallback: number): number {
  const text = process.env[name] ?? String(fallback);
  if (!/^\s*[+-]?\d+\s*$/.test(text)) throw new ConfigurationError(`${name} must be a whole number.`);
  return Number(text);
}

export class Settings {
  readonly provider: string = "anthropic";
  readonly model: string | null = null;
  readonly data_dir: string = "./data";
  readonly password: string | null = null;
  readonly production: boolean = false;
  readonly concurrency: number = 6;
  readonly requests_per_minute: number | null = null;
  readonly max_file_mb: number = 10;
  readonly max_files: number = 500;
  readonly confirm_above: number = 25;

  constructor(values: Partial<Settings> = {}) {
    Object.assign(this, values);
  }

  static fromEnv(): Settings {
    const env = process.env;
    const settings = new Settings({
      provider: (env.AI_PROVIDER ?? "anthropic").trim().toLowerCase(),
      model: env.AI_MODEL || null,
      data_dir: env.DATA_DIR ?? "./data",
      password: env.APP_PASSWORD || null,
      production: env.APP_ENV === "production",
      concurrency: whole("AI_CONCURRENCY", 6),
      requests_per_minute: env.AI_REQUESTS_PER_MINUTE ? whole("AI_REQUESTS_PER_MINUTE", 0) || null : null,
      max_file_mb: whole("MAX_FILE_MB", 10),
      max_files: whole("MAX_FILES", 500),
    });
    if (settings.production && !settings.password) {
      throw new ConfigurationError("APP_PASSWORD must be set when APP_ENV=production.");
    }
    return settings;
  }
}
