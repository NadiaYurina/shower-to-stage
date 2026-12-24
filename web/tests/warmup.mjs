import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";

const server = await createServer({ server: { host: "127.0.0.1", port: 5299 } });
await server.listen();
const browser = await chromium.launch({timeout:8000});
try {
  const page = await browser.newPage({ viewport: {width: 375, height: 760} });
  page.setDefaultTimeout(4000);
  page.on("pageerror", e => console.error(e));
  await page.addInitScript(() => {
    window.streams = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(to, ...args) {
      if (to === this.context.destination && this instanceof GainNode && this.gain.value) {
        window.meter = this.context.createAnalyser();
        connect.call(this, window.meter);
      }
      return connect.call(this, to, ...args);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = new AudioContext().createMediaStreamDestination().stream;
      window.streams.push(stream);
      return stream;
    };
  });
  await page.goto(server.resolvedUrls.local[0] + "#/warm-up", {waitUntil:"domcontentloaded",timeout:6000});
  await page.waitForSelector("[data-program]");
  assert.equal(await page.locator("[data-drill]").count(), 14);
  assert(await page.evaluate(() => document.querySelector("#warmup").scrollWidth <= innerWidth));
  async function checkRepeat() {
    await page.waitForSelector("#wu-phase:text('Sing along')", {timeout: 8500});
    await page.waitForFunction(() => {
      const data = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(data);
      return data.some(v => Math.abs(v) > .005);
    }, null, {timeout: 1500});
  }
  await page.click("[data-program]");
  await page.click("#wu-start");
  await page.waitForSelector("#wu-phase:text('Listen')");
  await page.click("#wu-up");
  await page.click("#wu-next");
  assert.equal(await page.innerText("#wu-title"), "Lip trill");
  await checkRepeat();
  await page.click("#wu-start");
  assert.equal(await page.innerText("#wu-phase"), "Paused");
  await page.click("#wu-back");
  assert.equal(await page.evaluate(() => streams.length), 0);
  await page.click('[data-drill="5"]');
  await page.check("#wu-mic");
  await page.click("#wu-start");
  await page.waitForSelector("#wu-phase:text('Listen')");
  await checkRepeat();
  await page.click("#sections a:first-child");
  await page.waitForFunction(() => streams.length && streams.every(s => !s.active));
  console.log("Warmup OK");
} finally {
  await browser.close();
  await server.close();
}
