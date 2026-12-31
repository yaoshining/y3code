import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import {
  applyShowcaseLocalEnvironmentDisplayUrls,
  resolveShowcaseEnvironmentUpdateDisplayUrl,
} from "./showcaseEnvironmentRows";

describe("showcase environment display URLs", () => {
  const environment: ConnectedEnvironmentSummary = {
    environmentId: EnvironmentId.make("kernel-cabin"),
    environmentLabel: "Kernel Cabin",
    displayUrl: "https://actual.example/",
    isRelayManaged: false,
    isEnabled: true,
    isPinned: false,
    connectionState: "connected",
    connectionError: null,
    connectionErrorTraceId: null,
  };

  it("uses a reserved hostname for the fictional display URL only", () => {
    const [presented] = applyShowcaseLocalEnvironmentDisplayUrls([environment]);
    expect(presented).toEqual({ ...environment, displayUrl: "http://kernel-cabin.example:3773/" });
    expect(environment.displayUrl).toBe("https://actual.example/");
    expect(
      resolveShowcaseEnvironmentUpdateDisplayUrl({
        actualDisplayUrl: environment.displayUrl,
        presentedDisplayUrl: presented!.displayUrl,
        submittedDisplayUrl: presented!.displayUrl,
      }),
    ).toBe(environment.displayUrl);
  });

  it("keeps unrelated environment URLs intact", () => {
    const unrelated = { ...environment, environmentLabel: "Unknown" };
    expect(applyShowcaseLocalEnvironmentDisplayUrls([unrelated])).toEqual([unrelated]);
  });
});
