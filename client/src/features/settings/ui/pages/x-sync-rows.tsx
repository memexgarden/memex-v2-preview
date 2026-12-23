import { Fragment } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { Field } from "@/features/core/ui/coss/field";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Separator } from "@/features/core/ui/coss/separator";
import {
  X_SYNC_IMPORT_FEEDS,
  type XSyncImportFeed,
} from "@app/common/features/x-sync/types";
import { X_SYNC_IMPORT_FEED_LABELS } from "../constants";
import type { SettingsPageProps } from "./types";

export function XSyncRows({
  logic,
  state,
}: Pick<SettingsPageProps, "logic" | "state">) {
  const status = state.xSyncStatus;
  const estimate = state.xSyncEstimate;
  const running = state.xSyncState === "running";
  const isOff = status?.connected === true && !status.enabled;
  const importStates = Object.entries(status?.importState ?? {});
  const error = state.xSyncError ?? status?.lastErrorMessage;
  return (
    <>
      <Separator />
      <Field
        className={"@container/setting-row mx-6 my-4 min-h-12 justify-center"}
        data-slot={"setting-row"}
      >
        <div className="flex w-full flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="text-sm font-medium">{"X sync"}</h3>
            <div className="text-sm text-muted-foreground">
              {isOff
                ? `X sync for @${status.xUsername} is off. Reconnect X to turn it on again.`
                : status?.connected
                  ? `Connected as @${status.xUsername}${status.authMode === "own_keys" ? " with your own X keys." : "."}`
                  : "Connect X to save new bookmarks, likes, retweets and your own posts automatically. Only items from after you connect are saved. Importing your history needs your own X keys."}
            </div>
            <div className="text-sm text-muted-foreground">
              {error ? (
                <span className={cn("text-destructive-foreground", undefined)}>
                  {<>{error}</>}
                </span>
              ) : undefined}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {
              <>
                {isOff ? (
                  <Button
                    onClick={() =>
                      void (status.authMode === "own_keys"
                        ? logic.connectXSyncWithOwnKeys()
                        : logic.connectXSync())
                    }
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Reconnect X"}
                  </Button>
                ) : null}
                {status?.connected ? (
                  <Button
                    onClick={() => void logic.disconnectXSync()}
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Disconnect X"}
                  </Button>
                ) : (
                  <Button
                    onClick={() => void logic.connectXSync()}
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Connect X"}
                  </Button>
                )}
                {status?.authMode !== "own_keys" ? (
                  <Button
                    onClick={() => void logic.connectXSyncWithOwnKeys()}
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Use my own X keys"}
                  </Button>
                ) : null}
                {status?.canImport ? (
                  <Button
                    onClick={() => void logic.loadXSyncImportEstimate()}
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Estimate history import"}
                  </Button>
                ) : null}
              </>
            }
          </div>
        </div>
      </Field>
      {status?.canImport && estimate ? (
        <>
          <Separator />
          <Field
            className={
              "@container/setting-row mx-6 my-4 min-h-12 justify-center"
            }
            data-slot={"setting-row"}
          >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-medium">{"History import"}</h3>
                <div className="text-sm text-muted-foreground">
                  {
                    <>
                      {estimate.items.map((item) => (
                        <span key={item.feed}>
                          {X_SYNC_IMPORT_FEED_LABELS[item.feed]}:{" "}
                          {item.isUpperLimit ? "up to " : ""}
                          {item.count.toLocaleString()} items, up to $
                          {item.xCostUsd.toFixed(2)} on your X bill and{" "}
                          {item.memexCredits.toLocaleString()} credits
                          <br />
                        </span>
                      ))}
                      These are maximums. Items already in your library cost no
                      credits. Video transcripts are charged on top.
                    </>
                  }
                </div>
              </div>
              <div className="flex items-center gap-2">
                {
                  <Button
                    onClick={() =>
                      void logic.startXSyncImport([...X_SYNC_IMPORT_FEEDS])
                    }
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                  >
                    {"Start import"}
                  </Button>
                }
              </div>
            </div>
          </Field>
        </>
      ) : null}
      {importStates.map(([feed, importState]) => (
        <Fragment key={feed}>
          <Separator />
          <Field
            className={
              "@container/setting-row mx-6 my-4 min-h-12 justify-center"
            }
            data-slot={"setting-row"}
          >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-medium">
                  {X_SYNC_IMPORT_FEED_LABELS[feed as XSyncImportFeed]}
                </h3>
                <div className="text-sm text-muted-foreground">{`${importState.status}, ${importState.processedCount.toLocaleString()} items${importState.errorMessage ? ` (${importState.errorMessage})` : ""}`}</div>
              </div>
              {status?.canImport && importState.status === "failed" ? (
                <div className="flex items-center gap-2">
                  <Button
                    onClick={() =>
                      void logic.startXSyncImport([feed as XSyncImportFeed])
                    }
                    disabled={running}
                    variant={"outline"}
                    size={"sm"}
                    aria-label={`Continue import: ${X_SYNC_IMPORT_FEED_LABELS[feed as XSyncImportFeed]}`}
                  >
                    {"Continue import"}
                  </Button>
                </div>
              ) : null}
            </div>
          </Field>
        </Fragment>
      ))}
    </>
  );
}
