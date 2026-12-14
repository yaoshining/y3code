import { describe, expect, it } from "vite-plus/test";

import { resolveDefaultY3Home } from "./y3Home.ts";

describe("Y3 production home", () => {
  for (const [home, separator] of [
    ["/home/test", "/"],
    ["C:\\Users\\test", "\\"],
  ] as const) {
    it(`chooses the default for ${home} without moving legacy data`, () => {
      const join = (...parts: string[]) => parts.join(separator);
      const branded = join(home, ".y3code");
      const legacy = join(home, ".t3");
      const choose = (...existing: string[]) =>
        resolveDefaultY3Home(home, join, (path) => existing.includes(path));

      expect(choose()).toBe(branded);
      expect(choose(legacy, join(legacy, "runtime"))).toBe(branded);
      expect(choose(join(legacy, "userdata"))).toBe(legacy);
      expect(choose(join(legacy, "scratch"))).toBe(legacy);
      expect(choose(branded, join(legacy, "userdata"))).toBe(branded);
    });
  }
});
