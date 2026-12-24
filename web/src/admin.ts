import { api, signedOut, type User } from "./api";
import type { Entry } from "./catalog";

type Find = <T extends HTMLElement>(id: string) => T;
type Person = Omit<User, "voices"> & { created: number };

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text, className });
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
    this.twice($<HTMLButtonElement>("token-new"), "The previous key will stop working. Create?", async () => {
      $("token").textContent = (await api<{ token: string }>("POST", "token", {})).token;
      return "The key is shown only once, so save it.";
    });
  }

  enter(songs: Entry[]): void {
    this.$("admin-note").textContent = this.$("token").textContent = "";
    this.showSongs(songs);
    void this.act(async () => {
      this.showPeople(await api<Person[]>("GET", "users"));
    });
  }

  showSongs(songs: Entry[]): void {
    this.$("admin-songs").replaceChildren(...songs.map(({ slug, title, artist, open }) => {
      const row = make("li"), remove = make("button", "Delete", "quiet"), access = make("button", open ? "Close to guests" : "Open to guests", "quiet");
      access.addEventListener("click", () => void this.act(async () => { await api("POST", `songs/${slug}`, { open: !open }); await this.changed(); return open ? `“${title}” now needs signing in.` : `“${title}” now plays without signing in.`; }));
      this.twice(remove, "Really delete?", async () => { await api("DELETE", `songs/${slug}`); await this.changed(); return `“${title}” deleted.`; });
      row.append(make("span", `${artist} - ${title}`), access, remove);
      return row;
    }));
  }

  private showPeople(people: Person[]): void {
    const reload = async () => this.showPeople(await api<Person[]>("GET", "users"));
    this.$("admin-users").replaceChildren(...people.map(({ id, name, role }) => {
      const row = make("li"), admin = role === "admin";
      row.append(make("span", admin ? `${name}, admin` : name));
      if (id === this.me.id) { row.append(make("small", "this is you")); return row; }
      const change = make("button", admin ? "Make regular" : "Make admin", "quiet"), reset = make("button", "New password", "quiet"), remove = make("button", "Delete", "quiet");
      this.twice(change, "Are you sure?", async () => { await api("POST", `users/${id}`, { role: admin ? "user" : "admin" }); await reload(); return `${name}: role changed.`; });
      this.twice(reset, "The old one will stop working. Change?", async () => `${name}, new password: ${(await api<{ password: string }>("POST", `users/${id}/password`, {})).password}`);
      this.twice(remove, "Really delete?", async () => { await api("DELETE", `users/${id}`); await reload(); return `${name}: account deleted.`; });
      row.append(change, reset, remove);
      return row;
    }));
  }

  /** A dangerous action takes a second click on the same button. */
  private twice(button: HTMLButtonElement, question: string, work: () => Promise<string>): void {
    const name = button.textContent!;
    let timer = 0;
    const calm = () => { clearTimeout(timer); timer = 0; button.textContent = name; };
    button.addEventListener("click", () => {
      if (!timer) { button.textContent = question; timer = window.setTimeout(calm, 4000); return; }
      calm();
      void this.act(work);
    });
  }

  private async act(work: () => Promise<string | void>): Promise<void> {
    try { this.$("admin-note").textContent = await work() ?? ""; } catch (error) { this.$("admin-note").textContent = (error as Error).message; }
  }

  /** Songs go one at a time: this shows the progress and does not clog the network. */
  private add(files: File[]): void {
    for (const file of files) {
      const row = make("li"), state = make("span", "waiting");
      row.append(make("span", file.name), state);
      this.$("upload-list").append(row);
      this.queue = this.queue.then(() => this.send(file, row, state, false));
    }
  }

  private async send(file: File, row: HTMLElement, state: HTMLElement, replace: boolean): Promise<void> {
    const { status, answer } = await new Promise<{ status: number; answer: { error?: string; title?: string } }>((done) => {
      // fetch does not show how much has been sent.
      const request = new XMLHttpRequest(), finish = () => done({ status: request.status, answer: parse(request.responseText) });
      request.upload.addEventListener("progress", ({ loaded, total }) => { state.textContent = loaded < total ? `${Math.round((loaded / total) * 100)}%` : "checking"; });
      request.addEventListener("load", finish);
      request.addEventListener("error", finish);
      request.open("POST", `/api/songs${replace ? "?replace=1" : ""}`);
      request.setRequestHeader("Content-Type", "application/zip");
      request.send(file);
    });
    state.textContent = status === 201 ? "in the catalog" : status === 401 ? signedOut() : answer.error ?? "the server did not answer, try again";
    if (status === 201) await this.changed();
    if (status !== 409) return;
    const button = make("button", "Replace", "quiet");
    button.addEventListener("click", () => { button.remove(); state.textContent = "waiting"; this.queue = this.queue.then(() => this.send(file, row, state, true)); });
    row.append(button);
  }
}

function parse(text: string): { error?: string } {
  try { return JSON.parse(text); } catch { return {}; }
}
