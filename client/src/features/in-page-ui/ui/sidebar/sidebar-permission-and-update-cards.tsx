import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { XIcon } from "@/features/icons/ui";
import type { SidebarLogicDependencies } from "./logic-state";
import type { SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const SidebarPermissionRequestCard = ({
  triggerPosition,
  globalLogic,
  logic,
}: {
  triggerPosition: "top" | "bottom";
  globalLogic: SidebarLogicDependencies["globalLogic"];
  logic: SidebarLogic;
}) => (
  <div
    className={cn(
      `pointer-events-auto fixed right-2.5 bg-background border  p-4   w-70 z-10001 flex flex-col gap-2.5 ${triggerPosition === "top" ? "top-2.5" : "bottom-2.5"}`,
      undefined,
    )}
  >
    <span className={cn("pr-4", undefined)}>Step 2: Grant Permission</span>
    <div>
      To enable automatic re-injection after updates, Memex needs permission to
      access websites.
    </div>
    <div className={"flex gap-2 mt-1"}>
      <ButtonComponent
        variant="outline"
        onClick={() => globalLogic.setPermissionRequestVisible(false)}
        size={"sm"}
      >
        {"Not now"}
      </ButtonComponent>
      <ButtonComponent
        variant="default"
        onClick={() => logic.grantAutoUpdatePermission()}
        size={"sm"}
      >
        {"Grant Permission"}
      </ButtonComponent>
    </div>
  </div>
);

export const SidebarUpdateNotice = ({
  triggerPosition,
  updateVersion,
  viewLogic,
  logic,
}: {
  triggerPosition: "top" | "bottom";
  updateVersion: string;
  viewLogic: SidebarViewPlugin;
  logic: SidebarLogic;
}) => (
  <div
    className={cn(
      `pointer-events-auto fixed right-2.5 bg-background border  p-4   w-70 z-10001 flex flex-col gap-2.5 ${triggerPosition === "top" ? "top-2.5" : "bottom-2.5"}`,
      undefined,
    )}
  >
    <ButtonComponent
      size="icon-sm"
      variant="ghost"
      aria-label="Close update notice"
      onClick={() => viewLogic.dismissUpdateVersion(updateVersion)}
      className={cn("absolute top-2 right-2 size-7", undefined)}
    >
      <XIcon />
    </ButtonComponent>
    <span className={cn("pr-4", undefined)}>
      Memex updated to v{updateVersion}
    </span>
    <div>To use it you have to reload this tab, or enable auto-update.</div>
    <div className={"flex gap-2 mt-1"}>
      <ButtonComponent
        variant="outline"
        onClick={() => window.location.reload()}
        size={"sm"}
      >
        {"Reload"}
      </ButtonComponent>
      <ButtonComponent
        variant="default"
        onClick={() => void logic.enableAutoMode()}
        size={"sm"}
      >
        {"Enable Auto Mode"}
      </ButtonComponent>
    </div>
  </div>
);
