import type { AiRuntimeProvider } from "@app/common/features/ai-runtime";
import { cn } from "@/features/core/ui/coss/lib/utils";
import Icon from "@/features/icons/icon";
import { AI_RUNTIME_PROVIDER_COLOR_ICONS } from "../constants";
import { AI_RUNTIME_PROVIDER_LABELS } from "../../types";

export function ProviderModelLabel({
  provider,
  modelName,
}: {
  provider: AiRuntimeProvider;
  modelName: string;
}) {
  const { icon, invertInDark } = AI_RUNTIME_PROVIDER_COLOR_ICONS[provider];
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Icon
        icon={icon}
        originalImage
        size={16}
        className={cn(invertInDark && "dark:invert")}
      />
      <span className="sr-only">{AI_RUNTIME_PROVIDER_LABELS[provider]} </span>
      <span className="truncate">{modelName}</span>
    </span>
  );
}
