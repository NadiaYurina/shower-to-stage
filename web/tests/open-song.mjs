/** Opens a song as if by a catalog link and waits until the page starts loading it. */
export const openSong = (page, slug) => page.evaluate((slug) => new Promise((done) => {
  if (location.hash === `#${slug}`) return done();
  addEventListener("hashchange", () => done(), { once: true });
  location.hash = slug;
}), slug);
export const catalogReady = (page) => page.waitForFunction(() => document.querySelectorAll("#list a").length > 0);
/** A song for two voices for the duet checks. The repository has none: DUET=<folder in data/songs>. */
export const DUET = process.env.DUET ?? "duet";
