import "./laser";
import { currentLanguage, localize, say, setLanguage, t } from "./i18n";
import "./choir-game";
import "./bubble";
import "./warmup";
import "./studio-game";
import "./birdsong";
import "@fontsource-variable/manrope";
import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";

localize(document.body);
const language = document.querySelector<HTMLButtonElement>("#language")!;
/** The button is named after the other language, in that language. */
function showLanguage() {
  const now = currentLanguage();
  document.documentElement.lang = now;
  language.lang = now === "en" ? "ru" : "en";
  language.textContent = now === "en" ? "Русский" : "English";
}
showLanguage();
language.onclick = () => {
  setLanguage(currentLanguage() === "en" ? "ru" : "en");
  showLanguage();
};

const theme = document.querySelector<HTMLButtonElement>("#theme")!;
function applyTheme(light: boolean) {
  document.documentElement.classList.toggle("light", light);
  say(theme, () => t(light ? "Dark theme" : "Light theme"));
}
applyTheme(localStorage.getItem("studio-theme") === "light");
theme.onclick = () => {
  const light = !document.documentElement.classList.contains("light");
  applyTheme(light);
  localStorage.setItem("studio-theme", light ? "light" : "dark");
};

export function studio(address: string) {
  const panel = ["/warm-up", "/games"].includes(address) ? address : "";
  for (const link of document.querySelectorAll<HTMLAnchorElement>("#sections a")) {
    if (link.hash.slice(1) === panel) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const section of document.querySelectorAll<HTMLElement>("[data-panel]")) {
    section.hidden = section.dataset.panel !== panel;
  }
  for (const id of ["list", "tools", "voice-card"]) document.getElementById(id)!.hidden = Boolean(panel);
  return Boolean(panel);
}
