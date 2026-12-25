import Icon from "@/features/core/ui/components/icon";
import { Button } from "@/features/core/ui/coss/button";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { createOverlayEnvironmentPortal } from "@/features/core/ui/components/overlay";

import { useLogic } from "@/features/core/logic/use-logic";

import type { KindleImportStatus } from "@app/common/features/books/types";

import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { KindleImportBridgeServiceInterface } from "../../services/types";
import { formatSyncTooltip } from "../sync-tooltip";
import {
  NotebookSyncButtonLogic,
  SYNC_BUTTON_CONTAINER_ID,
} from "./notebook-sync-button-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";

export interface KindleNotebookSyncButtonProps {
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "kindleImport" | "errorHandling"
  >;
  bridgeService: KindleImportBridgeServiceInterface;
  lastSyncAt?: string | null;
  marketplaceDomain?: string;
  /** The message of the last sync, when it saved only a part. */
  notice?: string | null;
  status?: KindleImportStatus;
  syncsPerDay: number;
}

export const KindleNotebookSyncButton = (
  props: KindleNotebookSyncButtonProps,
) => {
  const { logic, state } = useLogic({
    LogicClass: NotebookSyncButtonLogic,
    deps: { bgModules: props.bgModules, browserWindow: window, document },
    inputs: {
      ...props,
    },
  });
  const { shadowRoot, lastSyncAt, syncStatus, syncNotice, requestSyncError } =
    state;

  if (!shadowRoot) {
    return null;
  }

  const container = shadowRoot.getElementById(SYNC_BUTTON_CONTAINER_ID);
  if (!container) {
    return null;
  }

  const tooltipCopy = formatSyncTooltip({
    lastSyncAt: lastSyncAt ?? undefined,
    syncsPerDay: props.syncsPerDay,
  });
  const isSyncing = syncStatus === "running";

  return createOverlayEnvironmentPortal(
    <>
      <LazyTooltip
        render={<span className="inline-flex" />}
        portalContainer={shadowRoot}
        placement={"top"}
        side={"bottom"}
        content={
          <div className={cn("flex flex-col items-center gap-0.5", undefined)}>
            <div>{tooltipCopy.title}</div>
            <span className={cn(undefined, "text-muted-foreground", "text-sm")}>
              {tooltipCopy.lastSync}
            </span>
            {syncNotice ? (
              <span className="max-w-64 text-center text-sm">{syncNotice}</span>
            ) : null}
            {requestSyncError ? (
              <span className="text-destructive-foreground text-sm">
                {requestSyncError}
              </span>
            ) : null}
          </div>
        }
      >
        <Button onClick={logic.startSync} variant={"outline"} size={"sm"}>
          <Icon icon={"memexIconOnly"} />
          {isSyncing ? (
            <span className={cn("inline-flex items-center gap-1", undefined)}>
              <span>Syncing</span>
              <Spinner role={"status"} aria-label={"Loading"} />
            </span>
          ) : (
            "Sync"
          )}
        </Button>
      </LazyTooltip>
    </>,
    container,
  );
};
