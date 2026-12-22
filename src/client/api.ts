// Requests to the server.
import type { Me, Overview, PeoplePage, PeopleQuery, Person } from "@/client/types";

export async function api<T>(path: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = options;
  const request: RequestInit =
    json === undefined
      ? rest
      : { ...rest, body: JSON.stringify(json), headers: { "Content-Type": "application/json" } };
  let reply: Response;
  try {
    reply = await fetch(`/api/${path}`, request);
  } catch {
    throw new Error("Could not reach the app. Check your connection.");
  }
  const body: unknown = await reply.json().catch(() => ({}));
  if (reply.status === 401 && path !== "login") window.dispatchEvent(new Event("signedout"));
  if (!reply.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new Error(typeof detail === "string" ? detail : "Check the values and try again.");
  }
  return body as T;
}

/** One page of the ranking. */
export const findPeople = (query: PeopleQuery) => api<PeoplePage>("ranking", { method: "POST", json: query });

export const onePerson = async (id: number): Promise<Person | null> =>
  (await findPeople({ only: [id], limit: 1 })).candidates[0] ?? null;

/** Figures about the whole batch, and about what this reviewer has opened and starred. */
export const overview = (me: Pick<Me, "seen" | "starred">) =>
  api<Overview>("overview", { method: "POST", json: { opened: me.seen, starred: me.starred } });
