import { english } from "./i18n";
import type { Profile } from "./range";

export interface User { id: number; name: string; role: "user" | "admin"; /** Voice checks, latest first. */ voices: VoiceTest[]; favorites: string[] }
export interface VoiceTest extends Profile { created: number }

/** Says that the session is over. The page is not reloaded by itself: recordings that are not downloaded yet would be lost. */
export function signedOut(): string {
  document.getElementById("signed-out")!.hidden = false;
  return english("Your session has expired. Download your recordings, reload the page and sign in again.");
}

/** A request to the server; throws errors in words that can be shown to a person. Errors are in English, trouble() translates them. */
export async function api<T>(method: string, path: string, data?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { method, ...(data && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
  } catch {
    throw new Error(english("The server is not responding, try again."));
  }
  if (response.status === 401 && path !== "login") throw new Error(signedOut());
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer as T;
  throw new Error(answer.error ?? english("The server returned error {status}.", { status: response.status }));
}
