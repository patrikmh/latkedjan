// The jukebox mechanism in 3D, after a 1950s Wurlitzer: red anodised sunburst
// walls, a white Hi-Fi dome with a chrome hub, and a carousel of 45s standing on
// edge. The carousel turns the chosen record to the front, a chrome arm from the
// hub lifts it, shows its label, and lays it on the platter on top of the tower.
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
  mech: (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2),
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

/* ---------- canvas textures ---------- */

const LABEL_COLORS = [
  { paper: "#efe4cc", ink: "#2a1a12", rule: "#a5121b" },
  { paper: "#a5121b", ink: "#f6ecd6", rule: "#e8c37a" },
  { paper: "#e8c37a", ink: "#2a1a12", rule: "#a5121b" },
  { paper: "#f3f0ea", ink: "#1d2a4a", rule: "#1d2a4a" },
  { paper: "#1d2a4a", ink: "#efe4cc", rule: "#e8c37a" },
];

const FONT_TYPE = '"LK Typewriter", "Courier New", monospace';
const FONT_DISPLAY = '"LK Display", Impact, sans-serif';
const FONT_SCRIPT = '"LK Script", "Brush Script MT", cursive';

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

/** A 45's face: grooves, a paper label with the song typed on it, and a roughness map. */
function drawRecord(song: SongRef | null, colorIndex: number, size = 512) {
  const face = document.createElement("canvas");
  face.width = face.height = size;
  const ctx = face.getContext("2d")!;
  const c = size / 2;
  ctx.fillStyle = "#0a0a0b";
  ctx.fillRect(0, 0, size, size);
  for (let r = c * 0.98; r > c * 0.52; r -= 1.6) {
    const shade = 14 + Math.round(6 * Math.sin(r * 0.9) + 4 * Math.sin(r * 0.13));
    ctx.strokeStyle = `rgb(${shade},${shade},${shade + 1})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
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
  ctx.font = `30px ${FONT_SCRIPT}`;
  ctx.fillText("Låtkedjan", c, c - labelR * 0.6);
  ctx.font = `13px ${FONT_TYPE}`;
  ctx.fillText("45 VARV · HI-FI", c, c - labelR * 0.36);
  ctx.fillStyle = "#0a0a0b";
  ctx.beginPath();
  ctx.arc(c, c, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c, c, 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = palette.ink;
  if (song) {
    ctx.font = `bold 25px ${FONT_TYPE}`;
    const lines = wrapLines(ctx, song.title, labelR * 1.5, 2);
    const top = c + labelR * 0.28;
    lines.forEach((line, i) => ctx.fillText(line, c, top + i * 27));
    ctx.font = `18px ${FONT_TYPE}`;
    ctx.fillText(wrapLines(ctx, song.artist, labelR * 1.35, 1)[0] ?? "", c, top + lines.length * 27 + 8);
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

/** Folded red anodised metal radiating from a point, like the back of a Wurlitzer dome. */
function drawSunburst(width = 1024, height = 640, cx = 0.5, cy = 0.62) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#8d0f18";
  ctx.fillRect(0, 0, width, height);
  const x0 = width * cx;
  const y0 = height * cy;
  const rays = 36;
  const reach = Math.hypot(width, height);
  for (let i = 0; i < rays; i += 1) {
    const a0 = (i / rays) * Math.PI * 2;
    const a1 = ((i + 1) / rays) * Math.PI * 2;
    const grad = ctx.createLinearGradient(
      x0 + Math.cos(a0) * 200,
      y0 + Math.sin(a0) * 200,
      x0 + Math.cos(a1) * 200,
      y0 + Math.sin(a1) * 200,
    );
    // Each fold is lit on one side and shaded on the other.
    grad.addColorStop(0, i % 2 ? "#e0303c" : "#b8141f");
    grad.addColorStop(0.55, i % 2 ? "#a5121b" : "#7a0b13");
    grad.addColorStop(1, i % 2 ? "#6e0a12" : "#9a111b");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(a0) * reach, y0 + Math.sin(a0) * reach);
    ctx.lineTo(x0 + Math.cos(a1) * reach, y0 + Math.sin(a1) * reach);
    ctx.closePath();
    ctx.fill();
  }
  // Fine brushed lines give the anodised sheen.
  ctx.globalAlpha = 0.06;
  for (let i = 0; i < 900; i += 1) {
    ctx.strokeStyle = Math.random() > 0.5 ? "#ffffff" : "#000000";
    const a = Math.random() * Math.PI * 2;
    const r0 = 40 + Math.random() * reach * 0.6;
    ctx.beginPath();
    ctx.moveTo(x0 + Math.cos(a) * r0, y0 + Math.sin(a) * r0);
    ctx.lineTo(x0 + Math.cos(a) * (r0 + 60), y0 + Math.sin(a) * (r0 + 60));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

/* ---------- scene constants ---------- */

const SLOTS = 28;
const RECORD_R = 0.48;
const RING_R = 1.18;
const CAROUSEL = { x: 0, y: 0.06, z: 0.2 };
const PLATTER_Y = 1.1; // top of the tower, just above the ring of records
const HUB = { x: 0, y: 1.42, z: -0.62 };
const SHOWCASE = { x: 0, y: 2.0, z: 1.75 };

export async function createJukebox(canvas: HTMLCanvasElement): Promise<Jukebox> {
  let disposed = false;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  if (!renderer.getContext()) throw new Error("no webgl");
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1.8, 0.1, 60);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Reflections: a warm room with soft panels, so chrome and red metal have something to show.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.BoxGeometry(14, 8, 14), new THREE.MeshBasicMaterial({ color: 0x24140e, side: THREE.BackSide })));
  const panel = (w: number, h: number, color: number, position: [number, number, number], rotation: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    room.add(mesh);
  };
  panel(7, 1.6, 0xfff1dc, [0, 3.8, 2], [Math.PI / 2, 0, 0]);
  panel(2.6, 3.2, 0xffc890, [-6.5, 1.6, 1], [0, Math.PI / 2, 0]);
  panel(2.6, 3.2, 0xb8d0ff, [6.5, 1.8, 0], [0, -Math.PI / 2, 0]);
  panel(6, 1.0, 0xffffff, [0, 2.2, 6.5], [0, Math.PI, 0]);
  const envTarget = pmrem.fromScene(room, 0.025);
  scene.environment = envTarget.texture;

  /* materials */
  const chrome = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, metalness: 1, roughness: 0.1 });
  const satin = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.32 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x141416, metalness: 0.5, roughness: 0.5 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.95 });
  const vinylEdge = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.32, metalness: 0.1 });
  const sunburstTexture = new THREE.CanvasTexture(drawSunburst());
  sunburstTexture.colorSpace = THREE.SRGBColorSpace;
  sunburstTexture.anisotropy = anisotropy;
  const redMetal = new THREE.MeshStandardMaterial({ map: sunburstTexture, metalness: 0.72, roughness: 0.3 });
  const sideTexture = new THREE.CanvasTexture(drawSunburst(512, 640, -0.1, 0.55));
  sideTexture.colorSpace = THREE.SRGBColorSpace;
  const redSide = new THREE.MeshStandardMaterial({ map: sideTexture, metalness: 0.72, roughness: 0.32 });
  const domeWhite = new THREE.MeshPhysicalMaterial({ color: 0xf3efe6, roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.12 });
  const emblemRed = new THREE.MeshStandardMaterial({ color: 0xb3121d, metalness: 0.55, roughness: 0.28, emissive: 0xff2020, emissiveIntensity: 0 });

  /* the cabinet interior */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), new THREE.MeshStandardMaterial({ color: 0x1a0d0a, roughness: 0.8 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 5.2), redMetal);
  back.position.set(0, 1.9, -1.55);
  back.receiveShadow = true;
  scene.add(back);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 5.2), redSide);
    wall.position.set(side * 3.9, 1.9, -0.2);
    wall.rotation.y = -side * 1.05;
    if (side > 0) wall.scale.x = -1;
    wall.receiveShadow = true;
    scene.add(wall);
  }
  // A chrome strip runs along the floor edge and up the folds.
  const sill = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.08, 0.08), chrome);
  sill.position.set(0, 0.04, -1.5);
  scene.add(sill);

  // The white Hi-Fi dome: a shallow cap facing the glass, with a chrome rim.
  const capRadius = 3.65;
  const capAngle = 0.41;
  const domeGeometry = new THREE.SphereGeometry(capRadius, 96, 24, 0, Math.PI * 2, 0, capAngle);
  domeGeometry.rotateX(Math.PI / 2);
  domeGeometry.translate(0, 0, -capRadius * Math.cos(capAngle));
  const dome = new THREE.Mesh(domeGeometry, domeWhite);
  dome.position.set(HUB.x, HUB.y, -1.25);
  dome.receiveShadow = true;
  scene.add(dome);
  const domeRim = new THREE.Mesh(new THREE.TorusGeometry(capRadius * Math.sin(capAngle), 0.045, 16, 128), chrome);
  domeRim.position.copy(dome.position);
  scene.add(domeRim);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 48), chrome);
  hub.rotation.x = Math.PI / 2;
  hub.position.set(HUB.x, HUB.y, HUB.z - 0.28);
  hub.castShadow = true;
  scene.add(hub);
  const hubCap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 32, 16), chrome);
  hubCap.position.set(HUB.x, HUB.y, HUB.z - 0.18);
  scene.add(hubCap);
  // The red emblem below the hub; it lights up when the judge says no.
  const emblemShape = new THREE.Shape();
  emblemShape.moveTo(0, 0.12);
  emblemShape.lineTo(0.42, 0.12);
  emblemShape.quadraticCurveTo(0.3, -0.05, 0, -0.42);
  emblemShape.quadraticCurveTo(-0.3, -0.05, -0.42, 0.12);
  emblemShape.lineTo(0, 0.12);
  const emblem = new THREE.Mesh(
    new THREE.ExtrudeGeometry(emblemShape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3 }),
    emblemRed,
  );
  emblem.position.set(HUB.x, HUB.y - 0.3, HUB.z - 0.22);
  emblem.castShadow = true;
  scene.add(emblem);
  const emblemTrim = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 12, 32), chrome);
  emblemTrim.position.set(HUB.x, HUB.y - 0.32, HUB.z - 0.14);
  scene.add(emblemTrim);

  // A small cabinet lamp in the upper corner, as in the photo.
  const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), new THREE.MeshStandardMaterial({ color: 0xfff2d0, emissive: 0xffd28a, emissiveIntensity: 2.2 }));
  lampBulb.position.set(-2.35, 2.55, -0.9);
  scene.add(lampBulb);
  const lampCup = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), chrome);
  lampCup.rotation.x = Math.PI;
  lampCup.position.set(-2.35, 2.72, -0.9);
  scene.add(lampCup);

  /* carousel of records */
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.92, 0.08, 96), satin);
  deck.position.set(CAROUSEL.x, 0.04, CAROUSEL.z);
  deck.receiveShadow = true;
  scene.add(deck);
  const carousel = new THREE.Group();
  carousel.position.set(CAROUSEL.x, CAROUSEL.y, CAROUSEL.z);
  scene.add(carousel);
  const ringBase = new THREE.Mesh(new THREE.TorusGeometry(RING_R, 0.05, 12, 96), chrome);
  ringBase.rotation.x = Math.PI / 2;
  ringBase.position.y = 0.03;
  carousel.add(ringBase);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, PLATTER_Y, 48), chrome);
  tower.position.set(CAROUSEL.x, PLATTER_Y / 2, CAROUSEL.z);
  tower.castShadow = true;
  scene.add(tower);

  const bodyGeometry = new THREE.CylinderGeometry(RECORD_R, RECORD_R, 0.014, 72);
  bodyGeometry.rotateX(Math.PI / 2);
  const faceGeometry = new THREE.CircleGeometry(RECORD_R * 0.995, 72);

  interface RecordSlot {
    group: Three;
    record: Three;
    front: Three;
    back: Three;
    angle: number;
    song: SongRef | null;
    texture: Three | null;
  }

  function makeFaceMaterial(song: SongRef | null, index: number) {
    const { face, rough } = drawRecord(song, song ? index : index * 3 + 1);
    const map = new THREE.CanvasTexture(face);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    const roughnessMap = new THREE.CanvasTexture(rough);
    const material = new THREE.MeshPhysicalMaterial({ map, roughnessMap, roughness: 1, clearcoat: 0.55, clearcoatRoughness: 0.3 });
    return { material, map };
  }

  const slots: RecordSlot[] = [];
  for (let i = 0; i < SLOTS; i += 1) {
    const angle = (i / SLOTS) * Math.PI * 2;
    const group = new THREE.Group();
    group.position.set(Math.sin(angle) * RING_R, RECORD_R + 0.05, Math.cos(angle) * RING_R);
    // The record's face points along the ring, so from the front the records read as a fan.
    group.rotation.y = angle + Math.PI / 2;
    carousel.add(group);
    const record = new THREE.Group();
    const body = new THREE.Mesh(bodyGeometry, vinylEdge);
    body.castShadow = true;
    record.add(body);
    const { material, map } = makeFaceMaterial(null, i);
    const front = new THREE.Mesh(faceGeometry, material);
    front.position.z = 0.0075;
    const back = new THREE.Mesh(faceGeometry, material);
    back.position.z = -0.0075;
    back.rotation.y = Math.PI;
    record.add(front, back);
    group.add(record);
    slots.push({ group, record, front, back, angle, song: null, texture: map });
  }

  function relabel(slot: RecordSlot, song: SongRef | null, index: number, force = false) {
    const same = slot.song && song && slot.song.title === song.title && slot.song.artist === song.artist;
    if (!force && (same || (!slot.song && !song && slot.texture))) return;
    const old = slot.front.material;
    const { material, map } = makeFaceMaterial(song, index);
    slot.front.material = material;
    slot.back.material = material;
    old.map?.dispose();
    old.roughnessMap?.dispose();
    old.dispose();
    slot.song = song;
    slot.texture = map;
  }

  void document.fonts?.load(`bold 25px ${FONT_TYPE}`).then(() => document.fonts.load(`30px ${FONT_SCRIPT}`)).then(() => {
    if (!disposed) slots.forEach((slot, i) => relabel(slot, slot.song, i, true));
  });

  /* platter on the tower */
  const platterGroup = new THREE.Group();
  platterGroup.position.set(CAROUSEL.x, PLATTER_Y, CAROUSEL.z);
  scene.add(platterGroup);
  const platterRim = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.5, 0.06, 72), chrome);
  platterRim.position.y = 0.03;
  platterRim.castShadow = platterRim.receiveShadow = true;
  platterGroup.add(platterRim);
  const mat = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.012, 72), rubber);
  mat.position.y = 0.066;
  mat.receiveShadow = true;
  platterGroup.add(mat);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 12), new THREE.MeshStandardMaterial({ color: 0xb3121d, roughness: 0.4 }));
  dot.position.set(0.515, 0.06, 0);
  platterGroup.add(dot);
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 16), chrome);
  spindle.position.y = 0.11;
  platterGroup.add(spindle);
  const RECORD_ON_PLATTER_Y = 0.08;

  /* tonearm */
  // The tonearm stands on a bracket from the tower, inside the ring of records.
  const tonearmPivot = { x: CAROUSEL.x + 0.58, y: PLATTER_Y + 0.11, z: CAROUSEL.z - 0.4 };
  const tonearmPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.2, 32), chrome);
  tonearmPost.position.set(tonearmPivot.x, tonearmPivot.y - 0.1, tonearmPivot.z);
  tonearmPost.castShadow = true;
  scene.add(tonearmPost);
  const bracketDx = tonearmPivot.x - CAROUSEL.x;
  const bracketDz = tonearmPivot.z - CAROUSEL.z;
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.045, Math.hypot(bracketDx, bracketDz)), chrome);
  bracket.position.set(CAROUSEL.x + bracketDx / 2, PLATTER_Y - 0.03, CAROUSEL.z + bracketDz / 2);
  bracket.rotation.y = Math.atan2(bracketDx, bracketDz);
  scene.add(bracket);
  const tonearm = new THREE.Group();
  tonearm.position.set(tonearmPivot.x, tonearmPivot.y, tonearmPivot.z);
  scene.add(tonearm);
  const tonearmLift = new THREE.Group();
  tonearm.add(tonearmLift);
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.12, 0.02, 0),
    new THREE.Vector3(0, 0.03, 0),
    new THREE.Vector3(-0.32, 0.03, 0.04),
    new THREE.Vector3(-0.6, 0.0, -0.02),
  ]);
  const armTube = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 40, 0.018, 12, false), chrome);
  armTube.castShadow = true;
  tonearmLift.add(armTube);
  const counterweight = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 24), dark);
  counterweight.rotation.z = Math.PI / 2;
  counterweight.position.set(0.16, 0.02, 0);
  tonearmLift.add(counterweight);
  const headshell = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.07), chrome);
  headshell.position.set(-0.64, -0.005, -0.025);
  headshell.castShadow = true;
  tonearmLift.add(headshell);
  const tipLocal = { x: -0.64, z: -0.025 };
  let playAngle = 0;
  let best = Infinity;
  for (let a = -1.4; a <= 1.4; a += 0.004) {
    const x = tonearmPivot.x + tipLocal.x * Math.cos(a) + tipLocal.z * Math.sin(a);
    const z = tonearmPivot.z - tipLocal.x * Math.sin(a) + tipLocal.z * Math.cos(a);
    const d = Math.abs(Math.hypot(x - CAROUSEL.x, z - CAROUSEL.z) - 0.38);
    // Prefer the solution where the stylus lands on the right-hand side, towards the glass.
    if (d < best && x > CAROUSEL.x && z > CAROUSEL.z - 0.2) {
      best = d;
      playAngle = a;
    }
  }
  // Rest: swing the way that takes the stylus off the record.
  const tipDistance = (a: number) =>
    Math.hypot(
      tonearmPivot.x + tipLocal.x * Math.cos(a) + tipLocal.z * Math.sin(a) - CAROUSEL.x,
      tonearmPivot.z - tipLocal.x * Math.sin(a) + tipLocal.z * Math.cos(a) - CAROUSEL.z,
    );
  const restAngle = tipDistance(playAngle + 0.65) > tipDistance(playAngle - 0.65) ? playAngle + 0.65 : playAngle - 0.65;
  tonearm.rotation.y = restAngle;

  /* the chrome transfer arm from the hub */
  const armPivot = new THREE.Vector3(HUB.x, HUB.y, HUB.z - 0.1);
  const transferArm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 20), chrome);
  transferArm.geometry.translate(0, 0.5, 0);
  transferArm.castShadow = true;
  transferArm.visible = false;
  scene.add(transferArm);
  const gripper = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.022, 10, 24, Math.PI * 1.4), chrome);
  gripper.visible = false;
  scene.add(gripper);
  const upVector = new THREE.Vector3(0, 1, 0);
  function pointArmAt(target: Three) {
    const dir = new THREE.Vector3().subVectors(target, armPivot);
    const length = dir.length();
    transferArm.position.copy(armPivot);
    transferArm.quaternion.setFromUnitVectors(upVector, dir.normalize());
    transferArm.scale.set(1, length, 1);
    gripper.position.copy(target);
    gripper.quaternion.copy(transferArm.quaternion);
  }
  function showArm(visible: boolean) {
    transferArm.visible = visible;
    gripper.visible = visible;
  }

  /* lights */
  scene.add(new THREE.HemisphereLight(0xffe2c8, 0x1a0a08, 0.5));
  const key = new THREE.SpotLight(0xfff0dc, 140, 20, 0.6, 0.75, 2);
  key.position.set(1.8, 5.6, 5.2);
  key.target.position.set(0, 0.9, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  scene.add(key, key.target);
  const lampLight = new THREE.PointLight(0xffc77a, 6, 7, 2);
  lampLight.position.set(-2.3, 2.35, -0.6);
  scene.add(lampLight);
  const redBounce = new THREE.PointLight(0xff4a3a, 4, 7, 2);
  redBounce.position.set(0, 2.6, -0.6);
  scene.add(redBounce);
  const rim = new THREE.PointLight(0xa8c4ff, 4, 8, 2);
  rim.position.set(2.6, 1.6, 1.2);
  scene.add(rim);
  const accent = new THREE.PointLight(0xe6a1b0, 0, 4, 2);
  accent.position.set(CAROUSEL.x, PLATTER_Y + 0.9, CAROUSEL.z + 0.8);
  scene.add(accent);
  const alarm = new THREE.PointLight(0xff2a2a, 0, 5, 2);
  alarm.position.set(HUB.x, HUB.y - 0.3, HUB.z + 0.6);
  scene.add(alarm);
  const showcaseLight = new THREE.SpotLight(0xfff4e2, 0, 7, 0.38, 0.8, 2);
  showcaseLight.position.set(SHOWCASE.x + 0.8, SHOWCASE.y + 1.6, SHOWCASE.z + 2.2);
  showcaseLight.target.position.set(SHOWCASE.x, SHOWCASE.y, SHOWCASE.z);
  scene.add(showcaseLight, showcaseLight.target);

  /* state */
  let width = 1;
  let height = 1;
  let framing: "backdrop" | "window" = "window";
  let phase: Phase = "start";
  let spinSpeed = 0;
  let spinTarget = 0;
  let tonearmOn = false;
  let urgency = 0;
  let accentTarget = 0;
  let platterSlot: number | null = null;
  let busy = false;
  let queue: Promise<void> = Promise.resolve();
  let carouselDrift = 0;
  const tweens: Tween[] = [];
  const cameraBase = new THREE.Vector3();
  const lookTarget = new THREE.Vector3(0, 1.4, -0.2);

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
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  function frame() {
    const aspect = width / Math.max(1, height);
    camera.aspect = aspect;
    const vfov = (camera.fov * Math.PI) / 180;
    const halfW = framing === "backdrop" ? 2.8 : 2.9;
    const halfH = framing === "backdrop" ? 1.9 : 2.0;
    const distance = Math.max(halfH / Math.tan(vfov / 2), halfW / (Math.tan(vfov / 2) * aspect));
    const dir = new THREE.Vector3(0, 0.3, 1).normalize();
    cameraBase.copy(lookTarget).addScaledVector(dir, distance + (framing === "backdrop" ? 0.8 : 0));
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

  async function carry(record: Three, to: { position: Three; quaternion: Three }, seconds: number, arc = 0.5, withArm = true) {
    const from = worldPose(record);
    scene.attach(record);
    const mid = new THREE.Vector3().lerpVectors(from.position, to.position, 0.5);
    mid.y += arc;
    const curve = new THREE.QuadraticBezierCurve3(from.position.clone(), mid, to.position.clone());
    showArm(withArm);
    await tween(seconds, (t) => {
      curve.getPoint(t, record.position);
      record.quaternion.copy(from.quaternion).slerp(to.quaternion, t);
      if (withArm) pointArmAt(record.position);
    });
  }

  /** Turns the carousel the short way so the slot faces the glass. */
  async function turnCarousel(slotIndex: number, seconds = 0.22) {
    const start = carousel.rotation.y;
    let target = -slots[slotIndex].angle;
    target += Math.round((start - target) / (Math.PI * 2)) * Math.PI * 2;
    await tween(seconds, (t) => {
      carousel.rotation.y = lerp(start, target, t);
    }, ease.mech);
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
      tonearmLift.position.y = lerp(0.05, 0, t);
    });
  }

  async function returnPlatterRecord() {
    if (platterSlot === null) return;
    const slot = slots[platterSlot];
    platterSlot = null;
    await swingTonearm(false);
    spinTarget = 0;
    await turnCarousel(slots.indexOf(slot), 0.16);
    const rest = worldPose(slot.group);
    const above = { position: rest.position.clone().add(new THREE.Vector3(0, 0.85, 0)), quaternion: rest.quaternion.clone() };
    await carry(slot.record, above, 0.16, 0.35);
    await carry(slot.record, rest, 0.1, 0, true);
    showArm(false);
    slot.group.attach(slot.record);
    slot.record.position.set(0, 0, 0);
    slot.record.quaternion.identity();
  }

  async function pickToPlatter(slotIndex: number, star: boolean) {
    const slot = slots[slotIndex];
    await turnCarousel(slotIndex, 0.22);
    const rest = worldPose(slot.record);
    scene.attach(slot.record);
    showArm(true);
    // The arm reaches down, then lifts the record out of the ring.
    await tween(0.08, (t) => {
      const reach = new THREE.Vector3().lerpVectors(armPivot, rest.position, t);
      pointArmAt(reach);
    }, ease.out);
    const lifted = rest.position.clone().add(new THREE.Vector3(0, 0.75, 0.1));
    await tween(0.1, (t) => {
      slot.record.position.lerpVectors(rest.position, lifted, t);
      pointArmAt(slot.record.position);
    }, ease.out);
    // Show the label to the glass.
    const showPos = new THREE.Vector3(SHOWCASE.x, SHOWCASE.y, SHOWCASE.z);
    const facing = quaternionFacing(showPos, camera.position);
    void tween(0.16, (t) => {
      showcaseLight.intensity = lerp(0, star ? 90 : 60, t);
    });
    await carry(slot.record, { position: showPos, quaternion: facing }, 0.16, 0.2);
    const held = slot.record.quaternion.clone();
    await tween(star ? 0.16 : 0.12, (t) => {
      const sway = new THREE.Quaternion().setFromAxisAngle(upVector, Math.sin(t * Math.PI) * 0.14);
      slot.record.quaternion.copy(held).premultiply(sway);
      pointArmAt(slot.record.position);
    }, (t) => t);
    void tween(0.16, (t) => {
      showcaseLight.intensity = lerp(star ? 90 : 60, 0, t);
    });
    // Lay it flat over the spindle and lower it.
    const above = { position: new THREE.Vector3(CAROUSEL.x, PLATTER_Y + 0.55, CAROUSEL.z), quaternion: flatQuaternion.clone() };
    await carry(slot.record, above, 0.14, 0.2);
    const onPlatter = { position: new THREE.Vector3(CAROUSEL.x, PLATTER_Y + RECORD_ON_PLATTER_Y, CAROUSEL.z), quaternion: flatQuaternion.clone() };
    await carry(slot.record, onPlatter, 0.1, 0, true);
    showArm(false);
    platterGroup.attach(slot.record);
    slot.record.position.set(0, RECORD_ON_PLATTER_Y, 0);
    slot.record.rotation.set(-Math.PI / 2, 0, 0);
    platterSlot = slotIndex;
    spinTarget = 0.75;
    await swingTonearm(true);
  }

  async function rejectMotion() {
    const free = slots.map((_, i) => i).filter((i) => i !== platterSlot && !slots[i].song);
    const pool = free.length ? free : slots.map((_, i) => i).filter((i) => i !== platterSlot);
    const index = pool[Math.floor(Math.random() * pool.length)] ?? 0;
    const slot = slots[index];
    await turnCarousel(index, 0.16);
    const startY = slot.record.position.y;
    showArm(true);
    const restWorld = worldPose(slot.record).position;
    await tween(0.08, (t) => pointArmAt(new THREE.Vector3().lerpVectors(armPivot, restWorld, t)), ease.out);
    await tween(0.22, (t) => {
      slot.record.position.y = startY + 0.4 * t;
      pointArmAt(worldPose(slot.record).position);
    }, ease.out);
    await tween(0.5, (t) => {
      const glow = Math.sin(t * Math.PI);
      alarm.intensity = 10 * glow;
      emblemRed.emissiveIntensity = 1.6 * glow;
    }, (t) => t);
    showArm(false);
    await tween(0.28, (t) => {
      slot.record.position.y = startY + 0.4 * (1 - t);
    }, ease.bounce);
  }

  function enqueue(work: () => Promise<void>) {
    queue = queue
      .then(async () => {
        busy = true;
        await work();
      })
      .catch((error) => console.warn("jukebox_motion", error))
      .finally(() => {
        busy = false;
        applyPhase();
      });
  }

  function applyPhase() {
    if (busy) return;
    const spinning = ["turn", "listening", "judging", "confirming", "waiting_playing", "theme_reveal"].includes(phase);
    spinTarget = spinning && platterSlot !== null ? 0.75 : spinning ? 0.3 : 0;
    void swingTonearm(spinning && platterSlot !== null);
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

    // While the judge thinks, the carousel browses slowly through the records.
    const browsing = phase === "judging" && !busy && !reducedMotion();
    carouselDrift += ((browsing ? 0.45 : 0) - carouselDrift) * Math.min(1, dt * 2.5);
    if (!busy) carousel.rotation.y += carouselDrift * dt;

    const seconds = now / 1000;
    const pulse = urgency > 0 ? 0.5 + 0.5 * Math.sin(seconds * Math.PI * 2) : 0;
    redBounce.intensity = 4 + urgency * pulse * 6;
    lampLight.intensity = 6 + Math.sin(seconds * 0.8) * 0.4;
    accent.intensity += ((accentTarget ? 5 + 2 * Math.sin(seconds * 4) : 0) - accent.intensity) * Math.min(1, dt * 6);

    const drift = reducedMotion() ? 0 : 1;
    camera.position.set(
      cameraBase.x + Math.sin(seconds * 0.11) * 0.16 * drift,
      cameraBase.y + Math.sin(seconds * 0.07) * 0.05 * drift,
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
      envTarget.dispose();
      pmrem.dispose();
    },
  };
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
