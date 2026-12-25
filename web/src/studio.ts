import "./laser";
import "./choir-game";
import "./bubble";
import "./warmup";
import "./studio-game";
import "./birdsong";
import "@fontsource-variable/manrope";
import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";

const theme = document.querySelector<HTMLButtonElement>("#theme")!;
function applyTheme(light: boolean) {
  document.documentElement.classList.toggle("light", light);
  theme.textContent = light ? "Dark theme" : "Light theme";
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
