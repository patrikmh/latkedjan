// The jukebox mechanism in 3D: a rack of 45s, a carriage that picks one, a
// transfer arm that shows its label and lays it on the platter, and a tonearm.
// three.js ships with the app. If WebGL fails, the caller keeps its 2D deck.
import * as THREE from "three";
import type { Phase, SongRef } from "../shared/types.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Three = any;

export interface Jukebox {
  resize(width: number, height: number): void;
  setFraming(mode: "backdrop" | "window"): void;
  setPhase(phase: Phase): void;
  setSongs(songs: SongRef[]): void;
  approve(song: SongRef, index: number, star: boolean): void;
  reject(): void;
  setAccent(color: string): void;
  setUrgency(level: number): void;
  destroy(): void;
}

/* ---------- small animation kit ---------- */

const ease = {
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
  back: (t: number) => {
    const c1 = 1.4;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  bounce: (t: number) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

interface Tween {
  start: number;
  duration: number;
  update: (t: number) => void;
  resolve: () => void;
}

/* ---------- labels ---------- */

const LABEL_COLORS = [
  { paper: "#efe4cc", ink: "#2a1a12", rule: "#9c3a2b" },
  { paper: "#9c3a2b", ink: "#f3e8d2", rule: "#e8c37a" },
  { paper: "#d7a64a", ink: "#2a1a12", rule: "#2a1a12" },
  { paper: "#2f5f5a", ink: "#f3e8d2", rule: "#d7a64a" },
  { paper: "#22304a", ink: "#efe4cc", rule: "#c98f6b" },
];

const FONT_TYPE = '"LK Typewriter", "Courier New", monospace';
const FONT_DISPLAY = '"LK Display", Impact, sans-serif';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

/** Draws a 45's face: grooves, a paper label, the song typed on it. Also a roughness map. */
function drawRecord(song: SongRef | null, colorIndex: number, size = 512): { face: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const face = document.createElement("canvas");
  face.width = face.height = size;
  const ctx = face.getContext("2d")!;
  const c = size / 2;
  ctx.fillStyle = "#0a0a0b";
  ctx.fillRect(0, 0, size, size);
  // Grooves: fine rings with slight brightness changes, a dead-wax band and a lead-in.
  for (let r = c * 0.98; r > c * 0.52; r -= 1.6) {
    const shade = 14 + Math.round(6 * Math.sin(r * 0.9) + 4 * Math.sin(r * 0.13));
    ctx.strokeStyle = `rgb(${shade},${shade},${shade + 1})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = "#1c1c1e";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.985, 0, Math.PI * 2);
  ctx.stroke();

  const palette = LABEL_COLORS[colorIndex % LABEL_COLORS.length];
  const labelR = c * 0.47;
  ctx.fillStyle = palette.paper;
  ctx.beginPath();
  ctx.arc(c, c, labelR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, labelR - 10, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = palette.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `22px ${FONT_DISPLAY}`;
  ctx.fillText("LÅTKEDJAN", c, c - labelR * 0.62);
  ctx.font = `14px ${FONT_TYPE}`;
  ctx.fillText("45 VARV", c, c - labelR * 0.42);

  // Spindle hole and a ring around it.
  ctx.fillStyle = "#0a0a0b";
  ctx.beginPath();
  ctx.arc(c, c, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c, c, 22, 0, Math.PI * 2);
  ctx.stroke();

  if (song) {
    ctx.font = `bold 25px ${FONT_TYPE}`;
    const lines = wrapLines(ctx, song.title, labelR * 1.5, 2);
    const top = c + labelR * 0.28;
    lines.forEach((line, i) => ctx.fillText(line, c, top + i * 27));
    ctx.font = `18px ${FONT_TYPE}`;
    const artist = wrapLines(ctx, song.artist, labelR * 1.35, 1)[0] ?? "";
    ctx.fillText(artist, c, top + lines.length * 27 + 8);
  } else {
    ctx.font = `16px ${FONT_TYPE}`;
    ctx.fillText("väntar på", c, c + labelR * 0.34);
    ctx.fillText("nästa låt", c, c + labelR * 0.34 + 20);
  }

  const rough = document.createElement("canvas");
  rough.width = rough.height = 128;
  const r = rough.getContext("2d")!;
  r.fillStyle = "#5a5a5a";
  r.fillRect(0, 0, 128, 128);
  r.fillStyle = "#d8d8d8";
  r.beginPath();
  r.arc(64, 64, 64 * 0.47, 0, Math.PI * 2);
  r.fill();
  return { face, rough };
}

function drawWood(size = 512): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, size, 0);
  grad.addColorStop(0, "#2b1a11");
  grad.addColorStop(0.5, "#352116");
  grad.addColorStop(1, "#2a1810");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 140; i += 1) {
    const y = Math.random() * size;
    const amp = 2 + Math.random() * 6;
    const alpha = 0.04 + Math.random() * 0.08;
    ctx.strokeStyle = Math.random() > 0.5 ? `rgba(0,0,0,${alpha})` : `rgba(120,78,48,${alpha})`;
    ctx.lineWidth = 0.6 + Math.random() * 1.6;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 16) {
      ctx.lineTo(x, y + Math.sin(x * 0.012 + i) * amp);
    }
    ctx.stroke();
  }
  return canvas;
}

/* ---------- scene ---------- */

const SLOTS = 12;
const RECORD_R = 0.5;
const RACK_Z = -1.35;
const RACK_Y = 0.6;
const RAIL_Y = 1.72;
const PLATTER = { x: 0.55, z: 0.85, y: 0.22 };
const SHOWCASE = { x: -0.55, y: 1.55, z: 1.55 };

export async function createJukebox(canvas: HTMLCanvasElement): Promise<Jukebox> {
  let disposed = false;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  if (!renderer.getContext()) throw new Error("no webgl");
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 60);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Reflections for the chrome: a dim room with three warm softboxes.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();
  const roomBox = new THREE.Mesh(
    new THREE.BoxGeometry(14, 8, 14),
    new THREE.MeshBasicMaterial({ color: 0x1a120d, side: THREE.BackSide }),
  );
  room.add(roomBox);
  const softbox = (w: number, h: number, color: number, x: number, y: number, z: number, ry: number) => {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color }));
    panel.position.set(x, y, z);
    panel.rotation.y = ry;
    room.add(panel);
  };
  softbox(6, 1.4, 0xfff0d8, 0, 3.6, 2, 0);
  room.children[room.children.length - 1].rotation.x = Math.PI / 2;
  softbox(2.4, 3, 0xffb870, -6.5, 1.5, 0, Math.PI / 2);
  softbox(2.4, 3, 0x8fb0d8, 6.5, 1.8, -1, -Math.PI / 2);
  softbox(5, 1.2, 0xffd6a0, 0, 1.2, -6.5, 0);
  const envMap = pmrem.fromScene(room, 0.03).texture;
  scene.environment = envMap;

  /* materials */
  const chrome = new THREE.MeshStandardMaterial({ color: 0xe9ecef, metalness: 1, roughness: 0.14 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc9a35b, metalness: 1, roughness: 0.28 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, metalness: 0.6, roughness: 0.45 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0, roughness: 0.92 });
  const woodTexture = new THREE.CanvasTexture(drawWood());
  woodTexture.colorSpace = THREE.SRGBColorSpace;
  woodTexture.wrapS = woodTexture.wrapT = THREE.RepeatWrapping;
  woodTexture.repeat.set(2, 2);
  woodTexture.anisotropy = anisotropy;
  const wood = new THREE.MeshStandardMaterial({ map: woodTexture, roughness: 0.62, metalness: 0 });
  const vinylEdge = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.35, metalness: 0.1 });

  /* cabinet */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), wood);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const backWall = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 6),
    new THREE.MeshStandardMaterial({ color: 0x1a110c, roughness: 0.85 }),
  );
  backWall.position.set(0, 3, -3.1);
  backWall.receiveShadow = true;
  scene.add(backWall);
  // Fluted panel behind the rack.
  for (let i = -9; i <= 9; i += 1) {
    const flute = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.2, 12), wood);
    flute.position.set(i * 0.2, 1.6, -3.0);
    flute.receiveShadow = true;
    scene.add(flute);
  }
  // Light tubes at the sides, slowly shifting between amber and rose.
  const tubeMaterial = new THREE.MeshStandardMaterial({ color: 0x2a1a10, emissive: 0xffa040, emissiveIntensity: 1.1, roughness: 0.3 });
  const tubes: Three[] = [];
  for (const x of [-3.55, 3.55]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 3.4, 24), tubeMaterial);
    tube.position.set(x, 1.7, -1.9);
    scene.add(tube);
    tubes.push(tube);
    for (const y of [0.05, 3.4]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 24), chrome);
      cap.position.set(x, y, -1.9);
      scene.add(cap);
    }
  }

  /* rack */
  const rackTray = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.22, 0.9), wood);
  rackTray.position.set(0, 0.11, RACK_Z);
  rackTray.castShadow = rackTray.receiveShadow = true;
  scene.add(rackTray);
  const rackRail = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.04, 0.06), brass);
  rackRail.position.set(0, 0.24, RACK_Z + 0.45);
  scene.add(rackRail);

  const slotX = (i: number) => -2.45 + (i * 4.9) / (SLOTS - 1);
  const SLOT_TILT = -0.62;

  const bodyGeometry = new THREE.CylinderGeometry(RECORD_R, RECORD_R, 0.014, 72);
  bodyGeometry.rotateX(Math.PI / 2);
  const faceGeometry = new THREE.CircleGeometry(RECORD_R * 0.995, 72);

  interface RecordSlot {
    group: Three; // the slot pivot in the rack
    record: Three; // the record itself (moves between rack, arm and platter)
    front: Three;
    back: Three;
    song: SongRef | null;
    texture: Three | null;
    roughness: Three | null;
  }

  function makeFaceMaterial(song: SongRef | null, index: number) {
    const { face, rough } = drawRecord(song, song ? index : (index * 3 + 1));
    const map = new THREE.CanvasTexture(face);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    const roughnessMap = new THREE.CanvasTexture(rough);
    const material = new THREE.MeshPhysicalMaterial({
      map,
      roughnessMap,
      roughness: 1,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.32,
    });
    return { material, map, roughnessMap };
  }

  const slots: RecordSlot[] = [];
  for (let i = 0; i < SLOTS; i += 1) {
    const group = new THREE.Group();
    group.position.set(slotX(i), RACK_Y, RACK_Z);
    group.rotation.y = SLOT_TILT;
    scene.add(group);
    const record = new THREE.Group();
    const body = new THREE.Mesh(bodyGeometry, vinylEdge);
    body.castShadow = true;
    record.add(body);
    const { material, map, roughnessMap } = makeFaceMaterial(null, i);
    const front = new THREE.Mesh(faceGeometry, material);
    front.position.z = 0.0075;
    const back = new THREE.Mesh(faceGeometry, material);
    back.position.z = -0.0075;
    back.rotation.y = Math.PI;
    record.add(front, back);
    group.add(record);
    // A chrome divider in front of each slot.
    const divider = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.34, 0.5), chrome);
    divider.position.set(slotX(i) + 0.2, 0.39, RACK_Z + 0.1);
    divider.rotation.y = SLOT_TILT;
    scene.add(divider);
    slots.push({ group, record, front, back, song: null, texture: map, roughness: roughnessMap });
  }

  function relabel(slot: RecordSlot, song: SongRef | null, index: number, force = false) {
    const same = slot.song && song && slot.song.title === song.title && slot.song.artist === song.artist;
    if (!force && (same || (!slot.song && !song && slot.texture))) return;
    const old = slot.front.material;
    const { material, map, roughnessMap } = makeFaceMaterial(song, index);
    slot.front.material = material;
    slot.back.material = material;
    old.map?.dispose();
    old.roughnessMap?.dispose();
    old.dispose();
    slot.song = song;
    slot.texture = map;
    slot.roughness = roughnessMap;
  }

  // Labels are typed in the page's typewriter face; redraw them once it has loaded.
  void document.fonts?.load(`bold 25px ${FONT_TYPE}`).then(() => {
    if (!disposed) slots.forEach((slot, i) => relabel(slot, slot.song, i, true));
  });

  /* carriage over the rack */
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 6.2, 16), chrome);
  rail.rotation.z = Math.PI / 2;
  rail.position.set(0, RAIL_Y, RACK_Z);
  scene.add(rail);
  for (const x of [-3.05, 3.05]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, RAIL_Y, 16), chrome);
    post.position.set(x, RAIL_Y / 2, RACK_Z);
    scene.add(post);
  }
  const carriage = new THREE.Group();
  carriage.position.set(slotX(0), RAIL_Y, RACK_Z);
  scene.add(carriage);
  const carriageBody = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.22), brass);
  carriageBody.castShadow = true;
  carriage.add(carriageBody);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 12), chrome);
  rod.geometry.translate(0, -0.5, 0);
  rod.scale.y = 0.18;
  carriage.add(rod);
  const claw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.08), darkMetal);
  carriage.add(claw);
  const placeClaw = () => {
    claw.position.y = -rod.scale.y;
  };
  placeClaw();

  /* transfer arm (from a pivot beside the platter to whatever record it carries) */
  const armPivot = new THREE.Vector3(-1.55, 0.25, 0.35);
  const armBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.22, 32), chrome);
  armBase.position.set(armPivot.x, 0.11, armPivot.z);
  armBase.castShadow = true;
  scene.add(armBase);
  const transferArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 16), chrome);
  transferArm.geometry.translate(0, 0.5, 0);
  transferArm.castShadow = true;
  transferArm.visible = false;
  scene.add(transferArm);
  const upVector = new THREE.Vector3(0, 1, 0);
  function pointArmAt(target: Three) {
    const dir = new THREE.Vector3().subVectors(target, armPivot);
    const length = dir.length();
    transferArm.position.copy(armPivot);
    transferArm.quaternion.setFromUnitVectors(upVector, dir.normalize());
    transferArm.scale.set(1, length, 1);
  }

  /* turntable */
  const deckBase = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.82, 0.12, 64), darkMetal);
  deckBase.position.set(PLATTER.x, 0.06, PLATTER.z);
  deckBase.receiveShadow = deckBase.castShadow = true;
  scene.add(deckBase);
  const platterGroup = new THREE.Group();
  platterGroup.position.set(PLATTER.x, 0.12, PLATTER.z);
  scene.add(platterGroup);
  const platterRim = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.07, 72), chrome);
  platterRim.position.y = 0.035;
  platterRim.castShadow = platterRim.receiveShadow = true;
  platterGroup.add(platterRim);
  const mat = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.012, 72), rubber);
  mat.position.y = 0.076;
  mat.receiveShadow = true;
  platterGroup.add(mat);
  // A brass dot on the rim makes the spin readable even without a record.
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 12), brass);
  dot.position.set(0.6, 0.07, 0);
  platterGroup.add(dot);
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 16), chrome);
  spindle.position.y = 0.12;
  platterGroup.add(spindle);
  const RECORD_ON_PLATTER_Y = 0.09;

  /* tonearm */
  const tonearm = new THREE.Group();
  const tonearmPivot = { x: PLATTER.x + 0.95, z: PLATTER.z - 0.55 };
  tonearm.position.set(tonearmPivot.x, 0.2, tonearmPivot.z);
  scene.add(tonearm);
  const tonearmPost = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.2, 32), chrome);
  tonearmPost.position.y = -0.1;
  tonearmPost.castShadow = true;
  tonearm.add(tonearmPost);
  const tonearmLift = new THREE.Group();
  tonearm.add(tonearmLift);
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.12, 0.05, 0),
    new THREE.Vector3(0, 0.06, 0),
    new THREE.Vector3(-0.5, 0.06, 0.06),
    new THREE.Vector3(-0.95, 0.04, -0.02),
  ]);
  const armTube = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 40, 0.02, 12, false), chrome);
  armTube.castShadow = true;
  tonearmLift.add(armTube);
  const counterweight = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 24), darkMetal);
  counterweight.rotation.z = Math.PI / 2;
  counterweight.position.set(0.17, 0.05, 0);
  tonearmLift.add(counterweight);
  const headshell = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.08), brass);
  headshell.position.set(-1.0, 0.03, -0.03);
  headshell.castShadow = true;
  tonearmLift.add(headshell);
  // Find the swing angle that puts the stylus about 0.42 from the platter centre.
  const tipLocal = new THREE.Vector3(-1.0, 0, -0.03);
  let playAngle = 0;
  let best = Infinity;
  for (let a = -1.2; a <= 1.2; a += 0.005) {
    const x = tonearmPivot.x + tipLocal.x * Math.cos(a) + tipLocal.z * Math.sin(a);
    const z = tonearmPivot.z - tipLocal.x * Math.sin(a) + tipLocal.z * Math.cos(a);
    const d = Math.abs(Math.hypot(x - PLATTER.x, z - PLATTER.z) - 0.42);
    if (d < best) {
      best = d;
      playAngle = a;
    }
  }
  const restAngle = playAngle - 0.55;
  tonearm.rotation.y = restAngle;

  /* lights */
  scene.add(new THREE.HemisphereLight(0x8a6c52, 0x0d0907, 0.45));
  const key = new THREE.SpotLight(0xffdcae, 120, 18, 0.62, 0.7, 2);
  key.position.set(2.2, 5.4, 4.2);
  key.target.position.set(0, 0.4, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.radius = 4;
  scene.add(key, key.target);
  const fill = new THREE.PointLight(0xff9a50, 7, 12, 2);
  fill.position.set(-3.2, 1.8, 1.8);
  scene.add(fill);
  const rim = new THREE.PointLight(0x9fbce0, 6, 10, 2);
  rim.position.set(0.5, 2.6, -2.4);
  scene.add(rim);
  const accent = new THREE.PointLight(0xe07a5f, 0, 4, 2);
  accent.position.set(PLATTER.x, 1.0, PLATTER.z + 0.4);
  scene.add(accent);
  const alarm = new THREE.PointLight(0xc0392b, 0, 6, 2);
  alarm.position.set(0, 1.4, -0.6);
  scene.add(alarm);
  const showcaseLight = new THREE.SpotLight(0xfff2dc, 0, 6, 0.4, 0.8, 2);
  showcaseLight.position.set(SHOWCASE.x + 0.6, SHOWCASE.y + 1.6, SHOWCASE.z + 1.8);
  showcaseLight.target.position.set(SHOWCASE.x, SHOWCASE.y, SHOWCASE.z);
  scene.add(showcaseLight, showcaseLight.target);
  const tubeLights = [-3.2, 3.2].map((x) => {
    const light = new THREE.PointLight(0xffa040, 2.2, 5, 2);
    light.position.set(x, 1.7, -1.5);
    scene.add(light);
    return light;
  });

  /* state */
  let width = 1;
  let height = 1;
  let framing: "backdrop" | "window" = "window";
  let phase: Phase = "start";
  let spinSpeed = 0; // revolutions per second
  let spinTarget = 0;
  let tonearmOn = false;
  let urgency = 0;
  let accentTarget = 0;
  let platterSlot: number | null = null;
  let busy = false;
  let queue: Promise<void> = Promise.resolve();
  let scanPhase = 0;
  const tweens: Tween[] = [];
  const cameraBase = new THREE.Vector3();
  const lookTarget = new THREE.Vector3(0, 0.55, -0.15);

  function tween(duration: number, update: (t: number) => void, curve: (t: number) => number = ease.inOut): Promise<void> {
    return new Promise((resolve) => {
      if (disposed || duration <= 0 || reducedMotion()) {
        update(1);
        resolve();
        return;
      }
      tweens.push({ start: performance.now(), duration: duration * 1000, update: (t) => update(curve(t)), resolve });
    });
  }
  const wait = (seconds: number) => tween(seconds, () => undefined, (t) => t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  function frame() {
    const aspect = width / Math.max(1, height);
    camera.aspect = aspect;
    const vfov = (camera.fov * Math.PI) / 180;
    const halfW = framing === "backdrop" ? 3.4 : 3.75;
    const halfH = framing === "backdrop" ? 1.9 : 2.0;
    const distance = Math.max(halfH / Math.tan(vfov / 2), halfW / (Math.tan(vfov / 2) * aspect));
    const dir = new THREE.Vector3(0, 0.42, 1).normalize();
    cameraBase.copy(lookTarget).addScaledVector(dir, distance + (framing === "backdrop" ? 0.6 : 0));
    camera.updateProjectionMatrix();
  }

  function worldPose(object: Three) {
    object.updateMatrixWorld(true);
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    object.getWorldPosition(position);
    object.getWorldQuaternion(quaternion);
    return { position, quaternion };
  }

  function quaternionFacing(position: Three, target: Three) {
    const dummy = new THREE.Object3D();
    dummy.position.copy(position);
    dummy.lookAt(target);
    return dummy.quaternion.clone();
  }

  const flatQuaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

  /** Moves a record along a smooth path from its current pose to another, optionally carried by the arm. */
  async function carry(record: Three, to: { position: Three; quaternion: Three }, seconds: number, arc = 0.6, withArm = true) {
    const from = worldPose(record);
    scene.attach(record);
    const mid = new THREE.Vector3().lerpVectors(from.position, to.position, 0.5);
    mid.y += arc;
    const curve = new THREE.QuadraticBezierCurve3(from.position.clone(), mid, to.position.clone());
    if (withArm) transferArm.visible = true;
    await tween(seconds, (t) => {
      curve.getPoint(t, record.position);
      record.quaternion.copy(from.quaternion).slerp(to.quaternion, t);
      if (withArm) pointArmAt(record.position);
    });
  }

  async function moveCarriage(x: number, seconds = 0.55) {
    const startX = carriage.position.x;
    await tween(seconds, (t) => {
      carriage.position.x = lerp(startX, x, t);
    });
  }

  async function lowerRod(target: number, seconds = 0.3) {
    const start = rod.scale.y;
    await tween(seconds, (t) => {
      rod.scale.y = lerp(start, target, t);
      placeClaw();
    });
  }

  async function swingTonearm(on: boolean) {
    if (tonearmOn === on) return;
    tonearmOn = on;
    const start = tonearm.rotation.y;
    const end = on ? playAngle : restAngle;
    tonearmLift.position.y = 0.05;
    await tween(0.16, (t) => {
      tonearm.rotation.y = lerp(start, end, t);
    });
    await tween(0.06, (t) => {
      tonearmLift.position.y = lerp(0.05, on ? 0 : 0, t);
    });
  }

  /** Puts the platter's record back in its slot. */
  async function returnPlatterRecord() {
    if (platterSlot === null) return;
    const slot = slots[platterSlot];
    platterSlot = null;
    await swingTonearm(false);
    spinTarget = 0;
    const rest = worldPose(slot.group);
    const above = { position: rest.position.clone().add(new THREE.Vector3(0, 0.9, 0.2)), quaternion: rest.quaternion.clone() };
    await carry(slot.record, above, 0.16, 0.5);
    transferArm.visible = false;
    await moveCarriage(slot.group.position.x, 0.08);
    await carry(slot.record, rest, 0.1, 0, false);
    slot.group.attach(slot.record);
    slot.record.position.set(0, 0, 0);
    slot.record.quaternion.identity();
  }

  async function pickToPlatter(slotIndex: number, star: boolean) {
    const slot = slots[slotIndex];
    await moveCarriage(slot.group.position.x, 0.1);
    await lowerRod(0.18 + (RAIL_Y - RACK_Y - RECORD_R - 0.18), 0.08);
    // Lift out of the rack together with the claw.
    const rest = worldPose(slot.record);
    scene.attach(slot.record);
    const liftStartRod = rod.scale.y;
    const lift = Math.min(0.5, liftStartRod - 0.1);
    await tween(0.1, (t) => {
      slot.record.position.y = rest.position.y + lift * t;
      rod.scale.y = liftStartRod - lift * t;
      placeClaw();
    }, ease.out);
    // The arm takes it and shows the label to the camera.
    const showPos = new THREE.Vector3(SHOWCASE.x, SHOWCASE.y, SHOWCASE.z);
    const facing = quaternionFacing(showPos, camera.position);
    const lightFrom = showcaseLight.intensity;
    const show = carry(slot.record, { position: showPos, quaternion: facing }, 0.16, 0.4);
    void lowerRod(0.18, 0.12);
    void tween(0.16, (t) => {
      showcaseLight.intensity = lerp(lightFrom, star ? 70 : 45, t);
    });
    await show;
    // Hold, with a slow turn so the light slides over the grooves.
    const held = slot.record.quaternion.clone();
    await tween(star ? 0.16 : 0.12, (t) => {
      const wobble = new THREE.Quaternion().setFromAxisAngle(upVector, Math.sin(t * Math.PI) * 0.12);
      slot.record.quaternion.copy(held).premultiply(wobble);
      pointArmAt(slot.record.position);
    }, (t) => t);
    void tween(0.16, (t) => {
      showcaseLight.intensity = lerp(star ? 70 : 45, 0, t);
    });
    // Lay it flat on the spindle.
    const above = {
      position: new THREE.Vector3(PLATTER.x, PLATTER.y + 0.55, PLATTER.z),
      quaternion: flatQuaternion.clone(),
    };
    await carry(slot.record, above, 0.14, 0.25);
    const onPlatter = {
      position: new THREE.Vector3(PLATTER.x, 0.12 + RECORD_ON_PLATTER_Y, PLATTER.z),
      quaternion: flatQuaternion.clone(),
    };
    await carry(slot.record, onPlatter, 0.1, 0, true);
    transferArm.visible = false;
    platterGroup.attach(slot.record);
    slot.record.position.set(0, RECORD_ON_PLATTER_Y, 0);
    slot.record.rotation.set(-Math.PI / 2, 0, 0);
    platterSlot = slotIndex;
    spinTarget = 0.75;
    await swingTonearm(true);
  }

  async function rejectMotion() {
    const free = slots.map((_, i) => i).filter((i) => i !== platterSlot);
    const index = free[Math.floor(Math.random() * free.length)] ?? 0;
    const slot = slots[index];
    await moveCarriage(slot.group.position.x, 0.12);
    await lowerRod(RAIL_Y - RACK_Y - RECORD_R, 0.08);
    const startY = slot.record.position.y;
    const rodStart = rod.scale.y;
    await tween(0.22, (t) => {
      slot.record.position.y = startY + 0.38 * t;
      rod.scale.y = rodStart - 0.38 * t;
      placeClaw();
    }, ease.out);
    await tween(0.5, (t) => {
      alarm.intensity = 9 * Math.sin(t * Math.PI);
    }, (t) => t);
    await tween(0.28, (t) => {
      slot.record.position.y = startY + 0.38 * (1 - t);
      rod.scale.y = rodStart - 0.38 * (1 - t);
      placeClaw();
    }, ease.bounce);
    await lowerRod(0.18, 0.1);
  }

  function enqueue(work: () => Promise<void>) {
    queue = queue
      .then(async () => {
        busy = true;
        await work();
      })
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        applyPhase();
      });
  }

  function applyPhase() {
    if (busy) return;
    const spinning = ["turn", "listening", "judging", "confirming", "waiting_playing", "theme_reveal"].includes(phase);
    spinTarget = spinning && platterSlot !== null ? 0.75 : spinning ? 0.35 : 0;
    const wantArm = spinning && platterSlot !== null;
    void swingTonearm(wantArm);
    accentTarget = phase === "listening" ? 1 : 0;
  }

  /* loop */
  let last = performance.now();
  let raf = 0;
  let spinAngle = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    if (document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (let i = tweens.length - 1; i >= 0; i -= 1) {
      const tw = tweens[i];
      const t = Math.min(1, (now - tw.start) / tw.duration);
      tw.update(t);
      if (t >= 1) {
        tweens.splice(i, 1);
        tw.resolve();
      }
    }
    const response = phase === "chain_broken" ? 0.6 : 2.2;
    spinSpeed += (spinTarget - spinSpeed) * (1 - Math.exp(-dt * response));
    spinAngle -= spinSpeed * Math.PI * 2 * dt;
    platterGroup.rotation.y = spinAngle;

    // Judging: the carriage scans the rack as if looking for the record.
    if (phase === "judging" && !busy) {
      scanPhase += dt * 0.9;
      const scanX = Math.sin(scanPhase) * 2.3;
      carriage.position.x += (scanX - carriage.position.x) * Math.min(1, dt * 3);
    }

    const seconds = now / 1000;
    const hue = 0.07 + 0.03 * Math.sin(seconds * 0.12);
    const pulse = urgency > 0 ? 0.5 + 0.5 * Math.sin(seconds * Math.PI * 2) : 0;
    tubeMaterial.emissive.setHSL(hue - urgency * 0.07, 0.85, 0.5 - urgency * 0.1);
    tubeMaterial.emissiveIntensity = 0.9 + 0.25 * Math.sin(seconds * 0.7) + urgency * pulse * 0.8;
    tubeLights.forEach((light) => {
      light.color.copy(tubeMaterial.emissive);
      light.intensity = 1.8 + urgency * pulse * 3;
    });
    accent.intensity += ((accentTarget ? 4 + 2 * Math.sin(seconds * 4) : 0) - accent.intensity) * Math.min(1, dt * 6);

    // A slow drift keeps the scene alive without pulling the eye.
    const drift = reducedMotion() ? 0 : 1;
    camera.position.set(
      cameraBase.x + Math.sin(seconds * 0.11) * 0.18 * drift,
      cameraBase.y + Math.sin(seconds * 0.07) * 0.06 * drift,
      cameraBase.z,
    );
    camera.lookAt(lookTarget);
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(loop);

  return {
    resize(nextWidth, nextHeight) {
      width = Math.max(1, Math.round(nextWidth));
      height = Math.max(1, Math.round(nextHeight));
      renderer.setSize(width, height, false);
      frame();
    },
    setFraming(mode) {
      framing = mode;
      frame();
    },
    setPhase(next) {
      phase = next;
      applyPhase();
    },
    setSongs(songs) {
      slots.forEach((slot, i) => {
        // Slot i holds the newest song whose index is i modulo the rack size.
        const newest = songs.length > i ? i + SLOTS * Math.floor((songs.length - 1 - i) / SLOTS) : -1;
        relabel(slot, newest >= 0 ? songs[newest] : null, i);
      });
    },
    approve(song, index, star) {
      const slotIndex = index % SLOTS;
      enqueue(async () => {
        relabel(slots[slotIndex], song, slotIndex);
        if (platterSlot === slotIndex) return;
        await returnPlatterRecord();
        await pickToPlatter(slotIndex, star);
      });
    },
    reject() {
      enqueue(rejectMotion);
    },
    setAccent(color) {
      accent.color.set(color);
    },
    setUrgency(level) {
      urgency = Math.max(0, Math.min(1, level));
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(raf);
      tweens.splice(0).forEach((tw) => tw.resolve());
      renderer.dispose();
      envMap.dispose();
      pmrem.dispose();
    },
  };
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
