import { Fragment } from "react";
import { Separator } from "@/features/core/ui/coss/separator";
import {
  Card,
  CardFrame,
  CardFrameHeader,
  CardFrameTitle,
  CardFrameDescription,
} from "@/features/core/ui/coss/card";
import { Field, FieldLabel } from "@/features/core/ui/coss/field";
import { SettingsPageProps } from "./types";
import { Switch } from "@/features/core/ui/coss/switch";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { PageEntity } from "@app/common/features/page-interactions/types";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import { BlocklistRow } from "./blocklist-row";
import { getInPageBlocklistItems } from "./in-page-blocklist-items";
import { InPageSidebarSection } from "./in-page-sidebar-section";
export function InPagePage({
  context,
  logic,
  settings,
  viewLogic,
  viewState,
  isPhoneApp,
}: SettingsPageProps) {
  const selectOverlay0 = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "in-page-0",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["in-page-0"] ?? null,
  });
  const selectOverlay1 = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "in-page-1",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["in-page-1"] ?? null,
  });
  const selectOverlay2 = useResponsiveOverlay({
    kind: "select",
    isOpen: viewState.openSettingsSelect === "in-page-2",
    onClose: () => viewLogic.setOpenSettingsSelect(null),
    targetRef: viewState.settingsSelectElements["in-page-2"] ?? null,
  });

  const sidebarTriggerItem = settings.inpageUi.find(
    (item) => item.id === "sidebarTrigger",
  );
  const sidebarModeItem = settings.inpageUi.find(
    (item) => item.id === "sidebarMode",
  );
  const highlightTooltipItem = settings.inpageUi.find(
    (item) => item.id === "highlightTooltip",
  );
  const otherItems = settings.inpageUi.filter(
    (item) => item.id !== "sidebarTrigger" && item.id !== "sidebarMode",
  );
  const createHighlightAction = settings.shortcuts.actions.find(
    (action) => action.id === "createHighlight",
  );
  const globalState = useLogicState(context.globalLogic);
  const currentContentEntityUrl = (
    resolveCurrentContentEntity(globalState) as PageEntity | undefined
  )?.url;
  const isTouchDevice = globalState.deviceInfo?.isTouchDevice === true;
  const currentUrl =
    currentContentEntityUrl ??
    (typeof window !== "undefined" ? window.location.href : undefined);
  const blocklistItems = getInPageBlocklistItems({
    settings,
    sidebarTriggerItem,
    highlightTooltipItem,
    isPhoneApp,
  });
  return (
    <>
      {!isPhoneApp && (sidebarTriggerItem || sidebarModeItem) && (
        <InPageSidebarSection
          logic={logic}
          viewLogic={viewLogic}
          sidebarTriggerItem={sidebarTriggerItem}
          sidebarModeItem={sidebarModeItem}
          selectOverlay0={selectOverlay0}
          selectOverlay1={selectOverlay1}
          selectOverlay2={selectOverlay2}
        />
      )}
      {otherItems.length > 0 && (
        <CardFrame render={<section />} aria-label={"In-page controls"}>
          <CardFrameHeader>
            <CardFrameTitle render={<h2 />}>
              {"In-page controls"}
            </CardFrameTitle>
          </CardFrameHeader>
          <Card>
            {otherItems.map((item, index) => (
              <Fragment key={item.id}>
                {index > 0 && <Separator />}
                <div
                  id={`settings-inpage-${item.id}`}
                  tabIndex={-1}
                  className="flow-root"
                >
                  <Field
                    className={
                      "@container/setting-row mx-6 my-4 min-h-12 justify-center"
                    }
                    data-slot={"setting-row"}
                  >
                    <FieldLabel className="w-full cursor-pointer">
                      <div className="flex w-full flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-medium">{item.label}</h3>
                          <div className="text-sm font-normal text-muted-foreground">
                            {item.description}
                          </div>
                          <div className="text-sm font-normal text-muted-foreground">
                            {item.id === "highlightTooltip" &&
                            createHighlightAction &&
                            !isPhoneApp ? (
                              <div
                                className={cn(
                                  "inline-flex items-center gap-2",
                                  undefined,
                                )}
                              >
                                {
                                  <>
                                    <span>Toggle with no text selected</span>
                                    <KeyDisplay
                                      keys={
                                        createHighlightAction.config.shortcut
                                      }
                                    />
                                  </>
                                }
                              </div>
                            ) : undefined}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {item.config ? (
                            <Switch
                              checked={item.config.enabled}
                              onCheckedChange={(enabled) => {
                                logic.setSettingEnabled(item.id, enabled);
                              }}
                              aria-label={`Toggle ${item.label}`}
                            />
                          ) : undefined}
                        </div>
                      </div>
                    </FieldLabel>
                  </Field>
                </div>
              </Fragment>
            ))}
          </Card>
        </CardFrame>
      )}
      <CardFrame
        render={<section />}
        id="settings-blocklist"
        tabIndex={-1}
        aria-label={"Blocklist"}
      >
        <CardFrameHeader>
          <CardFrameTitle render={<h2 />}>{"Blocklist"}</CardFrameTitle>
          <CardFrameDescription>
            {"Manage blocked websites."}
          </CardFrameDescription>
        </CardFrameHeader>
        <Card>
          {blocklistItems.map((item, index) => (
            <Fragment key={item.id}>
              {index > 0 && <Separator />}
              <BlocklistRow
                label={item.label}
                initialValue={item.blocklist}
                currentUrl={currentUrl}
                shouldAlwaysShowQuickAddButtons={isTouchDevice}
                onSave={(value) => {
                  void logic.saveBlocklist(item.id, value);
                }}
              />
            </Fragment>
          ))}
        </Card>
      </CardFrame>
    </>
  );
}
