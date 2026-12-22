/** The parts of the app, made once for each server. */

import { ConfigurationError, loadEnvFile, Settings } from "./config";
import type { Provider } from "./providers";
import { QuestionService } from "./qa/service";
import { Reviews } from "./reviews";
import { Sessions } from "./sessions";

export interface Services {
  settings: Settings;
  reviews: Reviews;
  questions: QuestionService;
  sessions: Sessions;
  close(): Promise<void>;
}

// Next can load this file more than once in one process, so what is shared is not kept in the module.
const shared = globalThis as typeof globalThis & {
  __hiringReview?: Services;
  __hiringReviewProvider?: Provider; // set by the page tests, so that they never call a real AI
};

export function createServices(settings?: Settings, provider?: Provider): Services {
  if (!settings) {
    loadEnvFile();
    settings = Settings.fromEnv();
  }
  if (!settings.production) provider ??= shared.__hiringReviewProvider;
  const reviews = new Reviews(settings, provider);
  const questions = new QuestionService(reviews);
  const close = async () => {
    await questions.close();
    await reviews.close();
  };
  return { settings, reviews, questions, sessions: new Sessions(settings.password), close };
}

export function services(): Services {
  return (shared.__hiringReview ??= createServices());
}

/** Start working, or stop the whole server when the settings are wrong. */
export function start(): void {
  try {
    services();
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
