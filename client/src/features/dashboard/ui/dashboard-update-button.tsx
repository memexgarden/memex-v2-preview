import { useLogic } from "@/features/core/logic/use-logic";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import { DashboardUpdateLogic } from "./dashboard-update-logic";

export function DashboardUpdateButton(props: {
  errorHandling: ErrorHandlingBackgroundRemoteInterface;
  whenReady?: () => Promise<void>;
}) {
  const { dashboard } = useUICapabilities();
  const { logic, state } = useLogic({
    LogicClass: DashboardUpdateLogic,
    deps: {
      errorHandling: props.errorHandling,
      services: { appUpdate: dashboard.services.appUpdate },
    },
    inputs: { whenReady: props.whenReady },
  });
  if (!state.isUpdateAvailable) {
    return null;
  }
  return (
    <GlassButton
      size="sm"
      loading={state.updateState === "running"}
      onClick={() => void logic.update()}
    >
      {state.updateState === "error"
        ? "Update failed. Retry"
        : "Update available"}
    </GlassButton>
  );
}
