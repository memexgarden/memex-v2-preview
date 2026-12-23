import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Tabs, TabsList, TabsTab } from "@/features/core/ui/coss/tabs";
import { StarIcon, TriangleAlertIcon } from "@/features/icons/ui";
import { ProviderIcon } from "./model-provider-icon";
import { AI_CHAT_MODEL_PICKER_FAVORITES_ID } from "./model-selection";
import type { AIChatModelPickerProvider } from "../types";

/** The rail of the picker: favourites first, then one tab for each provider. */
export const ModelPickerProviderRail = ({
  providers,
  showsFavorites,
  activeRailId,
  onValueChange,
}: {
  providers: AIChatModelPickerProvider[];
  showsFavorites: boolean;
  activeRailId: string;
  onValueChange: (value: unknown) => void;
}) => (
  <Tabs
    orientation="vertical"
    value={activeRailId}
    onValueChange={onValueChange}
  >
    <TabsList
      variant="underline"
      aria-label="Model providers"
      className="w-11 justify-start"
    >
      {showsFavorites ? (
        <LazyTooltip
          content="Favourites"
          placement="right"
          render={
            <TabsTab
              value={AI_CHAT_MODEL_PICKER_FAVORITES_ID}
              aria-label="Favourites"
              className="grow-0 justify-center"
            />
          }
        >
          <StarIcon className="size-4.5" />
        </LazyTooltip>
      ) : null}
      {providers.map((provider) => (
        <LazyTooltip
          key={provider.id}
          content={provider.warning ?? provider.label}
          placement="right"
          render={
            <TabsTab
              value={provider.id}
              aria-label={
                provider.warning
                  ? `${provider.label}: ${provider.warning}`
                  : provider.label
              }
              className="relative grow-0 justify-center"
            />
          }
        >
          <ProviderIcon
            model={{
              id: provider.id,
              provider: provider.modelProvider ?? provider.id,
            }}
          />
          {provider.warning ? (
            <TriangleAlertIcon
              aria-hidden
              className="absolute -right-1 -top-1 size-3 text-warning"
            />
          ) : null}
        </LazyTooltip>
      ))}
    </TabsList>
  </Tabs>
);
