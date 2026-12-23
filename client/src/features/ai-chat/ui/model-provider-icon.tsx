import { cn } from "@/features/core/ui/coss/lib/utils";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { IconKeys } from "@/features/icons/types";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import {
  getAIModelProviderIcon,
  THEME_AWARE_AI_MODEL_PROVIDER_ICON_KEYS,
} from "./model-provider-icons";

export function isThemeAwareAIModelProviderIcon(icon: IconKeys): boolean {
  return THEME_AWARE_AI_MODEL_PROVIDER_ICON_KEYS.has(icon);
}

export const ProviderIcon = (props: {
  model: Pick<AIChatSelectedModel, "id" | "provider">;
  className?: string;
}) => {
  const context = useUIContext();
  // An OpenRouter model without a vendor icon shows the greyed OpenRouter icon.
  const isOpenRouterModel =
    parseProviderRuntimeModelSelectionValue(props.model.id)?.provider ===
    "openrouter";
  const vendorIcon = getAIModelProviderIcon(props.model);
  if (!vendorIcon && !isOpenRouterModel) return null;
  const icon = vendorIcon ?? "openrouter";
  const isThemeAware = isThemeAwareAIModelProviderIcon(icon);
  // The icon resolves asynchronously; the fixed-size box keeps the label from shifting meanwhile.
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0",
        !vendorIcon && "opacity-50",
        props.className,
      )}
    >
      <ResolvedImage
        src={context.services.icons.getIconURL(icon)}
        alt=""
        className={cn("size-full", isThemeAware && "dark:invert")}
        data-theme-aware={isThemeAware ? "true" : undefined}
      />
    </span>
  );
};
