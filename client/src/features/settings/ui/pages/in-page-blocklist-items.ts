import type { SettingsPageProps } from "./types";

type Settings = SettingsPageProps["settings"];
type InPageSettingItem = Settings["inpageUi"][number];

export function getInPageBlocklistItems(params: {
  settings: Settings;
  sidebarTriggerItem: InPageSettingItem | undefined;
  highlightTooltipItem: InPageSettingItem | undefined;
  isPhoneApp: boolean;
}) {
  const { settings, sidebarTriggerItem, highlightTooltipItem, isPhoneApp } =
    params;
  return [
    ...(!isPhoneApp && sidebarTriggerItem?.config
      ? [
          {
            id: sidebarTriggerItem.id,
            label: "Sidebar",
            blocklist: sidebarTriggerItem.config.blocklist,
          },
        ]
      : []),
    ...(isPhoneApp
      ? []
      : [
          {
            id: settings.shortcuts.id,
            label: "Keyboard Shortcuts",
            blocklist: settings.shortcuts.config.blocklist,
          },
        ]),
    ...(highlightTooltipItem?.config
      ? [
          {
            id: highlightTooltipItem.id,
            label: "Highlight Tooltip",
            blocklist: highlightTooltipItem.config.blocklist,
          },
        ]
      : []),
  ];
}
