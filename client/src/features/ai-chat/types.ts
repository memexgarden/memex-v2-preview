import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  AIChatSelectedModel,
  OpenRouterApiKeyStatus,
} from "@app/common/features/ai-chat/types";

export type AIChatComposerEvent = {
  type: "openRouterKeyManagerOpened";
  editorId: string;
};

/** A provider entry of the model picker's rail. */
export interface AIChatModelPickerProvider {
  id: string;
  label: string;
  /** The model provider id whose icon the rail shows. */
  modelProvider?: AIChatSelectedModel["provider"];
  /** Why an account of this provider needs reconnecting, if one does. */
  warning?: string | null;
}

/** The chat's model lists and favourites, for other pickers such as templates. */
export interface AIChatModelPickerSource {
  /** The rail's provider entries; favourites come first when given. */
  providers: AIChatModelPickerProvider[];
  /** Each provider's models; a model's id is its selection value. */
  modelsByProvider: Record<string, AIChatSelectedModel[]>;
  /** Favourite model values in order; absent hides favourites. */
  favoriteModelIds?: string[];
  onToggleFavoriteModel?: (value: string) => void;
  /** Refreshes the model lists of a rail entry (favourites: all). */
  onRefreshModels?: (railId: string) => void | Promise<void>;
  isRefreshingModels?: boolean;
  modelLoadError?: string | null;
  onReconnectProvider?: (providerId: string) => void;
  /** Loads the model lists when a picker opens. */
  onOpen?: () => void;
}

export interface ProviderConnectionGateProps extends Pick<
  ExtUIContextType,
  "bgModules" | "globalLogic" | "services"
> {
  isDashboard: boolean;
  /** `dialog` drops the header block (the dialog supplies it) and the page's vertical centring. */
  layout?: "page" | "dialog";
  title?: string;
  subtitle?: string;
  mode?: "connection-required" | "connection-failed";
  defaultProvider?: AiRuntimeProvider;
  onAddCredits?: () => void;
  onConnected: (
    openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
  ) => Promise<void>;
}

export type ProviderConnectionOverlayProps = ProviderConnectionGateProps & {
  onClose: () => void;
};

/** A model name without the provider before the colon. */
export function formatAIChatModelNameWithoutProviderPrefix(
  name: string,
): string {
  const trimmedName = name.trim();
  const separatorIndex = trimmedName.indexOf(": ");

  return separatorIndex >= 0
    ? trimmedName.slice(separatorIndex + 2)
    : trimmedName;
}
