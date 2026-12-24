import { expect, it } from "vite-plus/test";
import { botOnceAt, previewBotSchedule } from "./schedule.logic";

it("uses the schedule timezone rather than the browser timezone for one-time input", () => {
  expect(botOnceAt("2026-12-24T09:00", "Asia/Shanghai")).toBe("2026-12-24T01:00:00.000Z");
  expect(botOnceAt("2026-11-01T01:30", "America/New_York")).toBeNull();
  expect(botOnceAt("2026-03-08T02:30", "America/New_York")).toBeNull();
});

it("does not preview a second occurrence in the repeated fall-back hour", () => {
  expect(
    previewBotSchedule(
      { type: "fixed_time", timeOfDay: "01:30" },
      "America/New_York",
      Date.parse("2026-11-01T05:45:00Z"),
    ),
  ).toBe("2026-11-02T06:30:00.000Z");
});
