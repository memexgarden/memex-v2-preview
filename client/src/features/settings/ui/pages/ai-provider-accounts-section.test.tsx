// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { AiProviderAccountsSection } from "./ai-provider-accounts-section";
import type { SettingsPageProps } from "./types";

afterEach(cleanup);

it("shows a failed removal in the row of its account", () => {
  const connections = [
    { id: "c1", provider: "anthropic" },
    { id: "openrouter", provider: "openrouter" },
  ].map((connection) => ({
    ...connection,
    authMode: "api_key",
    status: "connected",
  }));
  const { container } = renderInApp(
    <ThemeProvider theme="light">
      <AiProviderAccountsSection
        logic={{} as SettingsPageProps["logic"]}
        viewLogic={{} as SettingsPageProps["viewLogic"]}
        state={
          {
            aiRuntimeValidatingConnections: {},
            aiConnectionErrors: { openrouter: "Could not remove the key." },
          } as unknown as SettingsPageProps["state"]
        }
        aiProviderConnections={
          connections as unknown as AiProviderConnectionSummary[]
        }
        emptyMessage={null}
        hasLoadFailed={false}
      />
    </ThemeProvider>,
  );

  const [first, second] = container.querySelectorAll<HTMLElement>(
    '[data-slot="setting-row"]',
  );
  expect(within(first).queryByRole("alert")).toBeNull();
  expect(within(second).getByRole("alert").textContent).toBe(
    "Could not remove the key.",
  );
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});
