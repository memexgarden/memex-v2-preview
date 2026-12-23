import type { SettingsPageProps } from "./types";

type Settings = SettingsPageProps["settings"];
type InPageSettingItem = Settings["inpageUi"][number];

export function getInPageBlocklistItems(params: {
  settings: Settings;
  sidebarTriggerItem: InPageSettingItem | undefined;
  highlightTooltipItem: InPageSettingItem | undefined;
}) {
  const { settings, sidebarTriggerItem, highlightTooltipItem } = params;
  return [
    ...(sidebarTriggerItem?.config
      ? [
          {
            id: sidebarTriggerItem.id,
            label: "Sidebar",
            blocklist: sidebarTriggerItem.config.blocklist,
          },
        ]
      : []),
    {
      id: settings.shortcuts.id,
      label: "Keyboard Shortcuts",
      blocklist: settings.shortcuts.config.blocklist,
    },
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
