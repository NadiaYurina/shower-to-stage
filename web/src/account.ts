import { api, type User } from "./api";

type Find = <T extends HTMLElement>(id: string) => T;

/** Shows the login until the person signs in, and returns who they are. */
export async function signIn($: Find): Promise<User> {
  const { user, setup, registration } = await api<{ user: User | null; setup: boolean; registration: "invite" | "open" }>("GET", "me");
  if (user) return user;
  // The invite comes in the link as #invite=code: the part after # does not reach the server or its log.
  const invited = /^#invite=([\w-]+)$/.exec(location.hash)?.[1] ?? "", form = $<HTMLFormElement>("sign");
  let joining = setup || invited !== "";
  const invite = $<HTMLInputElement>("sign-invite"), password = $<HTMLInputElement>("sign-password"), submit = $<HTMLButtonElement>("sign-go");
  invite.value = invited;
  const show = () => {
    $("sign-title").textContent = joining ? (setup ? "First sign-in: admin" : "Sign up") : "Sign in";
    $("sign-about").textContent = setup && joining ? "The code for the first admin is in the server log or in the SETUP_CODE variable." : "";
    $("sign-invite-row").hidden = !joining || (registration === "open" && !setup);
    invite.required = !$("sign-invite-row").hidden;
    $("sign-invite-name").textContent = setup ? "Admin code" : "Invitation code";
    password.autocomplete = joining ? "new-password" : "current-password";
    password.minLength = joining ? 8 : 1;
    submit.textContent = joining ? "Create account" : "Log in";
    $("sign-other").textContent = joining ? "I already have an account" : "Create account";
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

/** Name, sign-out and password change on the home page. */
export function showAccount($: Find, user: User): void {
  $("me-name").textContent = user.name;
  $("me-admin").hidden = user.role !== "admin";
  $("me").hidden = false;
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
