import { Fragment } from "react";
import { Separator } from "@/features/core/ui/coss/separator";
import {
  Card,
  CardFrame,
  CardFrameHeader,
  CardFrameTitle,
  CardFrameDescription,
  CardFrameAction,
} from "@/features/core/ui/coss/card";
import { Field } from "@/features/core/ui/coss/field";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import {
  getTaskPreferenceModelSelectionValue,
  listProviderRuntimeModelOptions,
} from "@app/common/features/core/utils/ai/ai-runtime-model-catalog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "@/features/core/ui/components/responsive-select";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import {
  AI_RUNTIME_TASK_LABELS,
  SETTINGS_AI_RUNTIME_TASK_KINDS,
} from "../constants";
import { AI_RUNTIME_PROVIDER_LABELS } from "../../types";
import { RotateCwIcon } from "@/features/icons/ui";
import { ProviderModelLabel } from "./provider-model-label";
import type { SettingsPageProps } from "./types";

export function AiModelChoicesSection({
  logic,
  state,
  viewLogic,
  viewState,
  settings,
  aiProviderConnections,
}: Pick<
  SettingsPageProps,
  "logic" | "state" | "viewLogic" | "viewState" | "settings"
> & {
  aiProviderConnections: AiProviderConnectionSummary[];
}) {
  const isReadingModels = [
    state.aiRuntimeState,
    state.aiProviderConnectedState,
    state.removeAiRuntimeConnectionState,
  ].includes("running");
  const selectOverlay0 = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "ai-0",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["ai-0"] ?? null,
  });
  const chatSelectOverlay = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "chat",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["chat"] ?? null,
  });
  const auto_taggingSelectOverlay = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "auto_tagging",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["auto_tagging"] ?? null,
  });
  const content_summarySelectOverlay = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "content_summary",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["content_summary"] ?? null,
  });
  const taskSelectOverlays = {
    chat: chatSelectOverlay,
    auto_tagging: auto_taggingSelectOverlay,
    content_summary: content_summarySelectOverlay,
  };

  const hasConnectedProviderRuntimeConnection = aiProviderConnections.some(
    (connection) =>
      connection.provider !== "openrouter" && connection.status === "connected",
  );
  const providerRuntimeModelOptions = listProviderRuntimeModelOptions({
    connections: aiProviderConnections,
    cachedConnections: settings.aiChat.config.providerRuntime.connections,
  })
    .map((option) => ({
      ...option,
      label: `${AI_RUNTIME_PROVIDER_LABELS[option.provider]} · ${option.modelName}`,
    }))
    .sort((left, right) => left.label.localeCompare(right.label));
  const savedAskProvider =
    settings.aiChat.config.externalAgentLaunchPreference?.provider ?? "";
  // Only providers with a connected account are selectable; a saved
  // provider that is not connected stays shown but disabled.
  const askProviderOptions = (["codex", "claude", "grok"] as const)
    .map((provider) => ({
      label: AI_RUNTIME_PROVIDER_LABELS[provider],
      value: provider as string,
      disabled: !aiProviderConnections.some(
        (connection) =>
          connection.provider === provider && connection.status === "connected",
      ),
    }))
    .filter((option) => !option.disabled || option.value === savedAskProvider);
  return (
    <CardFrame
      render={<section />}
      id="settings-ai-runtime"
      tabIndex={-1}
      aria-label={"Model Choices"}
    >
      <CardFrameHeader>
        <CardFrameTitle render={<h2 />}>{"Model Choices"}</CardFrameTitle>
        <CardFrameDescription>
          {
            "Choose the provider for Ask and the model used for each workload. Models come from your linked provider accounts and are cached here until you refresh them."
          }
        </CardFrameDescription>

        <CardFrameAction className="items-center">
          {
            <Button
              onClick={() => {
                void logic.refreshAiRuntimeModels().catch(() => undefined);
              }}
              loading={isReadingModels}
              disabled={
                isReadingModels || !hasConnectedProviderRuntimeConnection
              }
              variant={"outline"}
              size={"sm"}
            >
              <RotateCwIcon className="shrink-0" />
              {"Refresh models"}
            </Button>
          }
        </CardFrameAction>
      </CardFrameHeader>
      <Card>
        <div className="flex flex-col">
          {state.aiRuntimeError && (
            <Field
              className={
                "@container/setting-row mx-6 my-4 min-h-12 justify-center"
              }
              data-slot={"setting-row"}
            >
              <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">
                    {
                      <span
                        className={cn("text-destructive-foreground", undefined)}
                      >
                        {<>{state.aiRuntimeError}</>}
                      </span>
                    }
                  </h3>
                </div>
              </div>
            </Field>
          )}
          {state.aiRuntimeError && <Separator />}
          <Field
            className={
              "@container/setting-row mx-6 my-4 min-h-12 justify-center"
            }
            data-slot={"setting-row"}
          >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-medium">{"Ask button"}</h3>
              </div>
              <div className="flex items-center gap-2">
                {
                  <div
                    className={cn(
                      "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                      undefined,
                    )}
                  >
                    {
                      <>
                        <Select
                          {...selectOverlay0.rootProps}
                          {...selectOverlay0.modalProps}
                          items={askProviderOptions}
                          value={
                            settings.aiChat.config.externalAgentLaunchPreference
                              ?.provider ?? null
                          }
                          disabled={isReadingModels}
                          onOpenChange={(open, details) =>
                            viewLogic.handleSettingsSelectOpenChange(
                              "ai-0",
                              open,
                              details,
                              selectOverlay0.rootProps,
                            )
                          }
                          onValueChange={logic.selectAskButtonProvider}
                        >
                          <SelectTrigger
                            aria-label={"Ask button provider"}
                            ref={viewLogic.getSettingsSelectElementRef("ai-0")}
                          >
                            <SelectValue placeholder="Select a provider" />
                          </SelectTrigger>
                          <SelectPopup
                            {...selectOverlay0.positionProps}
                            portalProps={selectOverlay0.portalProps}
                            {...selectOverlay0.popupProps}
                            {...selectOverlay0.focusProps}
                            alignItemWithTrigger={false}
                          >
                            {askProviderOptions.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                                disabled={option.disabled}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </>
                    }
                  </div>
                }
              </div>
            </div>
          </Field>
          {SETTINGS_AI_RUNTIME_TASK_KINDS.map((taskKind) => {
            const preference = state.aiRuntimePreferences[taskKind];
            const selectedModelValue = getTaskPreferenceModelSelectionValue(
              preference,
              aiProviderConnections,
            );
            const modelPlaceholder =
              providerRuntimeModelOptions.length > 0
                ? "Select a model"
                : hasConnectedProviderRuntimeConnection
                  ? "No cached models. Refresh to load."
                  : "Link a provider account to choose a model";
            return (
              <Fragment key={taskKind}>
                <Separator />
                <Field
                  className={
                    "@container/setting-row mx-6 my-4 min-h-12 justify-center"
                  }
                  data-slot={"setting-row"}
                >
                  <div className="flex w-full flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-medium">
                        {AI_RUNTIME_TASK_LABELS[taskKind]}
                      </h3>
                    </div>
                    <div className="flex min-w-0 items-center gap-2">
                      {
                        <div
                          className={cn(
                            "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                            undefined,
                          )}
                        >
                          {
                            <>
                              <Select
                                {...taskSelectOverlays[taskKind].rootProps}
                                {...taskSelectOverlays[taskKind].modalProps}
                                items={providerRuntimeModelOptions}
                                value={selectedModelValue}
                                disabled={
                                  providerRuntimeModelOptions.length === 0
                                }
                                onOpenChange={(open, details) =>
                                  viewLogic.handleSettingsSelectOpenChange(
                                    taskKind,
                                    open,
                                    details,
                                    taskSelectOverlays[taskKind].rootProps,
                                  )
                                }
                                onValueChange={(value) =>
                                  logic.selectAiRuntimeTaskModel(
                                    taskKind,
                                    value,
                                  )
                                }
                              >
                                <SelectTrigger
                                  aria-label={`${AI_RUNTIME_TASK_LABELS[taskKind]} model`}
                                  ref={viewLogic.getSettingsSelectElementRef(
                                    taskKind,
                                  )}
                                >
                                  <SelectValue>
                                    {(value) => {
                                      const selectedOption =
                                        providerRuntimeModelOptions.find(
                                          (option) => option.value === value,
                                        );
                                      return selectedOption ? (
                                        <ProviderModelLabel
                                          provider={selectedOption.provider}
                                          modelName={selectedOption.modelName}
                                        />
                                      ) : (
                                        modelPlaceholder
                                      );
                                    }}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectPopup
                                  {...taskSelectOverlays[taskKind]
                                    .positionProps}
                                  portalProps={
                                    taskSelectOverlays[taskKind].portalProps
                                  }
                                  {...taskSelectOverlays[taskKind].popupProps}
                                  {...taskSelectOverlays[taskKind].focusProps}
                                  alignItemWithTrigger={false}
                                >
                                  {providerRuntimeModelOptions.map((option) => (
                                    <SelectItem
                                      key={option.value}
                                      value={option.value}
                                    >
                                      <ProviderModelLabel
                                        provider={option.provider}
                                        modelName={option.modelName}
                                      />
                                    </SelectItem>
                                  ))}
                                </SelectPopup>
                              </Select>
                            </>
                          }
                        </div>
                      }
                    </div>
                  </div>
                </Field>
              </Fragment>
            );
          })}
        </div>
      </Card>
    </CardFrame>
  );
}
