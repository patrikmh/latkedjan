// Two-bone inverse kinematics for the jukebox arm: shoulder, elbow, wrist.
// Plain numbers so it can be tested without three.js.

export type Vec = [number, number, number];

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec) => Math.sqrt(dot(a, a));

/**
 * Places the elbow so the upper arm (l1) and forearm (l2) reach from the shoulder
 * to the target, bending toward `hint`. A target out of reach is clamped to the
 * reach of the arm along the same line.
 */
export function solveTwoBone(shoulder: Vec, target: Vec, l1: number, l2: number, hint: Vec): { elbow: Vec; wrist: Vec } {
  const toTarget = sub(target, shoulder);
  const raw = length(toTarget);
  const dir: Vec = raw > 1e-6 ? scale(toTarget, 1 / raw) : [0, -1, 0];
  const dist = Math.min(Math.max(raw, Math.abs(l1 - l2) + 1e-4), l1 + l2 - 1e-4);
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const height = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  let bend = sub(hint, scale(dir, dot(hint, dir)));
  if (length(bend) < 1e-6) bend = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  bend = scale(bend, 1 / length(bend));
  const elbow = add(add(shoulder, scale(dir, along)), scale(bend, height));
  const wrist = add(shoulder, scale(dir, dist));
  return { elbow, wrist };
}
