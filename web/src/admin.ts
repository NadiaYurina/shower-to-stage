import { api, type User } from "./api";
import type { Entry } from "./catalog";

type Find = <T extends HTMLElement>(id: string) => T;
type Person = Omit<User, "voices"> & { created: number };

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

/** Раздел админа: песни, люди, приглашение и ключ для скрипта. */
export class AdminPage {
  private readonly $: Find;
  private readonly me: User;
  private readonly changed: () => Promise<void>;
  private queue: Promise<void> = Promise.resolve();

  /** changed - перечитать каталог после загрузки или удаления песни. */
  constructor($: Find, me: User, changed: () => Promise<void>) {
    this.$ = $;
    this.me = me;
    this.changed = changed;
    const input = $<HTMLInputElement>("upload-files"), drop = $("upload");
    input.addEventListener("change", () => { this.add([...input.files ?? []]); input.value = ""; });
    drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (event) => { event.preventDefault(); drop.classList.remove("over"); this.add([...event.dataTransfer?.files ?? []]); });
    $("invite-copy").addEventListener("click", () => void this.act(async () => { await navigator.clipboard.writeText($("invite-link").textContent!); return "Ссылка скопирована."; }));
    this.twice($<HTMLButtonElement>("invite-new"), "Старая перестанет работать. Заменить?", async () => { this.showInvite(await api("POST", "invite", {})); return "Готова новая ссылка."; });
    this.twice($<HTMLButtonElement>("token-new"), "Прежний ключ перестанет работать. Создать?", async () => {
      $("token").textContent = (await api<{ token: string }>("POST", "token", {})).token;
      return "Ключ показан один раз, сохраните его.";
    });
  }

  enter(songs: Entry[]): void {
    this.$("admin-note").textContent = this.$("token").textContent = "";
    this.showSongs(songs);
    void this.act(async () => {
      const [people, invite] = await Promise.all([api<Person[]>("GET", "users"), api<{ invite: string }>("GET", "invite")]);
      this.showPeople(people);
      this.showInvite(invite);
    });
  }

  showSongs(songs: Entry[]): void {
    this.$("admin-songs").replaceChildren(...songs.map(({ slug, title, artist }) => {
      const row = make("li"), remove = make("button", "Удалить", "quiet");
      this.twice(remove, "Точно удалить?", async () => { await api("DELETE", `songs/${slug}`); await this.changed(); return `«${title}» удалена.`; });
      row.append(make("span", `${artist} - ${title}`), remove);
      return row;
    }));
  }

  private showInvite({ invite }: { invite: string }): void {
    this.$("invite-link").textContent = `${location.origin}/#invite=${invite}`;
  }

  private showPeople(people: Person[]): void {
    const reload = async () => this.showPeople(await api<Person[]>("GET", "users"));
    this.$("admin-users").replaceChildren(...people.map(({ id, name, role }) => {
      const row = make("li"), admin = role === "admin";
      row.append(make("span", admin ? `${name}, админ` : name));
      if (id === this.me.id) { row.append(make("small", "это вы")); return row; }
      const change = make("button", admin ? "Сделать обычным" : "Сделать админом", "quiet"), reset = make("button", "Новый пароль", "quiet"), remove = make("button", "Удалить", "quiet");
      this.twice(change, "Точно?", async () => { await api("POST", `users/${id}`, { role: admin ? "user" : "admin" }); await reload(); return `${name}: роль изменена.`; });
      this.twice(reset, "Старый перестанет работать. Сменить?", async () => `${name}, новый пароль: ${(await api<{ password: string }>("POST", `users/${id}/password`, {})).password}`);
      this.twice(remove, "Точно удалить?", async () => { await api("DELETE", `users/${id}`); await reload(); return `${name}: вход удалён.`; });
      row.append(change, reset, remove);
      return row;
    }));
  }

  /** Опасное действие - вторым нажатием на ту же кнопку. */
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

  /** Песни идут по одной: так виден ход и не забивается сеть. */
  private add(files: File[]): void {
    for (const file of files) {
      const row = make("li"), state = make("span", "ждёт очереди");
      row.append(make("span", file.name), state);
      this.$("upload-list").append(row);
      this.queue = this.queue.then(() => this.send(file, row, state, false));
    }
  }

  private async send(file: File, row: HTMLElement, state: HTMLElement, replace: boolean): Promise<void> {
    const { status, answer } = await new Promise<{ status: number; answer: { error?: string; title?: string } }>((done) => {
      // fetch не показывает, сколько уже отправлено.
      const request = new XMLHttpRequest(), finish = () => done({ status: request.status, answer: parse(request.responseText) });
      request.upload.addEventListener("progress", ({ loaded, total }) => { state.textContent = loaded < total ? `${Math.round((loaded / total) * 100)}%` : "проверяю"; });
      request.addEventListener("load", finish);
      request.addEventListener("error", finish);
      request.open("POST", `/api/songs${replace ? "?replace=1" : ""}`);
      request.setRequestHeader("Content-Type", "application/zip");
      request.send(file);
    });
    state.textContent = status === 201 ? "в каталоге" : answer.error ?? "сервер не ответил, попробуйте ещё раз";
    if (status === 201) await this.changed();
    if (status !== 409) return;
    const button = make("button", "Заменить", "quiet");
    button.addEventListener("click", () => { button.remove(); state.textContent = "ждёт очереди"; this.queue = this.queue.then(() => this.send(file, row, state, true)); });
    row.append(button);
  }
}

function parse(text: string): { error?: string } {
  try { return JSON.parse(text); } catch { return {}; }
}
