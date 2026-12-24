// Выполняется в странице до её кода: page.addInitScript(fakeMic, задержка в мс).
export const fakeMic = (delay) => {
  // Микрофон подменён дорожкой, которую страница играет как голос певца: часы общие, задержка точная.
  let ctx, count = 0;
  window.streams = [];
  window.asks = [];
  const Real = AudioContext;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); ctx = this; } };
  // Прибор на общем выходе: играет ли страница на самом деле, по каналам.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (ctx && to === ctx.destination) {
      if (!window.meters) {
        const splitter = ctx.createChannelSplitter(2);
        window.bus = ctx.createGain();
        window.bus.channelCountMode = "explicit";
        connect.call(window.bus, splitter);
        window.meters = [0, 1].map((n) => { const a = ctx.createAnalyser(); a.fftSize = 32768; connect.call(splitter, a, n); return a; });
        // Разница каналов: в моно ноль.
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
    if (window.denyMic) throw new DOMException("нет", "NotAllowedError");
    return window.holdMic ? new Promise((resolve) => window.asks.push(() => resolve(give()))) : give();
  };
};
