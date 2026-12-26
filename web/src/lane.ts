import { t as translate } from "./i18n";
import { isHit, type Judged } from "./take";
import { frameAt, noteName, pitchBetween, pitchRange, type Song, type Voice, type Word } from "./song";

const PIXELS_PER_SECOND = 170;
const PLAYHEAD = 0.3;
const WORD_FONT = "600 19px 'Avenir Next', 'Segoe UI', system-ui, sans-serif";
/** A gap in singing shorter than this does not break the line. */
const BRIDGE_FRAMES = 3;
/** A jump larger than this in one frame is a change of source, not singing: we do not connect the line. */
const JUMP_SEMITONES = 5;
/** Voice points further apart than this are not connected: nobody sang between them. */
const MAX_GAP_SECONDS = 0.05;

/** Voice color; a word sung together gets the color of regular text. */
export const voiceColor = (voices: number[]) => css(voices.length === 1 ? ["--voice", "--voice2"][voices[0]!] ?? "--text" : "--text");

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Fits the canvas to its size on the screen and returns the context in CSS pixels. */
function prepare(canvas: HTMLCanvasElement) {
  const ratio = devicePixelRatio || 1;
  const { clientWidth: width, clientHeight: height } = canvas;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/** Draws the confident or the uncertain part of the line between frames from..to; the line breaks at pauses. */
function strokePitch(ctx: CanvasRenderingContext2D, song: Song, voice: Voice, sure: 0 | 1, from: number, to: number, x: (t: number) => number, y: (m: number) => number) {
  ctx.beginPath();
  let gap = Infinity, previous = 0;
  for (let i = Math.max(0, from); i <= Math.min(to, voice.pitch.length - 1); i++) {
    const midi = voice.pitch[i];
    if (midi == null || voice.sure[i] !== sure) { gap++; continue; }
    const px = x(song.firstFrame + i * song.frame);
    if (gap > BRIDGE_FRAMES || Math.abs(midi - previous) > JUMP_SEMITONES) ctx.moveTo(px, y(midi)); else ctx.lineTo(px, y(midi));
    gap = 0;
    previous = midi;
  }
  ctx.stroke();
}

/** What to show about the person's voice: what was sung, the live point and a hint where to move. */
export interface Singer {
  /** Which voice's part they sing. */
  voice: number;
  line: (Judged | null)[];
  /** Pitch right now; null - silent. */
  midi: number | null;
  /** Difference from the singer right now, semitones; null - nothing to compare with. */
  off: number | null;
}

export class Lane {
  private readonly range: [number, number];
  private readonly words: (Word & { midi: number })[];
  private readonly colors = {
    grid: css("--grid"), text: css("--text"), dim: css("--dim"), past: css("--past"), hit: css("--hit"), miss: css("--miss"),
  };

  constructor(private readonly canvas: HTMLCanvasElement, private readonly song: Song) {
    this.range = pitchRange(song);
    let last = (this.range[0] + this.range[1]) / 2;
    this.words = song.lines.flatMap((line) => line.words).map((word) => {
      // The label stands at the start of the word, so the pitch is that of its first syllable too.
      const heights = word.voices.map((n) => {
        const voice = song.voices[n]!;
        return pitchBetween(song, voice, word.start, Math.min(word.end, word.start + 0.3)) ?? pitchBetween(song, voice, word.start, word.end);
      }).filter((v) => v !== null);
      if (heights.length) last = Math.max(...heights);
      return { ...word, midi: last };
    });
  }

  /** How many seconds of the song are visible to the left and right of the cursor. */
  visible(now: number): [number, number] {
    const width = this.canvas.clientWidth;
    return [now - (width * PLAYHEAD) / PIXELS_PER_SECOND, now + (width * (1 - PLAYHEAD)) / PIXELS_PER_SECOND];
  }

  draw(now: number, singer: Singer | null): void {
    const { ctx, width, height } = prepare(this.canvas);
    const { song, colors } = this;
    const [low, high] = this.range;
    const top = 40, bottom = 16;
    const step = (height - top - bottom) / (high - low);
    const head = width * PLAYHEAD;
    const x = (t: number) => head + (t - now) * PIXELS_PER_SECOND;
    const y = (m: number) => height - bottom - (Math.max(low, Math.min(high, m)) - low) * step;
    const [from, to] = this.visible(now);

    ctx.font = "12px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (let m = Math.ceil(low); m <= high; m++) {
      const natural = ![1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
      if (!natural) continue;
      ctx.fillStyle = colors.grid;
      ctx.fillRect(0, y(m), width, m % 12 === 0 ? 2 : 1);
      ctx.fillStyle = colors.dim;
      if (step * 2 > 13 || m % 12 === 0) ctx.fillText(noteName(m), 8, y(m) - 8);
    }

    const noteHeight = Math.max(8, Math.min(22, step * 1.3));
    const nowFrame = frameAt(song, now);
    ctx.lineJoin = ctx.lineCap = "round";
    song.voices.forEach((voice, n) => {
      const color = voiceColor([n]);
      // The second singer's part recedes into the background when singing the first one's.
      const weight = singer && singer.voice !== n ? 0.35 : 1;
      ctx.fillStyle = color;
      for (const note of voice.notes) {
        if (note.end < from || note.start > to) continue;
        const active = note.start <= now && now < note.end;
        ctx.globalAlpha = (active ? 0.55 : note.end < now ? 0.12 : 0.26) * (note.sure ? 1 : 0.5) * weight;
        ctx.beginPath();
        ctx.roundRect(x(note.start), y(note.midi) - noteHeight / 2, Math.max(4, (note.end - note.start) * PIXELS_PER_SECOND - 2), noteHeight, noteHeight / 2);
        ctx.fill();
      }
      ctx.strokeStyle = color;
      for (const sure of [0, 1] as const) {
        ctx.lineWidth = sure ? 3 : 1.5;
        ctx.globalAlpha = (sure ? 0.35 : 0.2) * weight;
        strokePitch(ctx, song, voice, sure, frameAt(song, from), nowFrame, x, y);
        ctx.globalAlpha = (sure ? 1 : 0.5) * weight;
        strokePitch(ctx, song, voice, sure, nowFrame, frameAt(song, to), x, y);
      }
      ctx.globalAlpha = 1;
    });

    ctx.font = WORD_FONT;
    let previous = { right: -Infinity, y: 0 };
    for (const word of this.words) {
      if (word.end < from - 1 || word.start > to) continue;
      const left = x(word.start);
      let wordY = y(word.midi) - noteHeight / 2 - 16;
      // Neighboring words at the same pitch must not overlap.
      if (left < previous.right + 5 && Math.abs(wordY - previous.y) < 22) wordY = previous.y - 22;
      wordY = Math.max(12, wordY);
      ctx.fillStyle = word.end < now ? colors.past : word.start <= now || song.voices.length > 1 ? voiceColor(word.voices) : colors.text;
      ctx.fillText(word.text, left, wordY);
      previous = { right: left + ctx.measureText(word.text).width, y: wordY };
    }

    ctx.fillStyle = colors.text;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(head - 1, 0, 2, height);
    ctx.globalAlpha = 1;
    song.voices.forEach((voice, n) => {
      const current = voice.pitch[nowFrame];
      if (current == null) return;
      ctx.fillStyle = voiceColor([n]);
      ctx.beginPath();
      ctx.arc(head, y(current), singer ? 6 : 9, 0, Math.PI * 2);
      ctx.fill();
    });
    if (singer) this.drawSinger(ctx, singer, x, y, head);
  }

  private drawSinger(ctx: CanvasRenderingContext2D, singer: Singer, x: (t: number) => number, y: (m: number) => number, head: number): void {
    const { colors } = this;
    const color = (off: number | null) => (off === null ? colors.dim : isHit(off) ? colors.hit : colors.miss);
    ctx.lineWidth = 5;
    let previous: Judged | null = null;
    for (const point of singer.line) {
      if (point && previous && Math.abs(point.midi - previous.midi) <= JUMP_SEMITONES && point.time - previous.time <= MAX_GAP_SECONDS) {
        // A miss is dashed: it differs from a hit without relying on color.
        const miss = point.off !== null && !isHit(point.off);
        if (miss && (point.time * PIXELS_PER_SECOND) % 18 > 9) { previous = point; continue; }
        ctx.strokeStyle = color(point.off);
        ctx.beginPath();
        ctx.moveTo(x(previous.time), y(previous.midi));
        ctx.lineTo(x(point.time), y(point.midi));
        ctx.stroke();
      }
      previous = point;
    }
    if (singer.midi === null) return;
    ctx.fillStyle = color(singer.off);
    ctx.strokeStyle = colors.text;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(head, y(singer.midi), 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (singer.off === null || isHit(singer.off)) return;
    ctx.font = "700 17px 'Avenir Next', 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(translate(singer.off < 0 ? "▲ higher" : "▼ lower"), head - 20, y(singer.midi));
    ctx.textAlign = "left";
  }
}

/** The whole song as one strip: it shows the choruses and is handy for seeking. */
export function drawOverview(canvas: HTMLCanvasElement, song: Song, now: number): void {
  const { ctx, width, height } = prepare(canvas);
  const [low, high] = pitchRange(song);
  const x = (t: number) => (t / song.duration) * width;
  const y = (m: number) => height - 5 - ((Math.max(low, Math.min(high, m)) - low) / (high - low)) * (height - 10);
  song.voices.forEach((voice, n) => {
    const color = voiceColor([n]), past = css("--past");
    for (const note of voice.notes) {
      ctx.fillStyle = note.end < now ? past : color;
      ctx.fillRect(x(note.start), y(note.midi) - 1.5, Math.max(1, x(note.end) - x(note.start)), 3);
    }
  });
  ctx.fillStyle = css("--text");
  ctx.fillRect(x(now) - 1, 0, 2, height);
}
