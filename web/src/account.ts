import { api, type User } from "./api";
import { known, say, t, trouble, type Key } from "./i18n";

type Find = <T extends HTMLElement>(id: string) => T;

/** Who is here, if anyone, and whether the site still waits for its first admin. */
export interface Session { user: User | null; setup: boolean }

/** Prepares the sign-in form. The returned function shows it and says why it is needed. */
export function signForm($: Find, { setup }: Session, done: (user: User) => void): (why: Key | "") => void {
  const form = $<HTMLFormElement>("sign");
  let joining = setup, reason: Key | "" = "";
  const code = $<HTMLInputElement>("sign-code"), password = $<HTMLInputElement>("sign-password"), submit = $<HTMLButtonElement>("sign-go");
  const show = () => {
    const title: Key = joining ? (setup ? "First sign-in: admin" : "Sign up") : "Sign in|title", go: Key = joining ? "Create account" : "Log in", other: Key = joining ? "I already have an account" : "Create account";
    const about: Key | "" = setup && joining ? "The code for the first admin is in the server log or in the SETUP_CODE variable." : reason;
    say($("sign-title"), () => t(title));
    say($("sign-about"), about && (() => t(about)));
    $("sign-code-row").hidden = !joining || !setup;
    code.required = !$("sign-code-row").hidden;
    password.autocomplete = joining ? "new-password" : "current-password";
    password.minLength = joining ? 8 : 1;
    say(submit, () => t(go));
    say($("sign-other"), () => t(other));
    say($("sign-error"), "");
  };
  $("sign-other").addEventListener("click", () => { joining = !joining; show(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    say($("sign-error"), "");
    try {
      const data = { name: $<HTMLInputElement>("sign-name").value, password: password.value, ...(joining && setup && { code: code.value }) };
      const { user } = await api<{ user: User }>("POST", joining ? "register" : "login", data);
      password.value = "";
      // The next account on this page is not the first admin any more.
      setup = false;
      done(user);
    } catch (error) {
      say($("sign-error"), trouble(error));
    } finally {
      submit.disabled = false;
    }
  });
  return (why) => {
    reason = why;
    show();
    $("sign-name").focus();
  };
}

/** Name, sign-out and password change on the home page. */
export function showAccount($: Find, user: User): void {
  say($("me-name"), user.name);
  $("me-admin").hidden = user.role !== "admin";
  $("me").hidden = false;
  $("me-in").hidden = true;
  $("me-out").addEventListener("click", async () => {
    try {
      await api("POST", "logout", {});
      location.replace("/");
    } catch (error) {
      say($("me-name"), () => t("You are still signed in. {why}", { why: known((error as Error).message) }));
    }
  });
  const form = $<HTMLFormElement>("password-form");
  $("me-password").addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) $("password-old").focus(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("POST", "me/password", { old: $<HTMLInputElement>("password-old").value, password: $<HTMLInputElement>("password-new").value });
      form.reset();
      say($("password-note"), () => t("Password changed. Sign in again on your other devices."));
    } catch (error) {
      say($("password-note"), trouble(error));
    }
  });
}
