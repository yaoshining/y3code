import { describe, expect, it } from "vite-plus/test";
import { unprojectHarmonyScreen } from "./harmonyScreenGeometry";

const project = (x: number, y: number) => ({
  x: (400 * x + 35 * y + 60) / (1 + 0.24 * x - 0.12 * y),
  y: (30 * x + 225 * y + 40) / (1 + 0.24 * x - 0.12 * y),
});

describe("HarmonyOS pointer coordinates", () => {
  it.each([
    [0, 0],
    [1, 1],
    [0.27, 0.71],
    [1.1, -0.13],
  ])("maps viewport coordinates to the perspective-correct screen point (%s, %s)", (x, y) => {
    const point = unprojectHarmonyScreen(project(x, y), [
      project(0, 0),
      project(1, 0),
      project(1, 1),
      project(0, 1),
    ]);
    expect(point?.x).toBeCloseTo(x, 8);
    expect(point?.y).toBeCloseTo(y, 8);
  });
});
