import { expect, it } from "vite-plus/test";

import { authorizedClientLabel, linkedClientMachineLabel } from "./peerClientLabel.ts";

it("renders branded machine links without changing unrecognized or custom client labels", () => {
  const label = "T3 Code · Laptop";
  expect(
    authorizedClientLabel({ subject: "mcp-client", client: { label, deviceType: "bot" } }),
  ).toBe("Y3 Code · Laptop");
  expect(authorizedClientLabel({ subject: "owner", client: { label, deviceType: "bot" } })).toBe(
    label,
  );
  expect(
    authorizedClientLabel({ subject: "mcp-client", client: { label, deviceType: "desktop" } }),
  ).toBe(label);
  expect(
    authorizedClientLabel({
      subject: "mcp-client",
      client: { label: "Custom client", deviceType: "bot" },
    }),
  ).toBe("Custom client");
});

it.each(["T3 Code · Laptop", "Y3 Code · Laptop"])("understands the link label %s", (label) => {
  expect(linkedClientMachineLabel(label)).toBe("Laptop");
});
