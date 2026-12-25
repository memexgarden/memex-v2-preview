import {
  Card,
  CardFrame,
  CardFrameHeader,
  CardFrameTitle,
} from "@/features/core/ui/coss/card";
import { Field } from "@/features/core/ui/coss/field";
import { SettingsPageProps } from "./types";
import { Textarea } from "@/features/core/ui/coss/textarea";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { isOpenRouterKeyStatusConnection } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { getLinkedAccountsLoadState } from "../../utils/settings-load-state";
import { AiModelChoicesSection } from "./ai-model-choices-section";
import { AiProviderAccountsSection } from "./ai-provider-accounts-section";

export function AiPage({
  context,
  logic,
  state,
  viewLogic,
  viewState,
  settings,
}: SettingsPageProps) {
  const settingsPluginState = useLogicState(
    context.globalLogic.plugins.settings,
  );
  // The plugin keeps the settings of the previous account until a new load.
  const { user } = useLogicState(context.globalLogic);
  const storedSettings = context.globalLogic.plugins.settings.getSettingsOf(
    user?.id,
    settingsPluginState,
  );
  // The saved OpenRouter key is listed once, through its key-status entry;
  // its chat runtime connection follows that key and is not managed here.
  const aiProviderConnections = (
    storedSettings?.aiChat.config.aiProviderConnections ?? []
  ).filter(
    (connection) =>
      connection.provider !== "openrouter" ||
      isOpenRouterKeyStatusConnection(connection),
  );
  const loadState = getLinkedAccountsLoadState({
    hasAccountSettings: !!storedSettings,
    pluginState: settingsPluginState,
  });
  const emptyMessage =
    loadState === "running"
      ? "Loading linked accounts…"
      : loadState === "error"
        ? "Could not load linked accounts."
        : loadState === "success"
          ? "No linked accounts yet."
          : null;
  return (
    <>
      <AiProviderAccountsSection
        logic={logic}
        state={state}
        viewLogic={viewLogic}
        aiProviderConnections={aiProviderConnections}
        emptyMessage={emptyMessage}
        hasLoadFailed={loadState === "error"}
      />

      <AiModelChoicesSection
        logic={logic}
        state={state}
        viewLogic={viewLogic}
        viewState={viewState}
        settings={settings}
        aiProviderConnections={aiProviderConnections}
      />

      <CardFrame
        render={<section />}
        id="settings-master-prompt"
        tabIndex={-1}
        aria-label={"Master prompt"}
      >
        <CardFrameHeader>
          <CardFrameTitle render={<h2 />}>{"Master prompt"}</CardFrameTitle>
        </CardFrameHeader>
        <Card>
          <div className="flex flex-col">
            <Field
              className={
                "@container/setting-row mx-6 my-4 min-h-12 justify-center"
              }
              data-slot={"setting-row"}
            >
              <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">
                    {"Instructions for every chat"}
                  </h3>
                  <div className="text-sm text-muted-foreground">
                    {
                      "Injected at runtime after the Memex system prompt and before your thread messages. This is not saved in the chat thread."
                    }
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {
                    <Button
                      onClick={() =>
                        void logic.setAIChatMasterPrompt(viewState.masterPrompt)
                      }
                      disabled={state.updateMasterPromptState === "running"}
                      variant={"outline"}
                      size={"sm"}
                    >
                      {settings.aiChat.config.masterPrompt
                        ? "Update prompt"
                        : "Save prompt"}
                    </Button>
                  }
                </div>
              </div>
              <Textarea
                value={viewState.masterPrompt}
                placeholder={"Add reusable instructions for every AI chat run."}
                rows={6}
                className={cn("mt-1 min-h-32", undefined)}
                onChange={(event) =>
                  viewLogic.setMasterPrompt(event.target.value)
                }
                ref={undefined}
                aria-label={"Master prompt"}
              />
            </Field>
          </div>
        </Card>
      </CardFrame>
    </>
  );
}
