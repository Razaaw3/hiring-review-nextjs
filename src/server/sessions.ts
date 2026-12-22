import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const COOKIE = "session";
export const SESSION_SECONDS = 12 * 60 * 60;
export const MAX_LOGIN_FAILURES = 10;

/** A refusal with a status code and a message that is safe to show. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** Signed session cookies. The key is new on every start, so a restart signs everyone out. */
export class Sessions {
  private readonly key = randomBytes(32);
  private failures: number[] = [];

  constructor(readonly password: string | null) {}

  private digest(text: string): Buffer {
    return createHmac("sha256", this.key).update(text).digest();
  }

  /** Compares keyed digests, so neither the content nor the length can be learned from the time it takes. */
  private same(a: string, b: string): boolean {
    return timingSafeEqual(this.digest(a), this.digest(b));
  }

  private sign(expires: string): string {
    return this.digest(expires).toString("hex");
  }

  create(): string {
    const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
    return `${expires}.${this.sign(expires)}`;
  }

  valid(cookie: string | null): boolean {
    if (!this.password) return true;
    const text = cookie ?? "";
    const dot = text.indexOf(".");
    const expires = dot < 0 ? text : text.slice(0, dot);
    const signature = dot < 0 ? "" : text.slice(dot + 1);
    return this.same(signature, this.sign(expires)) && /^\d+$/.test(expires) && Number(expires) > Date.now() / 1000;
  }

  checkPassword(attempt: string): boolean {
    const now = Date.now();
    this.failures = this.failures.filter((time) => now - time < 60_000);
    if (this.failures.length >= MAX_LOGIN_FAILURES) {
      throw new HttpError(429, "Too many attempts. Wait a minute and try again.");
    }
    if (this.same(attempt, this.password ?? "")) return true;
    this.failures.push(now);
    return false;
  }
}
