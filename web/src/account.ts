import { api, type User } from "./api";

type Find = <T extends HTMLElement>(id: string) => T;

/** Who is here, if anyone, and whether the site still waits for its first admin. */
export interface Session { user: User | null; setup: boolean }

/** Prepares the sign-in form. The returned function shows it and says why it is needed. */
export function signForm($: Find, { setup }: Session, done: (user: User) => void): (why: string) => void {
  const form = $<HTMLFormElement>("sign");
  let joining = setup, reason = "";
  const code = $<HTMLInputElement>("sign-code"), password = $<HTMLInputElement>("sign-password"), submit = $<HTMLButtonElement>("sign-go");
  const show = () => {
    $("sign-title").textContent = joining ? (setup ? "First sign-in: admin" : "Sign up") : "Sign in";
    $("sign-about").textContent = setup && joining ? "The code for the first admin is in the server log or in the SETUP_CODE variable." : reason;
    $("sign-code-row").hidden = !joining || !setup;
    code.required = !$("sign-code-row").hidden;
    password.autocomplete = joining ? "new-password" : "current-password";
    password.minLength = joining ? 8 : 1;
    submit.textContent = joining ? "Create account" : "Log in";
    $("sign-other").textContent = joining ? "I already have an account" : "Create account";
    $("sign-error").textContent = "";
  };
  $("sign-other").addEventListener("click", () => { joining = !joining; show(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    $("sign-error").textContent = "";
    try {
      const data = { name: $<HTMLInputElement>("sign-name").value, password: password.value, ...(joining && setup && { code: code.value }) };
      const { user } = await api<{ user: User }>("POST", joining ? "register" : "login", data);
      password.value = "";
      // The next account on this page is not the first admin any more.
      setup = false;
      done(user);
    } catch (error) {
      $("sign-error").textContent = (error as Error).message;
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
  $("me-name").textContent = user.name;
  $("me-admin").hidden = user.role !== "admin";
  $("me").hidden = false;
  $("me-in").hidden = true;
  $("me-out").addEventListener("click", async () => {
    try {
      await api("POST", "logout", {});
      location.replace("/");
    } catch (error) {
      $("me-name").textContent = `You are still signed in. ${(error as Error).message}`;
    }
  });
  const form = $<HTMLFormElement>("password-form");
  $("me-password").addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) $("password-old").focus(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("POST", "me/password", { old: $<HTMLInputElement>("password-old").value, password: $<HTMLInputElement>("password-new").value });
      form.reset();
      $("password-note").textContent = "Password changed. Sign in again on your other devices.";
    } catch (error) {
      $("password-note").textContent = (error as Error).message;
    }
  });
}
