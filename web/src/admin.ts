import { api, signedOut, type User } from "./api";
import type { Entry } from "./catalog";
import { known, say, t, trouble, type Key, type Words } from "./i18n";

type Find = <T extends HTMLElement>(id: string) => T;
type Person = Omit<User, "voices"> & { created: number };

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

/** A button whose name follows the language. */
function named(name: Key): HTMLButtonElement {
  const button = make("button", "", "quiet");
  say(button, () => t(name));
  return button;
}

/** Admin section: songs, people and the key for the script. */
export class AdminPage {
  private readonly $: Find;
  private readonly me: User;
  private readonly changed: () => Promise<void>;
  private queue: Promise<void> = Promise.resolve();

  /** changed - reload the catalog after a song is uploaded or deleted. */
  constructor($: Find, me: User, changed: () => Promise<void>) {
    this.$ = $;
    this.me = me;
    this.changed = changed;
    const input = $<HTMLInputElement>("upload-files"), drop = $("upload");
    input.addEventListener("change", () => { this.add([...input.files ?? []]); input.value = ""; });
    drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (event) => { event.preventDefault(); drop.classList.remove("over"); this.add([...event.dataTransfer?.files ?? []]); });
    this.twice($<HTMLButtonElement>("token-new"), "Create key", "The previous key will stop working. Create?", async () => {
      $("token").textContent = (await api<{ token: string }>("POST", "token", {})).token;
      return () => t("The key is shown only once, so save it.");
    });
  }

  enter(songs: Entry[]): void {
    say(this.$("admin-note"), "");
    this.$("token").textContent = "";
    this.showSongs(songs);
    void this.act(async () => {
      this.showPeople(await api<Person[]>("GET", "users"));
    });
  }

  showSongs(songs: Entry[]): void {
    this.$("admin-songs").replaceChildren(...songs.map(({ slug, title, artist, open }) => {
      const row = make("li"), remove = named("Delete"), access = named(open ? "Close to guests" : "Open to guests");
      access.addEventListener("click", () => void this.act(async () => { await api("POST", `songs/${slug}`, { open: !open }); await this.changed(); return () => t(open ? "“{title}” now needs signing in." : "“{title}” now plays without signing in.", { title }); }));
      this.twice(remove, "Delete", "Really delete?", async () => { await api("DELETE", `songs/${slug}`); await this.changed(); return () => t("“{title}” deleted.", { title }); });
      row.append(make("span", `${artist} - ${title}`), access, remove);
      return row;
    }));
  }

  private showPeople(people: Person[]): void {
    const reload = async () => this.showPeople(await api<Person[]>("GET", "users"));
    this.$("admin-users").replaceChildren(...people.map(({ id, name, role }) => {
      const row = make("li"), who = make("span"), you = make("small"), admin = role === "admin";
      say(who, admin ? () => t("{name}, admin", { name }) : name);
      say(you, () => t("this is you"));
      row.append(who);
      if (id === this.me.id) { row.append(you); return row; }
      const rights: Key = admin ? "Make regular" : "Make admin", change = named(rights), reset = named("New password"), remove = named("Delete");
      this.twice(change, rights, "Are you sure?", async () => { await api("POST", `users/${id}`, { role: admin ? "user" : "admin" }); await reload(); return () => t("{name}: role changed.", { name }); });
      this.twice(reset, "New password", "The old one will stop working. Change?", async () => {
        const { password } = await api<{ password: string }>("POST", `users/${id}/password`, {});
        return () => t("{name}, new password: {password}", { name, password });
      });
      this.twice(remove, "Delete", "Really delete?", async () => { await api("DELETE", `users/${id}`); await reload(); return () => t("{name}: account deleted.", { name }); });
      row.append(change, reset, remove);
      return row;
    }));
  }

  /** A dangerous action takes a second click on the same button. */
  private twice(button: HTMLButtonElement, name: Key, question: Key, work: () => Promise<Words>): void {
    let timer = 0;
    const calm = () => { clearTimeout(timer); timer = 0; say(button, () => t(name)); };
    button.addEventListener("click", () => {
      if (!timer) { say(button, () => t(question)); timer = window.setTimeout(calm, 4000); return; }
      calm();
      void this.act(work);
    });
  }

  private async act(work: () => Promise<Words | void>): Promise<void> {
    const note = this.$("admin-note");
    try { say(note, await work() ?? ""); } catch (error) { say(note, trouble(error)); }
  }

  /** Songs go one at a time: this shows the progress and does not clog the network. */
  private add(files: File[]): void {
    for (const file of files) {
      const row = make("li"), state = make("span");
      say(state, () => t("waiting"));
      row.append(make("span", file.name), state);
      this.$("upload-list").append(row);
      this.queue = this.queue.then(() => this.send(file, row, state, false));
    }
  }

  private async send(file: File, row: HTMLElement, state: HTMLElement, replace: boolean): Promise<void> {
    const { status, answer } = await new Promise<{ status: number; answer: { error?: string; title?: string } }>((done) => {
      // fetch does not show how much has been sent.
      const request = new XMLHttpRequest(), finish = () => done({ status: request.status, answer: parse(request.responseText) });
      request.upload.addEventListener("progress", ({ loaded, total }) => { say(state, loaded < total ? `${Math.round((loaded / total) * 100)}%` : () => t("checking")); });
      request.addEventListener("load", finish);
      request.addEventListener("error", finish);
      request.open("POST", `/api/songs${replace ? "?replace=1" : ""}`);
      request.setRequestHeader("Content-Type", "application/zip");
      request.send(file);
    });
    const outcome = status === 201 ? "in the catalog" : status === 401 ? signedOut() : answer.error ?? "the server did not answer, try again";
    say(state, () => known(outcome));
    if (status === 201) await this.changed();
    if (status !== 409) return;
    const button = named("Replace");
    button.addEventListener("click", () => { button.remove(); say(state, () => t("waiting")); this.queue = this.queue.then(() => this.send(file, row, state, true)); });
    row.append(button);
  }
}

function parse(text: string): { error?: string } {
  try { return JSON.parse(text); } catch { return {}; }
}
