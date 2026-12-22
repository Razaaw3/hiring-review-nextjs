/** Extract facts from one resume and verify them. */

import { extractionRequest, SYSTEM } from "@/server/extraction/prompt";
import { verify } from "@/server/extraction/verify";
import type { Verified } from "@/server/extraction/verify";
import { ResumeFacts } from "@/server/facts";
import { maskIdentity } from "@/server/ingest/identity";
import type { Provider } from "@/server/providers";

export async function extractFacts(pages: string[], name: string, provider: Provider): Promise<Verified> {
  const masked = pages.map((page) => maskIdentity(page, name)).join("\n");
  let result = verify(await provider.complete(SYSTEM, extractionRequest(masked), ResumeFacts), pages);
  if (result.failed_quotes.length) {
    const retry = await provider.complete(SYSTEM, extractionRequest(masked, result.failed_quotes), ResumeFacts);
    const second = verify(retry, pages);
    if (second.failed_quotes.length <= result.failed_quotes.length) result = second;
  }
  const count = result.failed_quotes.length;
  if (count) {
    result.notes.push(
      `${count} extracted passage${count > 1 ? "s" : ""} did not match the resume text exactly ` +
        "and earned no credit. Check the original file.",
    );
  }
  return result;
}
