import type { FC } from "react";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import { ProviderConnectionGate } from "./provider-connection-gate";
import { useUIContext } from "@/features/core/live/ui/context-provider";

export interface AIProviderConnectionRequiredOverlayProps {
  provider?: AiRuntimeProvider;
  mode?: "connection-required" | "connection-failed";
  title?: string;
  subtitle?: string;
  /** Runs after the overlay closes on a successful connection. */
  onConnected?: () => void;
}

export const AIProviderConnectionRequiredOverlay: FC<
  AIProviderConnectionRequiredOverlayProps
> = ({
  provider,
  mode = "connection-required",
  title,
  subtitle,
  onConnected,
}) => {
  const { bgModules, globalLogic, services } = useUIContext();

  return (
    <ProviderConnectionGate
      bgModules={bgModules}
      globalLogic={globalLogic}
      services={services}
      isDashboard
      mode={mode}
      defaultProvider={provider}
      title={
        mode === "connection-required"
          ? (title ?? "Connect your AI to continue")
          : undefined
      }
      subtitle={
        mode === "connection-required"
          ? (subtitle ??
            "Add an API key or connect a provider subscription, then try again.")
          : undefined
      }
      onConnected={async () => {
        globalLogic.hideFullScreenOverlay();
        onConnected?.();
      }}
    />
  );
};
