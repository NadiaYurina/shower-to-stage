import { api, type User } from "./api";

type Find = <T extends HTMLElement>(id: string) => T;

/** Показывает вход, пока человек не войдёт, и отдаёт, кто он. */
export async function signIn($: Find): Promise<User> {
  const { user, setup, registration } = await api<{ user: User | null; setup: boolean; registration: "invite" | "open" }>("GET", "me");
  if (user) return user;
  // Приглашение приходит в ссылке #invite=код: часть после # на сервер и в его журнал не попадает.
  const invited = /^#invite=([\w-]+)$/.exec(location.hash)?.[1] ?? "", form = $<HTMLFormElement>("sign");
  let joining = setup || invited !== "";
  const invite = $<HTMLInputElement>("sign-invite"), password = $<HTMLInputElement>("sign-password"), submit = $<HTMLButtonElement>("sign-go");
  invite.value = invited;
  const show = () => {
    $("sign-title").textContent = joining ? (setup ? "Первый вход: админ" : "Регистрация") : "Вход";
    $("sign-about").textContent = setup && joining ? "Код для первого админа лежит в журнале сервера или в переменной SETUP_CODE." : "";
    $("sign-invite-row").hidden = !joining || (registration === "open" && !setup);
    invite.required = !$("sign-invite-row").hidden;
    $("sign-invite-name").textContent = setup ? "Код админа" : "Код приглашения";
    password.autocomplete = joining ? "new-password" : "current-password";
    password.minLength = joining ? 8 : 1;
    submit.textContent = joining ? "Зарегистрироваться" : "Войти";
    $("sign-other").textContent = joining ? "У меня уже есть вход" : "Зарегистрироваться";
    $("sign-error").textContent = "";
  };
  $("sign-other").addEventListener("click", () => { joining = !joining; show(); });
  show();
  form.hidden = false;
  $("sign-name").focus();
  return new Promise((done) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    $("sign-error").textContent = "";
    try {
      const data = { name: $<HTMLInputElement>("sign-name").value, password: password.value, ...(joining && { invite: invite.value }) };
      const { user } = await api<{ user: User }>("POST", joining ? "register" : "login", data);
      password.value = "";
      form.hidden = true;
      if (invited) history.replaceState(null, "", "#");
      done(user);
    } catch (error) {
      $("sign-error").textContent = (error as Error).message;
    } finally {
      submit.disabled = false;
    }
  }));
}

/** Имя, выход и смена пароля на главной. */
export function showAccount($: Find, user: User): void {
  $("me-name").textContent = user.name;
  $("me-admin").hidden = user.role !== "admin";
  $("me").hidden = false;
  $("me-out").addEventListener("click", () => void api("POST", "logout", {}).catch(() => {}).finally(() => location.replace("/")));
  const form = $<HTMLFormElement>("password-form");
  $("me-password").addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) $("password-old").focus(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("POST", "me/password", { old: $<HTMLInputElement>("password-old").value, password: $<HTMLInputElement>("password-new").value });
      form.reset();
      $("password-note").textContent = "Пароль изменён, на других устройствах нужно войти заново.";
    } catch (error) {
      $("password-note").textContent = (error as Error).message;
    }
  });
}
