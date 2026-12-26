import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { renderMarkup } from "@/features/search/ui/result-cards/test-render-markup";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import { ProviderConnectionGate } from ".";

async function renderExpired(defaultProvider: AiRuntimeProvider) {
  const { bgModules, globalLogic, uiServices } = await setupSharedReadApp();
  return renderMarkup(
    <OverlayEnvironmentProvider anchor={document.body}>
      <ProviderConnectionGate
        mode="connection-failed"
        isDashboard
        defaultProvider={defaultProvider}
        services={uiServices}
        bgModules={bgModules}
        globalLogic={globalLogic}
        onConnected={async () => undefined}
      />
    </OverlayEnvironmentProvider>,
    {
      services: uiServices,
      bgModules,
      globalLogic,
      events: globalLogic.events,
      globalState: globalLogic.state,
      uiCapabilities: createAppUICapabilities(),
    } as unknown as ExtUIContextType,
  );
}

it.each([
  { provider: "openrouter", label: "OpenRouter", hasSubscription: false },
  { provider: "qwen", label: "Qwen", hasSubscription: false },
  { provider: "claude", label: "Claude", hasSubscription: true },
] as const)(
  "asks for the $label key when the $label connection expired",
  async ({ provider, label, hasSubscription }) => {
    const markup = await renderExpired(provider);

    expect(markup).toContain(`${label} connection expired`);
    expect(markup).toContain(`aria-label="${label} API key"`);
    expect(markup.includes("Link ")).toBe(hasSubscription);
    expect(markup.includes(`Link ${label} subscription`)).toBe(hasSubscription);
  },
  30_000,
);
