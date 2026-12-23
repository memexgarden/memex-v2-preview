import { Separator } from "@/features/core/ui/coss/separator";
import {
  Card,
  CardFrame,
  CardFrameHeader,
  CardFrameTitle,
  CardFrameDescription,
} from "@/features/core/ui/coss/card";
import { Field, FieldLabel } from "@/features/core/ui/coss/field";
import { Switch } from "@/features/core/ui/coss/switch";
import { Input } from "@/features/core/ui/coss/input";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "@/features/core/ui/components/responsive-select";
import type { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import type {
  SidebarModeLocalConfig,
  SidebarTriggerLocalConfig,
} from "@app/common/features/users/types";
import type { SettingsPageProps } from "./types";

type InPageSettingItem =
  SettingsPageProps["settings"]["inpageUi"][number] | undefined;
type ResponsiveOverlay = ReturnType<typeof useResponsiveOverlay>;

export function InPageSidebarSection({
  logic,
  viewLogic,
  sidebarTriggerItem,
  sidebarModeItem,
  selectOverlay0,
  selectOverlay1,
  selectOverlay2,
}: Pick<SettingsPageProps, "logic" | "viewLogic"> & {
  sidebarTriggerItem: InPageSettingItem;
  sidebarModeItem: InPageSettingItem;
  selectOverlay0: ResponsiveOverlay;
  selectOverlay1: ResponsiveOverlay;
  selectOverlay2: ResponsiveOverlay;
}) {
  const sidebarTrigger =
    sidebarTriggerItem?.localConfig as SidebarTriggerLocalConfig;
  const sidebarMode = sidebarModeItem?.localConfig as SidebarModeLocalConfig;
  return (
    <CardFrame
      render={<section />}
      id="settings-sidebar"
      tabIndex={-1}
      aria-label={"Sidebar"}
    >
      <CardFrameHeader>
        <CardFrameTitle render={<h2 />}>{"Sidebar"}</CardFrameTitle>
        <CardFrameDescription>
          {"Configure how the sidebar appears and behaves."}
        </CardFrameDescription>
      </CardFrameHeader>
      <Card>
        <Field
          className={"@container/setting-row mx-6 my-4 min-h-12 justify-center"}
          data-slot={"setting-row"}
        >
          <FieldLabel className="w-full cursor-pointer">
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-medium">
                  {"Show sidebar trigger"}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {
                  <Switch
                    checked={sidebarTriggerItem?.config?.enabled ?? false}
                    disabled={!sidebarTriggerItem?.config}
                    onCheckedChange={(enabled) =>
                      logic.setConfiguredSettingEnabled(
                        sidebarTriggerItem,
                        enabled,
                      )
                    }
                    aria-label={"Toggle sidebar"}
                  />
                }
              </div>
            </div>
          </FieldLabel>
        </Field>
        {sidebarTrigger && (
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
                  <h3 className="text-sm font-medium">{"Trigger position"}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {
                    <div
                      className={cn(
                        "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                        undefined,
                      )}
                    >
                      {
                        <>
                          <Select
                            {...selectOverlay0.rootProps}
                            {...selectOverlay0.modalProps}
                            items={[
                              {
                                label: "Top",
                                value: "top",
                              },
                              {
                                label: "Bottom",
                                value: "bottom",
                              },
                            ]}
                            value={sidebarTrigger.position}
                            onOpenChange={(open, details) =>
                              viewLogic.handleSettingsSelectOpenChange(
                                "in-page-0",
                                open,
                                details,
                                selectOverlay0.rootProps,
                              )
                            }
                            onValueChange={logic.selectSidebarTriggerPosition}
                          >
                            <SelectTrigger
                              aria-label={"Sidebar position"}
                              ref={viewLogic.getSettingsSelectElementRef(
                                "in-page-0",
                              )}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectPopup
                              {...selectOverlay0.positionProps}
                              portalProps={selectOverlay0.portalProps}
                              {...selectOverlay0.popupProps}
                              {...selectOverlay0.focusProps}
                              alignItemWithTrigger={false}
                            >
                              {[
                                {
                                  label: "Top",
                                  value: "top",
                                },
                                {
                                  label: "Bottom",
                                  value: "bottom",
                                },
                              ].map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </>
                      }
                    </div>
                  }
                </div>
              </div>
            </Field>
            <Separator />
            <Field
              className={
                "@container/setting-row mx-6 my-4 min-h-12 justify-center"
              }
              data-slot={"setting-row"}
            >
              <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">{"Trigger size"}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {
                    <div
                      className={cn(
                        "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                        undefined,
                      )}
                    >
                      {
                        <>
                          <Select
                            {...selectOverlay1.rootProps}
                            {...selectOverlay1.modalProps}
                            items={[
                              {
                                label: "Small",
                                value: "small",
                              },
                              {
                                label: "Medium",
                                value: "medium",
                              },
                              {
                                label: "Large",
                                value: "large",
                              },
                            ]}
                            value={sidebarTrigger.size ?? "medium"}
                            onOpenChange={(open, details) =>
                              viewLogic.handleSettingsSelectOpenChange(
                                "in-page-1",
                                open,
                                details,
                                selectOverlay1.rootProps,
                              )
                            }
                            onValueChange={logic.selectSidebarTriggerSize}
                          >
                            <SelectTrigger
                              aria-label={"Sidebar size"}
                              ref={viewLogic.getSettingsSelectElementRef(
                                "in-page-1",
                              )}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectPopup
                              {...selectOverlay1.positionProps}
                              portalProps={selectOverlay1.portalProps}
                              {...selectOverlay1.popupProps}
                              {...selectOverlay1.focusProps}
                              alignItemWithTrigger={false}
                            >
                              {[
                                {
                                  label: "Small",
                                  value: "small",
                                },
                                {
                                  label: "Medium",
                                  value: "medium",
                                },
                                {
                                  label: "Large",
                                  value: "large",
                                },
                              ].map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </>
                      }
                    </div>
                  }
                </div>
              </div>
            </Field>
          </>
        )}
        {sidebarMode && (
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
                  <h3 className="text-sm font-medium">{"Sidebar mode"}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {
                    <div
                      className={cn(
                        "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                        undefined,
                      )}
                    >
                      {
                        <>
                          <Select
                            {...selectOverlay2.rootProps}
                            {...selectOverlay2.modalProps}
                            items={[
                              {
                                label: "Overlay",
                                value: "overlay",
                              },
                              {
                                label: "Side-by-side",
                                value: "sideBySide",
                              },
                            ]}
                            value={sidebarMode.mode ?? "overlay"}
                            onOpenChange={(open, details) =>
                              viewLogic.handleSettingsSelectOpenChange(
                                "in-page-2",
                                open,
                                details,
                                selectOverlay2.rootProps,
                              )
                            }
                            onValueChange={logic.selectSidebarMode}
                          >
                            <SelectTrigger
                              aria-label={"Sidebar mode"}
                              ref={viewLogic.getSettingsSelectElementRef(
                                "in-page-2",
                              )}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectPopup
                              {...selectOverlay2.positionProps}
                              portalProps={selectOverlay2.portalProps}
                              {...selectOverlay2.popupProps}
                              {...selectOverlay2.focusProps}
                              alignItemWithTrigger={false}
                            >
                              {[
                                {
                                  label: "Overlay",
                                  value: "overlay",
                                },
                                {
                                  label: "Side-by-side",
                                  value: "sideBySide",
                                },
                              ].map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </>
                      }
                    </div>
                  }
                </div>
              </div>
            </Field>
            <Separator />
            <Field
              className={
                "@container/setting-row mx-6 my-4 min-h-12 justify-center"
              }
              data-slot={"setting-row"}
            >
              <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium">{"Sidebar width"}</h3>
                </div>
                <div className="flex items-center gap-2">
                  {
                    <div
                      className={cn(
                        "w-full min-w-0 @min-[32rem]/setting-row:w-58",
                        undefined,
                      )}
                    >
                      {
                        <>
                          <Input
                            type={"number"}
                            value={String(sidebarMode.sidebarWidth)}
                            className={cn("flex-1 min-w-0", undefined)}
                            onChange={(event) =>
                              logic.setSidebarWidthFromInput(event.target.value)
                            }
                            ref={undefined}
                            aria-label={"Sidebar width"}
                            size={"sm"}
                          />
                        </>
                      }
                    </div>
                  }
                </div>
              </div>
            </Field>
          </>
        )}
      </Card>
    </CardFrame>
  );
}
