import { page, told, type Values } from "./ru.ts";

export type Language = "en" | "ru";
type Told = keyof typeof told;
/** An English text that has a translation: a new one goes to ru.ts first. */
export type Key = keyof typeof page | Told;
/** A text for the screen: a plain one stays as it is, a function is called again when the language changes. */
export type Words = string | (() => string);

const ru: Record<Key, string | ((values: Values) => string)> = { ...page, ...told };
const isKey = (text: string): text is Key => Object.hasOwn(ru, text);

let language: Language = remembered();

/** The language chosen before, otherwise the browser's one. Node tests have no page and get English. */
function remembered(): Language {
  if (typeof document === "undefined") return "en";
  let saved: string | null = null;
  try { saved = localStorage.getItem("studio-language"); } catch { /* in private mode there is nowhere to remember it */ }
  return saved === "ru" || saved === "en" ? saved : navigator.language.startsWith("ru") ? "ru" : "en";
}

export const currentLanguage = () => language;

const fill = (text: string, values: Values) => text.replace(/\{(\w+)\}/g, (hole, name: string) => String(values[name] ?? hole));

export function t(key: Key, values: Values = {}, to = language): string {
  const words = to === "ru" ? ru[key] : key.split("|")[0]!;
  return typeof words === "function" ? words(values) : fill(words, values);
}

/** An English text that is translated only on the screen: an error or advice. */
export const english = (key: Told, values: Values = {}) => fill(key, values);

const templates = (Object.keys(told) as Told[]).filter((key) => key.includes("{")).map((key) => ({
  key,
  names: [...key.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!),
  pattern: new RegExp(`^${key.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+)")}$`, "s"),
}));

/** Translates a ready English text; an unknown one, such as an error of the browser itself, stays as it is. */
export function known(text: string, to = language): string {
  if (isKey(text)) return t(text, {}, to);
  for (const { key, names, pattern } of templates) {
    const found = pattern.exec(text);
    if (found) return t(key, Object.fromEntries(names.map((name, i) => [name, name === "why" || name === "drill" ? known(found[i + 1]!, to) : found[i + 1]!])), to);
  }
  return text;
}

/** An error in words for the screen. */
export const trouble = (error: unknown): Words => () => known(error instanceof Error ? error.message : String(error));

/** What is written where: the text itself is under "", the rest are attributes. */
const spoken = new WeakMap<Node, Map<string, () => string>>();

/** Writes a text that follows the language. An element once written this way must always be written this way:
    otherwise the old text comes back when the language changes. */
export function say(node: Node, words: Words, attribute = ""): void {
  const all = spoken.get(node) ?? new Map<string, () => string>();
  if (typeof words === "function") spoken.set(node, all.set(attribute, words)); else all.delete(attribute);
  write(node, attribute, typeof words === "function" ? words() : words);
}

/** Does not touch the element if the text is the same: Safari loses a click when the button's text is rewritten while it is held down. */
function write(node: Node, attribute: string, text: string): void {
  if (!attribute) { if (node.textContent !== text) node.textContent = text; }
  else if ((node as Element).getAttribute(attribute) !== text) (node as Element).setAttribute(attribute, text);
}

function* inside(root: Element): Generator<Node> {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node: Node | null = root; node; node = walker.nextNode()) yield node;
}

/** Translates ready markup: every text and label that is in the dictionary. */
export function localize(root: Element): void {
  for (const node of inside(root)) {
    if (node instanceof Element) {
      for (const name of ["aria-label", "title", "alt", "placeholder"]) {
        const key = node.getAttribute(name);
        if (key && isKey(key)) say(node, () => t(key), name);
      }
      continue;
    }
    const text = node.textContent!, key = text.trim();
    if (isKey(key)) say(node, () => text.replace(key, () => t(key)));
  }
}

export function setLanguage(next: Language): void {
  language = next;
  try { localStorage.setItem("studio-language", next); } catch { /* it will work until the page is closed */ }
  for (const node of inside(document.body)) for (const [attribute, words] of spoken.get(node) ?? []) write(node, attribute, words());
  // For what is drawn on a canvas and stands still.
  dispatchEvent(new Event("language"));
}
