import { forwardRef } from "react";
import type { SettingsComponentHandle } from "@/features/settings/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import { DashboardSettingsOverlayBodyLogic } from "./dashboard-settings-overlay-body-logic";

export const DashboardSettingsOverlayBody = forwardRef<
  SettingsComponentHandle,
  {
    searchQuery?: string;
    initialRoute?: "main" | "billing";
    isInSheet?: boolean;
    onClose?: () => void;
  }
>(function DashboardSettingsOverlayBody(
  props: {
    searchQuery?: string;
    initialRoute?: "main" | "billing";
    isInSheet?: boolean;
    onClose?: () => void;
  },
  ref,
) {
  const uiContext = useUIContext();
  const { SettingsComponent } = uiContext.uiCapabilities.dashboard;
  useLogic({
    LogicClass: DashboardSettingsOverlayBodyLogic,
    deps: {
      services: { logger: uiContext.services.logger },
      events: uiContext.events,
      settingsLogic: uiContext.globalLogic.plugins.settings,
    },
    inputs: { searchQuery: props.searchQuery },
  });
  return (
    <SettingsComponent
      ref={ref}
      {...uiContext}
      hideTitle
      initialSearchQuery={props.searchQuery}
      initialRoute={props.initialRoute}
      isInSheet={props.isInSheet}
      onClose={props.onClose}
    />
  );
});
