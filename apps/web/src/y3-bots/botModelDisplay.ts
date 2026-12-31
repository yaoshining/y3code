import type { BotModelSelection } from "@t3tools/contracts/y3Bots";
import type { ServerProvider } from "@t3tools/contracts/server";

export function botModelLabel(
  slug: string,
  model?: { readonly name: string },
  { exact = false }: { exact?: boolean } = {},
) {
  const name = model?.name;
  if (!name || name === slug) return slug;
  return exact || slug.includes("/") ? `${name} · ${slug}` : name;
}

export function botProviderLabel(providers: readonly ServerProvider[], provider: ServerProvider) {
  const name = provider.displayName ?? provider.instanceId;
  return name !== provider.instanceId &&
    providers.some(
      (item) =>
        item.instanceId !== provider.instanceId && (item.displayName ?? item.instanceId) === name,
    )
    ? `${name} · ${provider.instanceId}`
    : name;
}

export function botRuntimeLabel(
  providers: readonly ServerProvider[],
  selection: Pick<BotModelSelection, "providerInstanceId" | "model">,
) {
  const provider = providers.find(({ instanceId }) => instanceId === selection.providerInstanceId);
  const model = provider?.models.find(({ slug }) => slug === selection.model);
  const providerLabel = provider
    ? botProviderLabel(providers, provider)
    : selection.providerInstanceId;
  return `${providerLabel} · ${botModelLabel(selection.model, model, { exact: true })}`;
}
