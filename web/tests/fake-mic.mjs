// Runs in the page before its own code: page.addInitScript(fakeMic, delay in ms).
export const fakeMic = (delay) => {
  // The microphone is replaced with the track the page plays as the singer's voice: one shared clock, an exact delay.
  let ctx, count = 0;
  window.streams = [];
  window.asks = [];
  const Real = AudioContext;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); ctx = this; } };
  // A meter on the main output: whether the page is really playing, per channel.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (ctx && to === ctx.destination) {
      if (!window.meters) {
        const splitter = ctx.createChannelSplitter(2);
        window.bus = ctx.createGain();
        window.bus.channelCountMode = "explicit";
        connect.call(window.bus, splitter);
        window.meters = [0, 1].map((n) => { const a = ctx.createAnalyser(); a.fftSize = 32768; connect.call(splitter, a, n); return a; });
        // Difference between the channels: zero in mono.
        const minus = ctx.createGain(), side = ctx.createAnalyser();
        minus.gain.value = -1;
        side.fftSize = 32768;
        connect.call(splitter, side, 0);
        connect.call(splitter, minus, 1);
        connect.call(minus, side);
        window.meters.push(side);
      }
      connect.call(this, window.bus);
    }
    return connect.call(this, to, ...rest);
  };
  window.loudness = () => window.meters.map((a) => { const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d); return Math.round(1000 * Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length)); });
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, offset) {
    start.call(this, when, offset);
    if (!window.sink || (count++ % 2 && !window.speakers)) return;
    const copy = ctx.createBufferSource();
    copy.buffer = this.buffer;
    copy.connect(window.sink);
    start.call(copy, when + delay / 1000, offset);
    this.addEventListener("ended", () => setTimeout(() => copy.stop(), delay));
  };
  const give = () => {
    window.sink = ctx.createMediaStreamDestination();
    window.streams.push(window.sink.stream);
    return window.sink.stream;
  };
  MediaDevices.prototype.getUserMedia = async () => {
    if (window.denyMic) throw new DOMException("denied", "NotAllowedError");
    return window.holdMic ? new Promise((resolve) => window.asks.push(() => resolve(give()))) : give();
  };
};
