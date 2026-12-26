import { Button } from "@/features/core/ui/coss/button";
import { Alert } from "@/features/core/ui/coss/alert";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import { ExtensionPairingPageLogic } from "../ui/extension-pairing-page-logic";
import { useLogic } from "@/features/core/logic/use-logic";
import { useUIContext } from "@/features/core/live/ui/context-provider";
export function ExtensionPairingPage(props: {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
}) {
  const { services, bgModules, globalLogic } = useUIContext();
  const { logic, state } = useLogic({
    LogicClass: ExtensionPairingPageLogic,
    deps: {
      auth: props.auth,
      extensionPairing: services.extensionPairing,
      bgModules,
      globalLogic,
    },
  });
  const isConnecting = state.connectState === "running";
  return (
    <main className={"min-h-screen grid p-6 bg-background text-foreground"}>
      <>
        {
          <div className={"w-full max-w-105"}>
            <>
              <span className={"text-sm"}>Memex</span>
              <h1 className={"text-sm"}>Connect browser extension</h1>
              <p className={cn("text-sm", "text-muted-foreground")}>
                Authorize the installed extension to use this Memex server.
              </p>
              {state.connectState === "success" ? (
                <Alert className={"mt-3.5"} role={"status"} variant={"success"}>
                  <>Extension connected. You can close this tab.</>
                </Alert>
              ) : (
                <Button
                  disabled={isConnecting}
                  onClick={() => void logic.connect()}
                  className={"w-full"}
                  variant={"default"}
                >
                  <>{isConnecting ? "Connecting…" : "Connect extension"}</>
                </Button>
              )}
              {state.connectError ? (
                <Alert className={"mt-3.5"} role={"alert"} variant={"error"}>
                  <>{state.connectError}</>
                </Alert>
              ) : null}
            </>
          </div>
        }
      </>
    </main>
  );
}
