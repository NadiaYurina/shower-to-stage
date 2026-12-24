/** Открывает песню, как по ссылке из каталога, и ждёт, пока страница начнёт её грузить. */
export const openSong = (page, slug) => page.evaluate((slug) => new Promise((done) => {
  if (location.hash === `#${slug}`) return done();
  addEventListener("hashchange", () => done(), { once: true });
  location.hash = slug;
}), slug);
export const catalogReady = (page) => page.waitForFunction(() => document.querySelectorAll("#list a").length > 0);
/** Песня на два голоса для проверок дуэта. Своей в репозитории нет: DUET=<папка из data/songs>. */
export const DUET = process.env.DUET ?? "duet";
