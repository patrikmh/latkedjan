import type { Phase, SongRef } from "../shared/types.ts";

/**
 * The jukebox, drawn in plain 2D canvas: a lit record library along the bottom,
 * a selector carriage that runs along it, and a large record on a neon-ringed
 * platter. Every game event becomes a short mechanical sequence: judging scans the
 * library, approval fetches a record to the platter, rejection pulls one halfway
 * out, flashes red and drops it back.
 */
export interface Jukebox {
  resize(width: number, height: number): void;
  setFraming(mode: "backdrop" | "window"): void;
  setPhase(phase: Phase): void;
  setSongs(songs: SongRef[]): void;
  approve(song: SongRef, index: number, star: boolean): void;
  reject(): void;
  setAccent(color: string): void;
  setUrgency(level: number): void;
  /** How far the playing song has come, 0 to 1, or null when nothing plays. */
  setProgress(progress: number | null): void;
  /** A cover image for the record of a song (key: "title|artist" in lower case). */
  setArtwork(key: string, url: string): void;
  /** A touch in the window, in CSS pixels from its top left: the platter, a valve or the rack answers. */
  poke(x: number, y: number): void;
  /** Called at the moment a record lands on the platter, or a rejected one drops back. */
  onMoment(listener: ((moment: "land" | "reject") => void) | null): void;
  destroy(): void;
}

const SLOTS = 40;
const CYAN = "#ffe9c7"; // warm white glints (the name stays for the old call sites)
const AMBER = "#ffb547";
const RED = "#ff3b55";
const GOLD = "#ffd76b";

// Label colours for the records in the library: neon-era paper colours.
/** Record labels in the colours of real fifties and sixties pressings. */
const LABELS = [
  { paper: "#b8292f", ink: "#fbeee0" },
  { paper: "#efe2c4", ink: "#2a1d14" },
  { paper: "#e3a33b", ink: "#24160a" },
  { paper: "#1f2433", ink: "#e9dcc4" },
  { paper: "#7b2140", ink: "#f6e6d6" },
  { paper: "#2f4a3a", ink: "#efe4cf" },
];

const ease = {
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  mech: (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2),
  back: (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2),
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Which library slot holds the n:th record of the chain: spread out, never adjacent. */
export function slotFor(index: number) {
  return (index * 11 + 5) % SLOTS;
}

interface Flight {
  slot: number;
  x: number;
  y: number;
  r: number;
  face: number; // 0 = seen edge-on as a spine, 1 = seen face-on
  color: string;
  glow: number;
}

interface Layout {
  w: number;
  h: number;
  cx: number;
  cy: number;
  R: number;
  shelfX: number;
  shelfW: number;
  shelfTop: number;
  shelfH: number;
  pitch: number;
  pivotX: number;
  pivotY: number;
  armLen: number;
}

function hexToRgb(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xff4fa3;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: string, b: string, t: number) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const c = x.map((v, i) => Math.round(lerp(v, y[i], clamp01(t))));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function mixArr(a: number[], b: number[], t: number) {
  const c = a.map((v, i) => Math.round(lerp(v, b[i], clamp01(t))));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function rgba(color: string, alpha: number) {
  if (color.startsWith("rgb(")) return color.replace("rgb(", "rgba(").replace(")", `, ${alpha})`);
  const [r, g, b] = hexToRgb(color);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function createJukebox(canvas: HTMLCanvasElement): Jukebox {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d canvas");
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  let width = 300;
  let height = 150;
  let framing: "backdrop" | "window" = "window";
  let phase: Phase = "start";
  let accent = "#ff4fa3";
  let urgency = 0;
  let raf = 0;
  let last = performance.now();
  let clock = 0;
  let layout = computeLayout();

  // Mechanism state.
  let platterAngle = 0;
  let platterSpeed = 0;
  let current: { slot: number; song: SongRef | null; star: boolean } | null = null;
  let flight: Flight | null = null;
  let carriage = SLOTS / 2;
  let carriageGlow = 0.4;
  let carriageBusy = false;
  let arm = 0; // 0 = at rest, 1 = on the record
  let flash: { color: string; alpha: number } = { color: RED, alpha: 0 };
  let rings: { t: number; color: string }[] = [];
  let sparks: { a: number; d: number; v: number; life: number; color: string }[] = [];
  let ringBoost = 0;
  let shake = 0;
  // The valves answer what happens: a flare when a record lands, a power dip on a rejection.
  const valveFlare = [0, 0];
  let valveDip = 0;
  let valveBoxes: { index: number; x: number; top: number; bottom: number; width: number }[] = [];
  // A finger on the platter gives it a spin of its own.
  let platterKick = 0;
  let momentListener: ((moment: "land" | "reject") => void) | null = null;
  // Play feel: the library lights up with every record played, the whole box runs
  // hotter as the chain grows, and turns hand over with a wave of the next colour.
  let chainCount = 0;
  let heat = 0;
  let playedSlots = new Set<number>();
  let shown = hexToRgb(accent);
  let wave: { t: number; color: string; strength: number } | null = null;
  let lastWave = 0;
  let floaters: { text: string; t: number; color: string; size: number }[] = [];
  let dust: { x: number; y: number; v: number; life: number; color: string }[] = [];
  let progressTarget = 0;
  let progressShown = 0;
  const covers = new Map<string, HTMLImageElement>();
  const slotLift = new Float32Array(SLOTS); // pulled out of the shelf, in spine heights
  const slotLight = new Float32Array(SLOTS);

  /* ---------- tweens and a sequence queue ---------- */

  type Tween = { start: number; duration: number; update: (t: number) => void; resolve: () => void };
  let tweens: Tween[] = [];
  const tween = (seconds: number, update: (t: number) => void) =>
    new Promise<void>((resolve) => {
      tweens.push({ start: clock, duration: Math.max(0.001, seconds), update, resolve });
    });
  const wait = (seconds: number) => tween(seconds, () => undefined);
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (sequence: () => Promise<void>) => {
    queue = queue.then(sequence).catch((error) => console.warn("jukebox_sequence", error));
  };

  /* ---------- layout ---------- */

  function computeLayout(): Layout {
    const w = width;
    const h = height;
    // A very low window has no room for the rack: just the platter, centred.
    const mini = h < 150;
    const shelfH = mini ? 0 : Math.min(h * 0.15, 84);
    const shelfTop = mini ? h + 40 : h - shelfH - Math.max(18, h * 0.05);
    const top = h * 0.03;
    const avail = (mini ? h : shelfTop) - top;
    const R = mini
      ? Math.max(22, Math.min(h * 0.36, w * 0.2))
      : Math.max(40, Math.min(avail / 2.62, w * 0.2));
    const cx = w * 0.5;
    const cy = mini ? h / 2 : top + avail / 2;
    const shelfW = Math.min(w * 0.88, R * 6.8);
    const shelfX = cx - shelfW / 2;
    return {
      w,
      h,
      cx,
      cy,
      R,
      shelfX,
      shelfW,
      shelfTop,
      shelfH,
      pitch: shelfW / SLOTS,
      pivotX: cx + R * 1.42,
      pivotY: cy - R * 0.78,
      armLen: R * 1.5,
    };
  }

  const slotX = (slot: number) => layout.shelfX + layout.pitch * (slot + 0.5);
  const spineW = () => Math.max(4, layout.pitch * 0.62);

  /* ---------- drawing ---------- */

  function glowStroke(color: string, blur: number, lineWidth: number, path: () => void, alpha = 1) {
    ctx!.save();
    ctx!.globalAlpha = alpha;
    ctx!.strokeStyle = color;
    ctx!.lineWidth = lineWidth;
    ctx!.shadowColor = color;
    ctx!.shadowBlur = blur;
    ctx!.beginPath();
    path();
    ctx!.stroke();
    // A white-hot core makes the tube read as lit glass.
    ctx!.shadowBlur = 0;
    ctx!.globalAlpha = alpha * 0.8;
    ctx!.strokeStyle = "rgba(255,255,255,0.85)";
    ctx!.lineWidth = Math.max(1, lineWidth * 0.28);
    ctx!.beginPath();
    path();
    ctx!.stroke();
    ctx!.restore();
  }

  function drawBackground() {
    const { w, h, cx, cy, R } = layout;
    // No box: the canvas is clear, so the turntable stands on the cabinet itself.
    ctx!.save();
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    ctx!.restore();
    // A soft pool of the player's colour behind the platter, fading out well inside the edges.
    const edge = safeRadius();
    const halo = ctx!.createRadialGradient(cx, cy, R * 0.6, cx, cy, Math.max(R * 0.7, Math.min(R * 2.6, edge)));
    halo.addColorStop(0, rgba(ringColor(), 0.14 + heat * 0.14 + ringBoost * 0.2));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx!.fillStyle = halo;
    ctx!.fillRect(0, 0, w, h);
  }

  /** The largest radius around the platter that stays inside the canvas, so glows never show an edge. */
  function safeRadius() {
    const { w, h, cx, cy } = layout;
    return Math.max(1, Math.min(cx, cy, w - cx, h - cy) * 0.98);
  }

  function ringColor() {
    return mixArr(shown, hexToRgb(RED), urgency);
  }

  /** A kick on every beat while the record turns; 0 when the platter stands still. */
  function beat() {
    const playing = clamp01((platterSpeed - 1) / 3);
    if (playing <= 0 || reduced) return 0;
    const phase = (clock * 118) / 60;
    const kick = Math.pow(Math.max(0, Math.cos(phase * Math.PI * 2)), 8);
    const off = 0.35 * Math.pow(Math.max(0, Math.cos(phase * Math.PI * 4 + 1.3)), 10);
    return playing * Math.min(1, kick + off);
  }

  /** An amplifier valve on each side of the platter: glass envelope, glowing heater, a blue glow that swells with the music. */
  let leftSpeakerX: number | null = null;

  function drawSpeakers() {
    const { w, h, cx, R, shelfTop, pivotX } = layout;
    leftSpeakerX = null;
    valveBoxes = [];
    const bump = beat();
    const color = ringColor();
    const { cy } = layout;
    const top = Math.max(h * 0.08, cy - R * 0.98);
    const bottom = Math.min(shelfTop - Math.max(14, h * 0.035), cy + R * 1.1);
    const height = bottom - top;
    if (height < R * 0.9) return;
    const sides = [
      { from: Math.max(24, w * 0.035), to: cx - R * 1.36 },
      { from: pivotX + R * 0.3, to: w - Math.max(24, w * 0.035) },
    ];
    sides.forEach((side, index) => {
      const space = side.to - side.from;
      const width = Math.min(space * 0.62, R * 0.46, height * 0.4);
      if (width < R * 0.3) return;
      // Close to the platter and mirrored around it, unless the side is too narrow.
      const ideal = index === 0 ? cx - R * 2.35 : cx + R * 2.35;
      const midX = Math.max(side.from + width * 0.6, Math.min(side.to - width * 0.6, ideal));
      const x = midX - width / 2;
      if (index === 0) leftSpeakerX = midX;
      // A slow, uneven breath in the heater, so the two valves never glow alike.
      const flicker = reduced ? 0 : Math.sin(clock * 1.7 + index * 2.1) * 0.04 + Math.sin(clock * 5.3 + index) * 0.02;
      // What the game is doing shows in the glass: a voice makes them flicker, the judge makes them
      // alternate, a landed record flares them, a rejection dips the power.
      const voice = phase === "listening" && !reduced ? 0.3 + 0.4 * Math.abs(Math.sin(clock * 9.3 + index * 1.7) * Math.sin(clock * 4.1 + index)) : 0;
      const thinking = phase === "judging" && !reduced ? 0.45 * (0.5 + 0.5 * Math.sin(clock * 3.2 + index * Math.PI)) : 0;
      const flare = valveFlare[index];
      const dip = valveDip > 0 ? valveDip * (reduced ? 0.6 : Math.random() < 0.35 ? 1 : 0.55) : 0;
      const heat = clamp01((0.82 + flicker + urgency * 0.18 + flare * 0.3) * (1 - dip * 0.85));
      const swell = clamp01((bump * 0.9 + urgency * 0.35 + voice + thinking + flare * 0.9) * (1 - dip));
      valveBoxes.push({ index, x: midX, top: Math.max(h * 0.08, cy - R * 0.98), bottom: Math.min(shelfTop - Math.max(14, h * 0.035), cy + R * 1.1), width });

      const baseH = Math.max(18, width * 0.34);
      const baseY = bottom - baseH;
      const glassTop = top;
      const glassBottom = baseY + 2;
      const glassH = glassBottom - glassTop;

      // Warm light thrown on the cabinet behind the valve.
      const pool = ctx!.createRadialGradient(midX, glassTop + glassH * 0.58, 0, midX, glassTop + glassH * 0.58, width * 1.6);
      pool.addColorStop(0, rgba(AMBER, 0.2 * heat));
      pool.addColorStop(1, "rgba(0,0,0,0)");
      ctx!.fillStyle = pool;
      ctx!.fillRect(midX - width * 1.6, glassTop, width * 3.2, glassH + baseH);

      // Glass envelope: a cylinder with a domed top.
      const envelope = new Path2D();
      envelope.moveTo(x, glassBottom);
      envelope.lineTo(x, glassTop + width * 0.5);
      envelope.arc(midX, glassTop + width * 0.5, width / 2, Math.PI, 0);
      envelope.lineTo(x + width, glassBottom);
      envelope.closePath();
      ctx!.save();
      ctx!.clip(envelope);
      const inside = ctx!.createLinearGradient(x, 0, x + width, 0);
      inside.addColorStop(0, "rgba(20,22,28,0.95)");
      inside.addColorStop(0.5, "rgba(34,30,28,0.85)");
      inside.addColorStop(1, "rgba(12,13,17,0.95)");
      ctx!.fillStyle = inside;
      ctx!.fillRect(x, glassTop, width, glassH);
      // Getter flash: the silvered mirror in the dome.
      const getter = ctx!.createLinearGradient(0, glassTop, 0, glassTop + width * 0.55);
      getter.addColorStop(0, "rgba(190,196,206,0.75)");
      getter.addColorStop(0.6, "rgba(120,110,120,0.35)");
      getter.addColorStop(1, "rgba(0,0,0,0)");
      ctx!.fillStyle = getter;
      ctx!.fillRect(x, glassTop, width, width * 0.55);

      // The electrode stack between two mica spacers.
      const stackTop = glassTop + width * 0.62;
      const stackBottom = glassBottom - glassH * 0.08;
      const plateW = width * 0.56;
      const plateX = midX - plateW / 2;
      // Heater glow seen through the slot in the plate.
      const glow = ctx!.createRadialGradient(midX, (stackTop + stackBottom) / 2, 0, midX, (stackTop + stackBottom) / 2, plateW);
      glow.addColorStop(0, rgba("#ffd08a", 0.95 * heat));
      glow.addColorStop(0.35, rgba("#ff8a2a", 0.7 * heat));
      glow.addColorStop(1, "rgba(255,90,20,0)");
      ctx!.fillStyle = glow;
      ctx!.fillRect(x, stackTop, width, stackBottom - stackTop);
      // Anode plate: dark grey metal, two halves with a slot down the middle.
      const plate = ctx!.createLinearGradient(plateX, 0, plateX + plateW, 0);
      plate.addColorStop(0, "#2a2c31");
      plate.addColorStop(0.3, "#5c6068");
      plate.addColorStop(0.5, "#33363c");
      plate.addColorStop(0.7, "#4c5057");
      plate.addColorStop(1, "#202226");
      ctx!.fillStyle = plate;
      const slot = plateW * 0.14;
      const plateTop = stackTop + (stackBottom - stackTop) * 0.12;
      const plateBottom = stackBottom - (stackBottom - stackTop) * 0.12;
      ctx!.fillRect(plateX, plateTop, (plateW - slot) / 2, plateBottom - plateTop);
      ctx!.fillRect(midX + slot / 2, plateTop, (plateW - slot) / 2, plateBottom - plateTop);
      // Heater filament in the slot.
      ctx!.save();
      ctx!.strokeStyle = rgba("#fff1c8", 0.9 * heat);
      ctx!.shadowColor = "#ff9a3a";
      ctx!.shadowBlur = 10 * heat;
      ctx!.lineWidth = Math.max(1.2, width * 0.025);
      ctx!.beginPath();
      ctx!.moveTo(midX - slot * 0.2, plateTop + 4);
      ctx!.lineTo(midX - slot * 0.2, plateBottom - 4);
      ctx!.moveTo(midX + slot * 0.2, plateTop + 4);
      ctx!.lineTo(midX + slot * 0.2, plateBottom - 4);
      ctx!.stroke();
      ctx!.restore();
      // Mica spacers.
      ctx!.fillStyle = "rgba(210,200,170,0.35)";
      for (const my of [stackTop, stackBottom - 3]) {
        ctx!.beginPath();
        ctx!.roundRect(x + width * 0.12, my, width * 0.76, 3, 1.5);
        ctx!.fill();
      }
      // Support rods down to the base.
      ctx!.strokeStyle = "rgba(160,165,175,0.5)";
      ctx!.lineWidth = 1;
      ctx!.beginPath();
      for (const rx of [-0.34, 0.34]) {
        ctx!.moveTo(midX + width * rx, stackTop);
        ctx!.lineTo(midX + width * rx, glassBottom);
      }
      ctx!.stroke();
      // The blue glow of a valve working hard, in the player's colour, swelling on the beat.
      if (swell > 0.02) {
        const blue = ctx!.createRadialGradient(midX, (plateTop + plateBottom) / 2, 0, midX, (plateTop + plateBottom) / 2, width * 0.6);
        blue.addColorStop(0, rgba(phase === "judging" ? AMBER : color, 0.55 * swell));
        blue.addColorStop(1, "rgba(0,0,0,0)");
        ctx!.globalCompositeOperation = "lighter";
        ctx!.fillStyle = blue;
        ctx!.fillRect(x, glassTop, width, glassH);
        ctx!.globalCompositeOperation = "source-over";
      }
      // Highlights on the curved glass.
      const shine = ctx!.createLinearGradient(x, 0, x + width, 0);
      shine.addColorStop(0, "rgba(255,255,255,0)");
      shine.addColorStop(0.14, "rgba(255,255,255,0.32)");
      shine.addColorStop(0.24, "rgba(255,255,255,0)");
      shine.addColorStop(0.82, "rgba(255,255,255,0)");
      shine.addColorStop(0.9, "rgba(255,255,255,0.12)");
      shine.addColorStop(1, "rgba(0,0,0,0.3)");
      ctx!.fillStyle = shine;
      ctx!.fillRect(x, glassTop, width, glassH);
      ctx!.restore();
      // A landed record makes the valve flare: a warm halo around the whole glass.
      if (flare > 0.02) {
        const fy = glassTop + glassH * 0.55;
        const halo = ctx!.createRadialGradient(midX, fy, width * 0.2, midX, fy, width * 1.9);
        halo.addColorStop(0, rgba("#ffd9a0", 0.45 * flare));
        halo.addColorStop(1, "rgba(255, 170, 80, 0)");
        ctx!.save();
        ctx!.globalCompositeOperation = "lighter";
        ctx!.fillStyle = halo;
        ctx!.fillRect(midX - width * 2, glassTop - width, width * 4, glassH + width * 2);
        ctx!.restore();
      }
      // Glass edge, catching a little of the player's colour.
      ctx!.save();
      ctx!.strokeStyle = rgba(color, 0.25 + swell * 0.35);
      ctx!.shadowColor = color;
      ctx!.shadowBlur = 6 + swell * 18;
      ctx!.lineWidth = 1.5;
      ctx!.stroke(envelope);
      ctx!.restore();
      // Bakelite base with a brass band and pins below.
      const base = ctx!.createLinearGradient(x - width * 0.08, 0, x + width * 1.08, 0);
      base.addColorStop(0, "#120d0a");
      base.addColorStop(0.3, "#3b2a20");
      base.addColorStop(0.55, "#1f1611");
      base.addColorStop(1, "#0b0806");
      ctx!.fillStyle = base;
      ctx!.beginPath();
      ctx!.roundRect(x - width * 0.08, baseY, width * 1.16, baseH, [3, 3, 8, 8]);
      ctx!.fill();
      const band = ctx!.createLinearGradient(x, 0, x + width, 0);
      band.addColorStop(0, "#5c4520");
      band.addColorStop(0.35, "#e6c47a");
      band.addColorStop(1, "#3d2c12");
      ctx!.fillStyle = band;
      ctx!.fillRect(x - width * 0.08, baseY, width * 1.16, Math.max(2, baseH * 0.14));
    });
  }

  function drawCone(x: number, y: number, r: number, push: number, color: string, glow: boolean) {
    // Surround ring, lit from inside on the beat.
    if (glow) {
      ctx!.save();
      ctx!.strokeStyle = color;
      ctx!.globalAlpha = 0.25 + push * 0.65;
      ctx!.shadowColor = color;
      ctx!.shadowBlur = 8 + push * 22;
      ctx!.lineWidth = Math.max(1.5, r * 0.05);
      ctx!.beginPath();
      ctx!.arc(x, y, r * 1.08, 0, Math.PI * 2);
      ctx!.stroke();
      ctx!.restore();
    }
    const scale = 1 + push * 0.06;
    const cone = ctx!.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.1, x, y, r * scale);
    cone.addColorStop(0, "#2c3039");
    cone.addColorStop(0.55, "#15171c");
    cone.addColorStop(1, "#08090b");
    ctx!.fillStyle = cone;
    ctx!.beginPath();
    ctx!.arc(x, y, r * scale, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.strokeStyle = "rgba(255,255,255,0.06)";
    ctx!.lineWidth = 1;
    for (const k of [0.62, 0.86]) {
      ctx!.beginPath();
      ctx!.arc(x, y, r * k * scale, 0, Math.PI * 2);
      ctx!.stroke();
    }
    // Dust cap.
    ctx!.fillStyle = "#1d2027";
    ctx!.beginPath();
    ctx!.arc(x, y, r * 0.3 * (1 + push * 0.12), 0, Math.PI * 2);
    ctx!.fill();
    ctx!.fillStyle = "rgba(255,255,255,0.07)";
    ctx!.beginPath();
    ctx!.arc(x - r * 0.08, y - r * 0.1, r * 0.12, 0, Math.PI * 2);
    ctx!.fill();
  }

  function waveLight(i: number) {
    if (!wave || wave.t < 0) return 0;
    const x = layout.shelfX + wave.t * layout.shelfW * 1.2 - layout.shelfW * 0.1;
    const d = (slotX(i) - x) / (layout.pitch * 2.5);
    return Math.exp(-d * d) * wave.strength;
  }

  function burst(count: number, colors: string[], from = 1.1) {
    if (reduced) return;
    for (let i = 0; i < count; i += 1) {
      sparks.push({ a: Math.random() * Math.PI * 2, d: from, v: 0.5 + Math.random() * 1.6, life: 0.7 + Math.random() * 0.6, color: colors[i % colors.length] });
    }
  }

  /** A small cloud of rising sparks at a point, for touches away from the platter. */
  function puff(x: number, y: number, count: number, colors: string[]) {
    if (reduced) return;
    for (let i = 0; i < count; i += 1) {
      dust.push({ x: x + (Math.random() - 0.5) * 24, y: y + (Math.random() - 0.5) * 10, v: 30 + Math.random() * 70, life: 1 + Math.random() * 1.2, color: colors[i % colors.length] });
    }
  }

  function drawDust() {
    ctx!.save();
    ctx!.globalCompositeOperation = "lighter";
    for (const d of dust) {
      ctx!.fillStyle = rgba(d.color, Math.min(1, d.life) * 0.5);
      ctx!.beginPath();
      ctx!.arc(d.x, d.y, 1.6, 0, Math.PI * 2);
      ctx!.fill();
    }
    ctx!.restore();
  }

  function drawFloaters() {
    const { cx, cy, R } = layout;
    for (const f of floaters) {
      if (f.t < 0) continue;
      const k = ease.out(clamp01(f.t));
      const alpha = f.t < 0.15 ? f.t / 0.15 : 1 - clamp01((f.t - 0.6) / 0.4);
      ctx!.save();
      ctx!.globalAlpha = alpha;
      ctx!.textAlign = "center";
      ctx!.textBaseline = "middle";
      const size = R * f.size * (0.85 + 0.15 * ease.back(clamp01(f.t * 3)));
      ctx!.font = `600 ${size}px "LK Sans", system-ui, sans-serif`;
      ctx!.shadowColor = f.color;
      ctx!.shadowBlur = 24;
      ctx!.fillStyle = f.color;
      // Beside the platter, clear of the label, rising towards the top.
      const x = leftSpeakerX ?? Math.max(size, cx - R * 1.75);
      const y = cy + R * 0.15 - k * R * 0.6;
      ctx!.fillText(f.text, x, y);
      ctx!.shadowBlur = 0;
      ctx!.fillStyle = "rgba(255,255,255,0.85)";
      ctx!.fillText(f.text, x, y);
      ctx!.restore();
    }
  }

  function drawRecord(x: number, y: number, r: number, face: number, angle: number, slot: number, song: SongRef | null, glowColor?: string, glow = 0) {
    const label = LABELS[slot % LABELS.length];
    ctx!.save();
    ctx!.translate(x, y);
    ctx!.scale(Math.max(0.03, face), 1);
    if (glowColor && glow > 0) {
      ctx!.shadowColor = glowColor;
      ctx!.shadowBlur = 30 * glow;
    }
    // A soft drop shadow so the disc sits on the platter.
    ctx!.save();
    ctx!.shadowColor = "rgba(0,0,0,0.7)";
    ctx!.shadowBlur = r * 0.08;
    ctx!.shadowOffsetY = r * 0.025;
    const disc = ctx!.createRadialGradient(0, 0, r * 0.3, 0, 0, r);
    disc.addColorStop(0, "#141519");
    disc.addColorStop(0.9, "#0b0c0e");
    disc.addColorStop(0.985, "#060607");
    disc.addColorStop(1, "#2b2e34");
    ctx!.fillStyle = disc;
    ctx!.beginPath();
    ctx!.arc(0, 0, r, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.restore();
    ctx!.shadowBlur = 0;
    // Grooves: dense and fine, with the quiet bands between tracks showing as glossier rings.
    const gaps = [0.52, 0.63, 0.74, 0.85];
    for (let k = 0.4; k < 0.955; k += 0.012) {
      const gap = gaps.some((g) => Math.abs(k - g) < 0.006);
      ctx!.strokeStyle = gap ? "rgba(255,255,255,0.09)" : `rgba(255,255,255,${0.018 + ((k * 97) % 1) * 0.02})`;
      ctx!.lineWidth = gap ? 1.4 : 0.7;
      ctx!.beginPath();
      ctx!.arc(0, 0, r * k, 0, Math.PI * 2);
      ctx!.stroke();
    }
    // The run-out: a plain band just outside the label.
    ctx!.strokeStyle = "rgba(255,255,255,0.05)";
    ctx!.lineWidth = r * 0.02;
    ctx!.beginPath();
    ctx!.arc(0, 0, r * 0.385, 0, Math.PI * 2);
    ctx!.stroke();
    // Two lamp reflections that stay still while the record turns, with a faint coloured fringe.
    if (typeof ctx!.createConicGradient === "function") {
      const sheen = ctx!.createConicGradient(-0.75, 0, 0);
      sheen.addColorStop(0, "rgba(255,255,255,0)");
      sheen.addColorStop(0.045, "rgba(170,200,255,0.06)");
      sheen.addColorStop(0.08, "rgba(255,255,255,0.2)");
      sheen.addColorStop(0.11, "rgba(255,210,170,0.06)");
      sheen.addColorStop(0.16, "rgba(255,255,255,0)");
      sheen.addColorStop(0.5, "rgba(255,255,255,0)");
      sheen.addColorStop(0.55, "rgba(170,200,255,0.04)");
      sheen.addColorStop(0.58, "rgba(255,255,255,0.13)");
      sheen.addColorStop(0.61, "rgba(255,210,170,0.04)");
      sheen.addColorStop(0.66, "rgba(255,255,255,0)");
      sheen.addColorStop(1, "rgba(255,255,255,0)");
      ctx!.fillStyle = sheen;
      ctx!.beginPath();
      ctx!.arc(0, 0, r * 0.975, 0, Math.PI * 2);
      ctx!.arc(0, 0, r * 0.4, 0, Math.PI * 2, true);
      ctx!.fill();
    }
    // Bevelled edge: lit on top, dark below.
    const rim = ctx!.createLinearGradient(0, -r, 0, r);
    rim.addColorStop(0, "rgba(255,255,255,0.28)");
    rim.addColorStop(0.5, "rgba(255,255,255,0.05)");
    rim.addColorStop(1, "rgba(0,0,0,0.5)");
    ctx!.strokeStyle = rim;
    ctx!.lineWidth = Math.max(1, r * 0.012);
    ctx!.beginPath();
    ctx!.arc(0, 0, r * 0.994, 0, Math.PI * 2);
    ctx!.stroke();
    // Label, which turns with the record.
    ctx!.rotate(angle);
    const cover = song ? covers.get(`${song.title}|${song.artist}`.toLowerCase()) : undefined;
    if (cover && cover.complete && cover.naturalWidth > 0 && face > 0.3) {
      // The album cover, printed on the label.
      ctx!.save();
      ctx!.beginPath();
      ctx!.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      ctx!.clip();
      ctx!.drawImage(cover, -r * 0.36, -r * 0.36, r * 0.72, r * 0.72);
      ctx!.restore();
      ctx!.strokeStyle = "rgba(0,0,0,0.55)";
      ctx!.lineWidth = Math.max(1, r * 0.012);
      ctx!.beginPath();
      ctx!.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      ctx!.stroke();
      drawSpindle(r);
      ctx!.restore();
      return;
    }
    ctx!.fillStyle = label.paper;
    ctx!.beginPath();
    ctx!.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.save();
    ctx!.rotate(-angle);
    const dome = ctx!.createLinearGradient(-r * 0.3, -r * 0.36, r * 0.3, r * 0.36);
    dome.addColorStop(0, "rgba(255,255,255,0.22)");
    dome.addColorStop(0.5, "rgba(255,255,255,0)");
    dome.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx!.fillStyle = dome;
    ctx!.fill();
    ctx!.restore();
    ctx!.strokeStyle = rgba(label.ink, 0.35);
    ctx!.lineWidth = Math.max(1, r * 0.008);
    ctx!.beginPath();
    ctx!.arc(0, 0, r * 0.32, 0, Math.PI * 2);
    ctx!.stroke();
    if (r > 50 && face > 0.6) {
      const title = song?.title ?? "Låtkedjan";
      const artist = song?.artist ?? "45 varv";
      ctx!.fillStyle = label.ink;
      ctx!.textAlign = "center";
      ctx!.textBaseline = "middle";
      let size = r * 0.085;
      ctx!.font = `700 ${size}px "LK Sans", sans-serif`;
      while (ctx!.measureText(title).width > r * 0.56 && size > r * 0.05) {
        size -= 1;
        ctx!.font = `700 ${size}px "LK Sans", sans-serif`;
      }
      ctx!.fillText(title, 0, -r * 0.12, r * 0.6);
      ctx!.font = `500 ${r * 0.06}px "LK Sans", sans-serif`;
      ctx!.fillText(artist, 0, r * 0.13, r * 0.54);
    }
    // Paper grain and a printed rim on the label.
    ctx!.strokeStyle = rgba(label.ink, 0.18);
    ctx!.lineWidth = Math.max(1, r * 0.02);
    ctx!.beginPath();
    ctx!.arc(0, 0, r * 0.35, 0, Math.PI * 2);
    ctx!.stroke();
    drawSpindle(r);
    ctx!.restore();
  }

  /** A chrome spindle through the centre hole, lit from the top left. */
  function drawSpindle(r: number) {
    const s = Math.max(2.5, r * 0.03);
    ctx!.fillStyle = "rgba(0,0,0,0.6)";
    ctx!.beginPath();
    ctx!.arc(0, 0, s * 1.35, 0, Math.PI * 2);
    ctx!.fill();
    const chrome = ctx!.createRadialGradient(-s * 0.4, -s * 0.4, 0, 0, 0, s);
    chrome.addColorStop(0, "#ffffff");
    chrome.addColorStop(0.45, "#b9c0ca");
    chrome.addColorStop(1, "#4a5059");
    ctx!.fillStyle = chrome;
    ctx!.beginPath();
    ctx!.arc(0, 0, s, 0, Math.PI * 2);
    ctx!.fill();
  }

  function drawPlatter() {
    const { cx, cy, R } = layout;
    const color = ringColor();
    const pulseRate = phase === "listening" ? 6 : 1.6 + urgency * 6;
    const pulse = 0.5 + 0.5 * Math.sin(clock * pulseRate);
    // Platter well.
    ctx!.fillStyle = "#0e1014";
    ctx!.beginPath();
    ctx!.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
    ctx!.fill();
    // Neon ring.
    const width = Math.max(3, R * 0.028);
    glowStroke(color, 20 + heat * 16 + 18 * ringBoost + 8 * pulse, width, () => ctx!.arc(cx, cy, R * 1.1, 0, Math.PI * 2), 0.75 + 0.25 * pulse);
    // While someone speaks, the ring grows a crown of level bars.
    if (phase === "listening") {
      ctx!.save();
      ctx!.strokeStyle = color;
      ctx!.shadowColor = color;
      ctx!.shadowBlur = 12;
      ctx!.lineCap = "round";
      ctx!.lineWidth = Math.max(2, R * 0.018);
      const bars = 64;
      for (let i = 0; i < bars; i += 1) {
        const a = (i / bars) * Math.PI * 2;
        const level = 0.25 + 0.75 * Math.abs(Math.sin(clock * 7 + i * 1.7) * Math.sin(clock * 3.1 + i * 0.6));
        const r0 = R * 1.17;
        const r1 = r0 + R * 0.1 * level;
        ctx!.beginPath();
        ctx!.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx!.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx!.stroke();
      }
      ctx!.restore();
    }
    // Ticks around the ring, lit one by one while the judge thinks.
    if (phase === "judging") {
      ctx!.save();
      const ticks = 48;
      for (let i = 0; i < ticks; i += 1) {
        const a = (i / ticks) * Math.PI * 2 - Math.PI / 2;
        const lit = (clock * 24 - i) % ticks;
        const on = lit >= 0 && lit < 10 ? 1 - lit / 10 : 0.08;
        ctx!.strokeStyle = rgba(AMBER, on);
        ctx!.lineWidth = Math.max(2, R * 0.016);
        ctx!.beginPath();
        ctx!.moveTo(cx + Math.cos(a) * R * 1.18, cy + Math.sin(a) * R * 1.18);
        ctx!.lineTo(cx + Math.cos(a) * R * 1.26, cy + Math.sin(a) * R * 1.26);
        ctx!.stroke();
      }
      ctx!.restore();
    }
    for (const ring of rings) {
      if (ring.t < 0) continue;
      const k = ease.out(ring.t);
      glowStroke(ring.color, 24, Math.max(2, R * 0.02) * (1 - k), () => ctx!.arc(cx, cy, R * (1.1 + k * 0.9), 0, Math.PI * 2), 1 - ring.t);
    }
    if (current) drawRecord(cx, cy, R, 1, platterAngle, current.slot, current.song, current.star ? GOLD : undefined, current.star ? 0.6 : 0);
    else {
      // An empty mat: fine rings and a lit spindle waiting for a record.
      ctx!.save();
      ctx!.strokeStyle = "rgba(255,255,255,0.05)";
      ctx!.lineWidth = 1;
      for (let k = 0.2; k < 1; k += 0.08) {
        ctx!.beginPath();
        ctx!.arc(cx, cy, R * k, 0, Math.PI * 2);
        ctx!.stroke();
      }
      ctx!.restore();
      ctx!.save();
      ctx!.translate(cx, cy);
      drawSpindle(R);
      ctx!.restore();
    }
  }

  /** The arm angle that puts the stylus on the groove at radius r from the spindle. */
  function armAngleFor(r: number) {
    const { pivotX, pivotY, armLen, cx, cy } = layout;
    const dx = pivotX - cx;
    const dy = pivotY - cy;
    const distance = Math.hypot(dx, dy);
    const cos = Math.max(-1, Math.min(1, (r * r - distance * distance - armLen * armLen) / (2 * armLen * distance)));
    return Math.atan2(dy, dx) + Math.acos(cos);
  }

  function drawArm() {
    const { pivotX, pivotY, armLen, R } = layout;
    // At rest the arm points down the right side. Playing, the stylus starts at the outer
    // groove and moves in towards the label as the song (the turn clock) runs.
    const target = armAngleFor(R * lerp(0.9, 0.44, progressShown));
    const rest = Math.PI / 2 - 0.08;
    const a = lerp(rest, target, ease.inOut(Math.min(1, Math.max(0, arm))));
    const tipX = pivotX + Math.cos(a) * armLen;
    const tipY = pivotY + Math.sin(a) * armLen;
    const color = ringColor();
    const tube = Math.max(3, R * 0.026);
    ctx!.save();
    ctx!.lineCap = "round";
    // Shadow of the arm on the plinth.
    ctx!.strokeStyle = "rgba(0,0,0,0.5)";
    ctx!.lineWidth = tube * 1.4;
    ctx!.beginPath();
    ctx!.moveTo(pivotX + tube, pivotY + tube * 1.6);
    ctx!.lineTo(tipX + tube, tipY + tube * 1.6);
    ctx!.stroke();
    // The arm tube: brushed metal, a bright line along the top.
    ctx!.strokeStyle = "#7c838e";
    ctx!.lineWidth = tube;
    ctx!.beginPath();
    ctx!.moveTo(pivotX, pivotY);
    ctx!.lineTo(tipX, tipY);
    ctx!.stroke();
    ctx!.strokeStyle = "rgba(255,255,255,0.7)";
    ctx!.lineWidth = Math.max(1, tube * 0.3);
    ctx!.beginPath();
    ctx!.moveTo(pivotX - tube * 0.2, pivotY);
    ctx!.lineTo(tipX - tube * 0.2, tipY);
    ctx!.stroke();
    // Headshell with cartridge and finger lift.
    ctx!.translate(tipX, tipY);
    ctx!.rotate(a + 0.35);
    const shell = ctx!.createLinearGradient(0, -R * 0.05, 0, R * 0.05);
    shell.addColorStop(0, "#e6e9ee");
    shell.addColorStop(1, "#7b828c");
    ctx!.fillStyle = shell;
    ctx!.beginPath();
    ctx!.roundRect(-R * 0.03, -R * 0.045, R * 0.14, R * 0.09, R * 0.015);
    ctx!.fill();
    ctx!.fillStyle = "#15171b";
    ctx!.fillRect(R * 0.02, -R * 0.03, R * 0.07, R * 0.06);
    ctx!.fillStyle = color;
    ctx!.fillRect(R * 0.02, -R * 0.03, R * 0.012, R * 0.06);
    ctx!.strokeStyle = "#c9ced6";
    ctx!.lineWidth = Math.max(1, R * 0.008);
    ctx!.beginPath();
    ctx!.moveTo(R * 0.03, R * 0.045);
    ctx!.lineTo(R * 0.06, R * 0.085);
    ctx!.stroke();
    ctx!.restore();
    // Pivot: a chrome bearing with a counterweight behind it and a status lamp in the player's colour.
    const back = a + Math.PI;
    const wx = pivotX + Math.cos(back) * R * 0.14;
    const wy = pivotY + Math.sin(back) * R * 0.14;
    const weight = ctx!.createRadialGradient(wx - R * 0.02, wy - R * 0.02, 0, wx, wy, R * 0.075);
    weight.addColorStop(0, "#d7dbe1");
    weight.addColorStop(1, "#3a3f47");
    ctx!.fillStyle = weight;
    ctx!.beginPath();
    ctx!.arc(wx, wy, R * 0.07, 0, Math.PI * 2);
    ctx!.fill();
    const bearing = ctx!.createRadialGradient(pivotX - R * 0.03, pivotY - R * 0.03, 0, pivotX, pivotY, R * 0.1);
    bearing.addColorStop(0, "#4a5059");
    bearing.addColorStop(1, "#14161a");
    ctx!.fillStyle = bearing;
    ctx!.beginPath();
    ctx!.arc(pivotX, pivotY, R * 0.1, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.strokeStyle = "rgba(255,255,255,0.12)";
    ctx!.lineWidth = 1;
    ctx!.stroke();
    ctx!.save();
    ctx!.fillStyle = arm > 0.5 ? color : "#2a2f37";
    ctx!.shadowColor = color;
    ctx!.shadowBlur = arm > 0.5 ? 14 : 0;
    ctx!.beginPath();
    ctx!.arc(pivotX, pivotY, R * 0.03, 0, Math.PI * 2);
    ctx!.fill();
    ctx!.restore();
  }

  function drawShelf() {
    const { shelfX, shelfW, shelfTop, shelfH, pitch } = layout;
    if (shelfH < 8) return;
    const sw = spineW();
    // The rack: a dark recess the records stand in.
    const recess = ctx!.createLinearGradient(0, shelfTop - 10, 0, shelfTop + shelfH);
    recess.addColorStop(0, "rgba(0,0,0,0)");
    recess.addColorStop(0.35, "rgba(0,0,0,0.38)");
    recess.addColorStop(1, "rgba(0,0,0,0.6)");
    ctx!.fillStyle = recess;
    ctx!.beginPath();
    ctx!.roundRect(shelfX - 14, shelfTop - 10, shelfW + 28, shelfH + 14, 8);
    ctx!.fill();
    for (let i = 0; i < SLOTS; i += 1) {
      if (current?.slot === i || flight?.slot === i) continue;
      const lift = slotLift[i];
      const x = slotX(i) - sw / 2;
      const y = shelfTop - lift * shelfH;
      const near = Math.max(0, 1 - Math.abs(carriage - i) / 1.6) * carriageGlow;
      const played = playedSlots.has(i) ? 0.5 : 0;
      const light = Math.min(1, Math.max(near, slotLight[i], played, waveLight(i)));
      // A record in its sleeve, seen edge-on: lacquer black with a sheen down the left side.
      const sleeve = ctx!.createLinearGradient(x, 0, x + sw, 0);
      sleeve.addColorStop(0, mix("#2b2430", "#54474f", light));
      sleeve.addColorStop(0.4, mix("#17131a", "#2d2529", light));
      sleeve.addColorStop(1, "#0a080b");
      ctx!.fillStyle = sleeve;
      ctx!.beginPath();
      ctx!.roundRect(x, y, sw, shelfH, Math.min(3, sw * 0.2));
      ctx!.fill();
      // The title tab at the top: a whisper of cream, warm and lit once the record has played.
      const tabY = y + shelfH * 0.14;
      const tabH = Math.max(3, shelfH * 0.1);
      ctx!.save();
      if (light > 0.3) {
        ctx!.shadowColor = "rgba(255, 190, 110, 0.9)";
        ctx!.shadowBlur = 14 * light;
      }
      ctx!.fillStyle = light > 0.05 ? rgba("#ffd9a0", 0.12 + 0.8 * light) : "rgba(255, 240, 220, 0.07)";
      ctx!.fillRect(x + 1, tabY, sw - 2, tabH);
      ctx!.restore();
      const wl = waveLight(i);
      if (wave && wl > 0.04) {
        ctx!.save();
        ctx!.globalCompositeOperation = "lighter";
        ctx!.fillStyle = rgba(wave.color, 0.32 * wl);
        ctx!.fillRect(x, y, sw, shelfH);
        ctx!.restore();
      }
    }
    // A chrome rail across the front hides the foot of the records.
    const railY = shelfTop + shelfH - 5;
    const railH = Math.max(7, Math.min(11, shelfH * 0.13));
    const rail = ctx!.createLinearGradient(0, railY, 0, railY + railH);
    rail.addColorStop(0, "#f1f3f6");
    rail.addColorStop(0.35, "#8e959f");
    rail.addColorStop(0.62, "#2c3036");
    rail.addColorStop(1, "#5d636c");
    ctx!.fillStyle = rail;
    ctx!.beginPath();
    ctx!.roundRect(shelfX - 14, railY, shelfW + 28, railH, railH / 2);
    ctx!.fill();
    // The player's colour, caught as a thin reflection in the rail.
    ctx!.save();
    ctx!.globalAlpha = 0.3 + heat * 0.35;
    ctx!.fillStyle = ringColor();
    ctx!.fillRect(shelfX - 6, railY + 1.5, shelfW + 12, 1);
    ctx!.restore();
    // The selector: a warm beam up through the rack and a small amber bracket under the rail.
    const cxp = slotX(carriage);
    const beam = ctx!.createLinearGradient(0, shelfTop - shelfH * 0.5, 0, railY);
    beam.addColorStop(0, "rgba(255, 181, 71, 0)");
    beam.addColorStop(1, rgba(AMBER, 0.24 * carriageGlow));
    ctx!.save();
    ctx!.globalCompositeOperation = "lighter";
    ctx!.fillStyle = beam;
    ctx!.fillRect(cxp - pitch * 0.8, shelfTop - shelfH * 0.5, pitch * 1.6, railY - shelfTop + shelfH * 0.5);
    ctx!.restore();
    const by = railY + railH + 3;
    glowStroke(AMBER, 12, 2.5, () => {
      ctx!.moveTo(cxp - pitch * 0.7, by);
      ctx!.lineTo(cxp - pitch * 0.7, by + 5);
      ctx!.lineTo(cxp + pitch * 0.7, by + 5);
      ctx!.lineTo(cxp + pitch * 0.7, by);
    }, 0.35 + 0.65 * carriageGlow);
  }

  function drawFlight() {
    if (!flight) return;
    const { shelfH } = layout;
    if (flight.face < 0.15) {
      // Still a spine: draw it as one, glowing.
      const sw = spineW();
      const label = LABELS[flight.slot % LABELS.length];
      ctx!.save();
      ctx!.shadowColor = flight.color;
      ctx!.shadowBlur = 24 * flight.glow;
      ctx!.fillStyle = "#2a2f38";
      ctx!.fillRect(flight.x - sw / 2, flight.y - shelfH / 2, sw, shelfH);
      ctx!.shadowBlur = 0;
      ctx!.fillStyle = label.paper;
      ctx!.fillRect(flight.x - sw / 2, flight.y - shelfH * 0.14, sw, shelfH * 0.28);
      ctx!.restore();
      return;
    }
    const song = current && current.slot === flight.slot ? current.song : pendingSong;
    drawRecord(flight.x, flight.y, flight.r, flight.face, 0, flight.slot, song, flight.color, flight.glow);
  }

  function drawSparks() {
    const { cx, cy, R } = layout;
    ctx!.save();
    ctx!.globalCompositeOperation = "lighter";
    for (const s of sparks) {
      const x = cx + Math.cos(s.a) * s.d * R;
      const y = cy + Math.sin(s.a) * s.d * R;
      ctx!.fillStyle = rgba(s.color, s.life);
      ctx!.beginPath();
      ctx!.arc(x, y, Math.max(1.2, R * 0.012), 0, Math.PI * 2);
      ctx!.fill();
    }
    ctx!.restore();
  }

  let pendingSong: SongRef | null = null;

  function frame(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;

    for (const t of [...tweens]) {
      const k = clamp01((clock - t.start) / t.duration);
      t.update(k);
      if (k >= 1) {
        tweens = tweens.filter((x) => x !== t);
        t.resolve();
      }
    }

    const spinning = !["start", "summary", "paused", "chain_broken", "theme", "theme_reveal"].includes(phase) && current;
    platterSpeed = lerp(platterSpeed, spinning ? (reduced ? 1.2 : 4.7) : 0, Math.min(1, dt * 2));
    platterAngle += (platterSpeed + platterKick) * dt;
    platterKick = Math.max(0, platterKick - dt * 5);
    valveFlare[0] = Math.max(0, valveFlare[0] - dt * 1.1);
    valveFlare[1] = Math.max(0, valveFlare[1] - dt * 1.1);
    valveDip = Math.max(0, valveDip - dt * 1.4);
    ringBoost = Math.max(0, ringBoost - dt * 1.2);
    flash.alpha = Math.max(0, flash.alpha - dt * 2.2);
    shake = Math.max(0, shake - dt * 3);
    rings = rings.map((r) => ({ ...r, t: r.t + dt * 1.4 })).filter((r) => r.t < 1);
    sparks = sparks
      .map((s) => ({ ...s, d: s.d + s.v * dt, v: s.v * 0.96, life: s.life - dt * 0.9 }))
      .filter((s) => s.life > 0);
    for (let i = 0; i < SLOTS; i += 1) slotLight[i] = Math.max(0, slotLight[i] - dt * 1.5);
    const target = hexToRgb(accent);
    shown = shown.map((v, i) => lerp(v, target[i], Math.min(1, dt * 3)));
    progressShown = lerp(progressShown, progressTarget, Math.min(1, dt * 1.5));
    heat = lerp(heat, Math.min(1, chainCount / 10), Math.min(1, dt * 1.5));
    if (wave) {
      wave.t += dt * 0.9;
      if (wave.t > 1.2) wave = null;
    } else if (phase === "turn" && clock - lastWave > 7 && !reduced) {
      wave = { t: 0, color: ringColor(), strength: 0.45 };
      lastWave = clock;
    }
    floaters = floaters.map((f) => ({ ...f, t: f.t + dt / 1.4 })).filter((f) => f.t < 1);
    if (!reduced) {
      const rate = 0.6 + heat * 14;
      if (Math.random() < rate * dt) {
        const colors = [ringColor(), CYAN, AMBER];
        dust.push({ x: layout.shelfX + Math.random() * layout.shelfW, y: layout.shelfTop + layout.shelfH + 8, v: 18 + Math.random() * 40, life: 1.6 + Math.random() * 1.4, color: colors[Math.floor(Math.random() * 3)] });
      }
    }
    dust = dust.map((d) => ({ ...d, y: d.y - d.v * dt, x: d.x + Math.sin(clock * 2 + d.v) * 6 * dt, life: d.life - dt * 0.6 })).filter((d) => d.life > 0 && d.y > 0);

    if (!carriageBusy) {
      if (phase === "judging") {
        carriage = SLOTS / 2 + Math.sin(clock * (reduced ? 0.8 : 2.4)) * (SLOTS / 2 - 1.5);
        carriageGlow = lerp(carriageGlow, 1, dt * 4);
        slotLight[Math.round(carriage)] = Math.max(slotLight[Math.round(carriage)], 0.9);
      } else {
        carriageGlow = lerp(carriageGlow, phase === "listening" ? 0.7 : 0.35, dt * 3);
      }
    }

    ctx!.save();
    ctx!.setTransform(canvas.width / layout.w, 0, 0, canvas.height / layout.h, 0, 0);
    if (shake > 0) ctx!.translate(Math.sin(clock * 70) * shake * 6, 0);
    drawBackground();
    drawSpeakers();
    drawDust();
    drawShelf();
    drawPlatter();
    drawSparks();
    drawArm();
    drawFlight();
    drawFloaters();
    if (urgency > 0.3) {
      const beat = Math.pow(Math.max(0, Math.sin(clock * (4 + urgency * 4))), 6);
      // A red pulse around the platter, fading to nothing before the canvas edge.
      const outer = safeRadius();
      if (outer > layout.R * 1.2) {
        const v = ctx!.createRadialGradient(layout.cx, layout.cy, layout.R * 1.1, layout.cx, layout.cy, outer);
        v.addColorStop(0, rgba(RED, 0.22 * urgency * beat));
        v.addColorStop(1, "rgba(255,59,85,0)");
        ctx!.fillStyle = v;
        ctx!.fillRect(0, 0, layout.w, layout.h);
      }
    }
    if (flash.alpha > 0) {
      const f = ctx!.createRadialGradient(layout.cx, layout.cy, 0, layout.cx, layout.cy, safeRadius());
      f.addColorStop(0, rgba(flash.color, flash.alpha * 0.3));
      f.addColorStop(1, rgba(flash.color, 0));
      ctx!.fillStyle = f;
      ctx!.fillRect(0, 0, layout.w, layout.h);
    }
    if (framing === "backdrop") {
      ctx!.fillStyle = "rgba(5,6,8,0.55)";
      ctx!.fillRect(0, 0, layout.w, layout.h);
    }
    ctx!.restore();

    raf = requestAnimationFrame(frame);
  }

  /* ---------- sequences ---------- */

  async function moveCarriage(to: number, seconds: number) {
    carriageBusy = true;
    const from = carriage;
    carriageGlow = 1;
    await tween(seconds, (t) => {
      carriage = lerp(from, to, ease.mech(t));
    });
  }

  async function returnCurrent() {
    if (!current) return;
    const back = current;
    await tween(0.22, (t) => (arm = 1 - t));
    const { cx, cy, R, shelfTop, shelfH } = layout;
    current = null;
    pendingSong = back.song;
    flight = { slot: back.slot, x: cx, y: cy, r: R, face: 1, color: CYAN, glow: 0.3 };
    const ex = slotX(back.slot);
    const ey = shelfTop - shelfH * 0.6;
    await Promise.all([
      moveCarriage(back.slot, 0.55),
      tween(0.55, (t) => {
        const k = ease.inOut(t);
        flight!.x = lerp(cx, ex, k);
        flight!.y = lerp(cy, ey, k) - Math.sin(Math.PI * k) * R * 0.25;
        flight!.r = lerp(R, shelfH / 2, k);
        flight!.face = lerp(1, 0.05, ease.inOut(clamp01(t * 1.2)));
      }),
    ]);
    await tween(0.16, (t) => (flight!.y = lerp(ey, shelfTop + shelfH / 2, ease.out(t))));
    slotLight[back.slot] = 1;
    flight = null;
  }

  async function fetchRecord(slot: number, song: SongRef, star: boolean) {
    const { cx, cy, R, shelfTop, shelfH } = layout;
    pendingSong = song;
    await moveCarriage(slot, 0.5);
    slotLight[slot] = 1;
    const color = star ? GOLD : accent;
    flight = { slot, x: slotX(slot), y: shelfTop + shelfH / 2, r: shelfH / 2, face: 0.05, color, glow: 1 };
    const sy = flight.y;
    const top = shelfTop - shelfH * 0.7;
    await tween(0.22, (t) => (flight!.y = lerp(sy, top, ease.out(t))));
    const sx = flight.x;
    carriageBusy = false;
    await tween(0.7, (t) => {
      const k = ease.inOut(t);
      flight!.x = lerp(sx, cx, k);
      flight!.y = lerp(top, cy, k) - Math.sin(Math.PI * k) * R * 0.35;
      flight!.r = lerp(shelfH / 2, R, ease.out(t));
      flight!.face = lerp(0.05, 1, ease.inOut(clamp01(t * 1.25)));
    });
    current = { slot, song, star };
    flight = null;
    ringBoost = 1;
    valveFlare[0] = 1;
    valveFlare[1] = 1;
    momentListener?.("land");
    rings.push({ t: 0, color }, { t: -0.25, color: star ? GOLD : CYAN });
    playedSlots.add(slot);
    burst(star ? 70 : 36, star ? [GOLD, "#fff3c4"] : [color, CYAN]);
    floaters.push({ text: star ? "★ +1" : "+1", t: 0, color: star ? GOLD : color, size: 0.4 });
    if (chainCount > 0 && chainCount % 5 === 0) {
      // A milestone: the whole box goes off.
      ringBoost = 1.6;
      rings.push({ t: -0.5, color: GOLD }, { t: -0.75, color: CYAN }, { t: -1, color });
      burst(140, [GOLD, CYAN, color, AMBER], 0.3);
      wave = { t: 0, color: GOLD, strength: 1 };
      floaters.push({ text: `${chainCount} i rad!`, t: -0.35, color: GOLD, size: 0.42 });
    }
    await tween(0.3, (t) => (arm = ease.back(t)));
  }

  /* ---------- public API ---------- */

  function resize(w: number, h: number) {
    width = Math.max(1, w);
    height = Math.max(1, h);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    layout = computeLayout();
  }

  raf = requestAnimationFrame(frame);

  return {
    resize,
    setFraming(mode) {
      framing = mode;
    },
    setPhase(next) {
      phase = next;
    },
    setSongs(songs) {
      flight = null;
      chainCount = songs.length;
      playedSlots = new Set(songs.map((_, i) => slotFor(i)));
      const index = songs.length - 1;
      current = index >= 0 ? { slot: slotFor(index), song: songs[index], star: false } : null;
      arm = current ? 1 : 0;
    },
    approve(song, index, star) {
      chainCount = index + 1;
      enqueue(async () => {
        await returnCurrent();
        await fetchRecord(slotFor(index), song, star);
        carriageBusy = false;
      });
    },
    reject() {
      enqueue(async () => {
        const taken = new Set([current?.slot]);
        let slot = Math.floor(Math.random() * SLOTS);
        while (taken.has(slot)) slot = (slot + 1) % SLOTS;
        await moveCarriage(slot, 0.4);
        await tween(0.2, (t) => (slotLift[slot] = 0.55 * ease.out(t)));
        flash = { color: RED, alpha: 1 };
        valveDip = 1;
        momentListener?.("reject");
        floaters.push({ text: "✕", t: 0, color: RED, size: 0.4 });
        shake = reduced ? 0 : 1;
        slotLight[slot] = 1;
        await wait(0.35);
        await tween(0.22, (t) => (slotLift[slot] = 0.55 * (1 - t * t)));
        carriageBusy = false;
      });
    },
    setAccent(color) {
      if (!/^#[0-9a-f]{6}$/i.test(color) || color === accent) return;
      accent = color;
      // The turn passes: a wave of the next player's colour runs through the library.
      wave = { t: 0, color, strength: 1 };
      lastWave = clock;
    },
    setUrgency(level) {
      urgency = clamp01(level);
    },
    onMoment(listener) {
      momentListener = listener;
    },
    poke(x, y) {
      if (framing !== "window") return;
      const { cx, cy, R, shelfTop, shelfH, shelfX, shelfW, pitch } = layout;
      const d = Math.hypot(x - cx, y - cy);
      if (d < R * 1.18) {
        // The platter: a spin of its own and a ring of light.
        platterKick = Math.min(16, platterKick + 10);
        ringBoost = Math.max(ringBoost, 0.7);
        rings.push({ t: 0, color: ringColor() });
        burst(16, [ringColor(), CYAN], Math.max(0.3, d / R));
        return;
      }
      for (const v of valveBoxes) {
        if (Math.abs(x - v.x) < v.width * 0.8 && y > v.top - 10 && y < v.bottom + 10) {
          valveFlare[v.index] = 1;
          puff(v.x, v.top + 6, 14, [AMBER, CYAN]);
          return;
        }
      }
      if (shelfH > 0 && x > shelfX && x < shelfX + shelfW && y > shelfTop - shelfH * 0.3 && y < shelfTop + shelfH + 14) {
        // The rack: the records under the finger light up and the selector comes over.
        const i = Math.max(0, Math.min(SLOTS - 1, Math.floor((x - shelfX) / pitch)));
        for (let k = -2; k <= 2; k += 1) {
          const j = i + k;
          if (j >= 0 && j < SLOTS) slotLight[j] = Math.max(slotLight[j], 1 - Math.abs(k) * 0.3);
        }
        if (!carriageBusy) carriage = i;
        carriageGlow = 1;
        return;
      }
      puff(x, y, 18, [ringColor(), AMBER, CYAN]);
    },
    setProgress(progress) {
      progressTarget = progress == null ? 0 : clamp01(progress);
    },
    setArtwork(key, url) {
      if (covers.get(key)?.src === url) return;
      const image = new Image();
      image.decoding = "async";
      image.src = url;
      covers.set(key, image);
    },
    destroy() {
      cancelAnimationFrame(raf);
      tweens = [];
    },
  };
}
