import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import type { SettingsBackgroundEvent } from "@/features/settings/logic/types";
import type { AiExecutionsBackgroundEvent } from "@/features/ai-runtime/logic/types";
import type { SettingsGlobalLogicPluginDependencies } from "../ui/settings-global-plugin-types";

/** Listens to the settings changes of the current user. */
export function listenToUserSettingsChanges({
  deps,
  onSettingsChanged,
}: {
  deps: Pick<SettingsGlobalLogicPluginDependencies, "getUser" | "settings">;
  onSettingsChanged(settings: UserSettings, hasOldConnections: boolean): void;
}): () => void {
  return deps.settings.events.listen(
    async (rpcEvent: SettingsBackgroundEvent | RpcEvent) => {
      const event = (
        rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
      ) as SettingsBackgroundEvent;
      if (
        event.type === "settingsChanged" &&
        event.userId === deps.getUser()?.id
      ) {
        onSettingsChanged(event.settings, event.hasOldConnections === true);
      }
    },
  );
}

/** Listens to the changes and deletions of AI provider connections. */
export function listenToAiProviderConnectionChanges({
  deps,
  onConnectionChanged,
  onConnectionDeleted,
}: {
  deps: Pick<SettingsGlobalLogicPluginDependencies, "aiExecutions">;
  onConnectionChanged(connection: AiRuntimeConnection): void;
  onConnectionDeleted(connectionId: string): void;
}): () => void {
  return deps.aiExecutions.events.listen(
    (rpcEvent: AiExecutionsBackgroundEvent | RpcEvent) => {
      const event = (
        rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
      ) as AiExecutionsBackgroundEvent;
      if (event.type === "connectionChanged") {
        onConnectionChanged(event.connection);
      } else if (event.type === "connectionDeleted") {
        onConnectionDeleted(event.connectionId);
      }
    },
  );
}
