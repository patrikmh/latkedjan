import { describe, expect, it } from "vitest";
import { solveTwoBone, type Vec } from "./ik.ts";

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const round = (n: number) => Math.round(n * 1000) / 1000;

describe("two-bone arm", () => {
  it("keeps both bones at their lengths when the target is in reach", () => {
    const shoulder: Vec = [0, 1.42, -0.72];
    const target: Vec = [0, 1.07, 1.38];
    const { elbow, wrist } = solveTwoBone(shoulder, target, 1.35, 1.35, [0, 1, 0]);
    expect(round(dist(shoulder, elbow))).toBe(1.35);
    expect(round(dist(elbow, wrist))).toBe(1.35);
    expect(round(dist(wrist, target))).toBe(0);
  });

  it("bends the elbow toward the hint", () => {
    const { elbow } = solveTwoBone([0, 0, 0], [0, 0, 2], 1.35, 1.35, [0, 1, 0]);
    expect(elbow[1] > 0).toBe(true);
  });

  it("stretches straight toward a target out of reach", () => {
    const { wrist } = solveTwoBone([0, 0, 0], [0, 0, 10], 1, 1, [0, 1, 0]);
    expect(round(wrist[2])).toBe(2);
  });
});
