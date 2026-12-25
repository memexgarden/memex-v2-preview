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
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@/features/core/ui/coss/alert";
import { Field, FieldError } from "@/features/core/ui/coss/field";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import Icon from "@/features/core/ui/components/icon";
import { CircleXIcon } from "@/features/icons/ui";
import { AI_RUNTIME_PROVIDER_ICONS } from "../constants";
import { AI_RUNTIME_PROVIDER_LABELS } from "../../types";
import type { SettingsPageProps } from "./types";

function formatConnectionStatus(authMode: string, status: string): string {
  const mode = authMode === "subscription" ? "Subscription" : "API key";
  const label = status === "connected" ? "active" : status.replace(/_/g, " ");
  return `${mode} ${label}`;
}
export function AiProviderAccountsSection({
  logic,
  state,
  viewLogic,
  aiProviderConnections,
  emptyMessage,
  hasLoadFailed,
}: Pick<SettingsPageProps, "logic" | "state" | "viewLogic"> & {
  aiProviderConnections: AiProviderConnectionSummary[];
  emptyMessage: string | null;
  hasLoadFailed: boolean;
}) {
  return (
    <CardFrame
      render={<section />}
      id="settings-ai-accounts"
      tabIndex={-1}
      aria-label={"Your AI subscriptions and API keys"}
    >
      <CardFrameHeader>
        <CardFrameTitle render={<h2 />}>
          {"Your AI subscriptions and API keys"}
        </CardFrameTitle>
        <CardFrameDescription>
          {
            "Run agent work through your own ChatGPT, Claude, Grok, Muse Code, Kimi, Qwen, or OpenRouter account. Each chat stays pinned to the connection it started with."
          }
        </CardFrameDescription>

        <CardFrameAction className="items-center">
          {
            <Button
              onClick={() => logic.openAiProviderConnection()}
              variant={"outline"}
              size={"sm"}
            >
              {"Add new"}
            </Button>
          }
        </CardFrameAction>
      </CardFrameHeader>
      <Card>
        <div className="flex flex-col">
          {aiProviderConnections.map((connection, index) => {
            const isValidating =
              state.aiRuntimeValidatingConnections[connection.id] === true;
            const error = state.aiConnectionErrors[connection.id];
            return (
              <Fragment key={connection.id}>
                {index > 0 && <Separator />}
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
                            className={cn(
                              "flex items-center gap-2 min-w-0",
                              undefined,
                            )}
                          >
                            {
                              <>
                                <Icon
                                  icon={
                                    AI_RUNTIME_PROVIDER_ICONS[
                                      connection.provider
                                    ]
                                  }
                                />
                                {
                                  AI_RUNTIME_PROVIDER_LABELS[
                                    connection.provider
                                  ]
                                }
                              </>
                            }
                          </span>
                        }
                      </h3>
                      <div className="text-sm text-muted-foreground">
                        {formatConnectionStatus(
                          connection.authMode,
                          connection.status,
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {
                        <>
                          {connection.provider !== "openrouter" && (
                            <Button
                              onClick={() =>
                                void logic.validateAiRuntimeConnection(
                                  connection.id,
                                )
                              }
                              loading={isValidating}
                              disabled={isValidating}
                              variant={"outline"}
                              size={"sm"}
                            >
                              {"Validate"}
                            </Button>
                          )}
                          <Button
                            onClick={() =>
                              viewLogic.removeAiProviderConnection(connection)
                            }
                            variant={"outline"}
                            size={"sm"}
                          >
                            {"Remove"}
                          </Button>
                        </>
                      }
                    </div>
                  </div>
                  {error && (
                    <FieldError match role="alert">
                      {error}
                    </FieldError>
                  )}
                </Field>
              </Fragment>
            );
          })}
          {aiProviderConnections.length === 0 &&
            emptyMessage &&
            (hasLoadFailed ? (
              <Alert variant="error" className="mx-6 my-4 w-auto">
                <CircleXIcon aria-hidden="true" />
                <AlertDescription>{emptyMessage}</AlertDescription>
                <AlertAction>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label="Try again: load the linked accounts"
                    onClick={logic.retryLoad}
                  >
                    Try again
                  </Button>
                </AlertAction>
              </Alert>
            ) : (
              <Field
                className={
                  "@container/setting-row mx-6 my-4 min-h-12 justify-center"
                }
                data-slot={"setting-row"}
              >
                <h3 className="text-sm font-medium">{emptyMessage}</h3>
              </Field>
            ))}
        </div>
      </Card>
    </CardFrame>
  );
}
