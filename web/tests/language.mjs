// Every English text of the page markup and of the server has a Russian translation. node tests/language.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { english, known, t } from "../src/i18n.ts";
import { page, told } from "../src/ru.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const russian = (text) => /[а-яё]/i.test(known(text, "ru"));
const missing = [];

// The page: texts and labels. The name of the site and the button with the other language are not translated.
const body = read("../index.html").split("<body>")[1].replace(/<h1 class="wordmark">.*?<\/h1>|<button id="language".*?<\/button>|<script.*?<\/script>/gs, "");
const labels = [...body.matchAll(/ (?:aria-label|title|alt|placeholder)="([^"]+)"/g)].map(([, text]) => text);
const texts = body.replace(/<[^>]*>/g, "\n").split("\n").map((text) => text.trim()).filter((text) => /[a-z]{2}/i.test(text));
missing.push(...[...labels, ...texts].filter((text) => !russian(text)));
assert.ok(labels.length > 20 && texts.length > 60, "the markup was not read");

// The server: `${...}` stands for any value.
const server = [
  ...[...read("../../server/server.mjs").matchAll(/refuse\(\d+, (?:"([^"]+)"|`([^`]+)`)/g)],
  ...[...read("../../server/bundle.mjs").matchAll(/(?:\bneed\(.*, |new BundleError\()(?:"([^"]+)"|`([^`]+)`)\)/g)],
].map(([, plain, template]) => plain ?? template.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "7"));
missing.push(...server.filter((text) => !russian(text)));
assert.ok(server.length > 50, "the server was not read");
assert.deepEqual(missing, [], "add these to web/src/ru.ts");

// A translation keeps every {value} of its key.
const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map(([hole]) => hole).sort();
for (const [key, words] of Object.entries({ ...page, ...told })) if (typeof words === "string") assert.deepEqual(holes(words), holes(key), key);

assert.equal(t("Play|song", {}, "en"), "Play");
assert.equal(t("Play|song", {}, "ru"), "Включить");
assert.equal(t("about {n} octaves", { n: 2 }, "ru"), "около 2 октав");
assert.equal(t("about {n} octaves", { n: 1.5 }, "ru"), "около 1,5 октавы");
// Nested errors are translated, names of songs are not, unknown texts stay.
assert.equal(known(english("The microphone did not start: {why}", { why: "it was disconnected" }), "ru"), "Микрофон не включился: он отключился");
assert.equal(known("“Bass” is already in the catalog.", "ru"), "Песня «Bass» уже есть в каталоге.");
assert.equal(known(english("{drill} complete · {n}% of detected pitch within half a semitone", { drill: "Hum", n: 80 }), "ru"), "Мычание: готово · 80% услышанных нот с точностью до четверти тона");
assert.equal(known("boom", "ru"), "boom");
assert.equal(known("Wrong name or password.", "en"), "Wrong name or password.");
console.log(`${labels.length + texts.length} texts of the page and ${server.length} of the server are translated`);
