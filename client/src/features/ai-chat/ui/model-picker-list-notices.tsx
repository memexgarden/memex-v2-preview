import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@/features/core/ui/coss/alert";
import { AutocompleteEmpty } from "@/features/core/ui/coss/autocomplete";
import { Button } from "@/features/core/ui/coss/button";
import { TriangleAlertIcon } from "@/features/icons/ui";
import type { AIChatModelSelectorDropdownLogic } from "./ai-chat-model-selector-dropdown-logic";
import { AI_CHAT_MODEL_PICKER_FAVORITES_ID } from "./model-selection";

/** The warnings, the empty state and the provider prompt above the model list. */
export const ModelPickerListNotices = ({
  logic,
  query,
  activeRailId,
  activeWarning,
  modelLoadError,
  canReconnectProvider,
  canRequestModelAccessSetup,
  hasNoModels,
}: {
  logic: AIChatModelSelectorDropdownLogic;
  query: string;
  activeRailId: string;
  activeWarning: string | null;
  modelLoadError: string | null | undefined;
  canReconnectProvider: boolean;
  canRequestModelAccessSetup: boolean;
  hasNoModels: boolean;
}) => (
  <>
    {activeWarning && !query.trim() ? (
      <Alert variant="warning" className="mx-2 w-auto">
        <TriangleAlertIcon />
        <AlertDescription>{activeWarning}</AlertDescription>
        {canReconnectProvider ? (
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              onClick={logic.reconnectProvider}
            >
              Reconnect
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
    ) : null}
    {modelLoadError ? (
      <Alert variant="warning" className="mx-2 w-auto">
        <AlertDescription>{modelLoadError}</AlertDescription>
      </Alert>
    ) : null}
    <AutocompleteEmpty>
      {activeRailId === AI_CHAT_MODEL_PICKER_FAVORITES_ID && !query.trim()
        ? "Star a model to add it to your favourites."
        : "No models found"}
    </AutocompleteEmpty>
    {canRequestModelAccessSetup && hasNoModels ? (
      <Alert variant="warning" className="mx-2 w-auto">
        <AlertDescription>
          Connect a provider account to use its models.
        </AlertDescription>
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            onClick={logic.requestModelAccessSetup}
          >
            Connect provider
          </Button>
        </AlertAction>
      </Alert>
    ) : null}
  </>
);
