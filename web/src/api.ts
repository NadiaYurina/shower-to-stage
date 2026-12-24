import type { Profile } from "./range";

export interface User { id: number; name: string; role: "user" | "admin"; /** Пробы голоса, последняя первой. */ voices: VoiceTest[] }
export interface VoiceTest extends Profile { created: number }

/** Вход кончился: страница должна снова спросить имя и пароль. */
export class SignedOut extends Error {}

/** Запрос к серверу; ошибку бросает словами, которые можно показать человеку. */
export async function api<T>(method: string, path: string, data?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { method, ...(data && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
  } catch {
    throw new Error("Сервер не отвечает, попробуйте ещё раз.");
  }
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer as T;
  const text = answer.error ?? `Сервер ответил ошибкой ${response.status}.`;
  throw response.status === 401 && path !== "login" ? new SignedOut(text) : new Error(text);
}
