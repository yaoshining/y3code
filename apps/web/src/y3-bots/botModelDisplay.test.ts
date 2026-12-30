import { expect, it } from "vite-plus/test";
import { botModelLabel } from "./botModelDisplay";

it("disambiguates exact routes without inferring billing from any slug", () => {
  const model = { name: "GPT-6.3 Astra" };
  for (const route of ["openai-codex", "openai", "litellm/openai", "internal"]) {
    const slug = `${route}/gpt-6.3-astra`;
    expect(botModelLabel(slug, model)).toBe(`GPT-6.3 Astra · ${slug}`);
  }
  expect(botModelLabel("gpt-6.3-astra", model, { exact: true })).toBe(
    "GPT-6.3 Astra · gpt-6.3-astra",
  );
  expect(botModelLabel("missing/saved-model")).toBe("missing/saved-model");
});
