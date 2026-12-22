import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";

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
