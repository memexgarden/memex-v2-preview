import type {
  MenuItem,
  PluginRegistry,
  ResponsiveRules,
  ToolbarItem,
  UICapability,
} from "@embedpdf/react-pdf-viewer";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";

export const PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS = [
  "annotation:add-replace-text",
  "annotation:add-comment",
  "annotation:add-callout",
  "annotation:add-ink-highlighter",
  "capture:screenshot",
];

function filterEmbedPdfResponsiveRules(
  responsive: ResponsiveRules | undefined,
  itemIds: Set<string>,
): ResponsiveRules | undefined {
  if (!responsive) {
    return responsive;
  }

  return {
    ...responsive,
    breakpoints: Object.fromEntries(
      Object.entries(responsive.breakpoints).map(
        ([breakpointId, breakpoint]) => [
          breakpointId,
          {
            ...breakpoint,
            hide: breakpoint.hide?.filter((itemId) => !itemIds.has(itemId)),
            show: breakpoint.show?.filter((itemId) => !itemIds.has(itemId)),
          },
        ],
      ),
    ),
  };
}

function filterEmbedPdfToolbarItems(
  items: ToolbarItem[],
  commandIds: Set<string>,
): ToolbarItem[] {
  return items
    .map((item) => {
      if (item.type === "group") {
        return {
          ...item,
          items: filterEmbedPdfToolbarItems(item.items, commandIds),
        };
      }
      if (item.type === "tab-group") {
        return {
          ...item,
          tabs: item.tabs.filter((tab) => !commandIds.has(tab.commandId)),
        };
      }
      return item;
    })
    .filter((item) => {
      if (item.type === "command-button") {
        return !commandIds.has(item.commandId);
      }
      if (item.type === "group") {
        return item.items.length > 0;
      }
      if (item.type === "tab-group") {
        return item.tabs.length > 0;
      }
      return true;
    });
}

function filterEmbedPdfMenuItems(
  items: MenuItem[],
  commandIds: Set<string>,
): MenuItem[] {
  return items
    .map((item) => {
      if (item.type === "section") {
        return {
          ...item,
          items: filterEmbedPdfMenuItems(item.items, commandIds),
        };
      }
      return item;
    })
    .filter((item) => {
      if (item.type === "command") {
        return !commandIds.has(item.commandId);
      }
      if (item.type === "section") {
        return item.items.length > 0;
      }
      return true;
    });
}

function getEmbedPdfHiddenToolbarItemIds(commandIds: string[]): Set<string> {
  return new Set(
    commandIds.flatMap((commandId) => [
      commandId,
      commandId.replace(/^annotation:/, ""),
      commandId.replace(/:/g, "-"),
    ]),
  );
}

export function removeEmbedPdfUiCommands(
  registry: PluginRegistry | null,
  commandIds: string[],
): void {
  const disabledCommandIds = new Set(commandIds);
  const disabledToolbarItemIds = getEmbedPdfHiddenToolbarItemIds(commandIds);
  const ui = getEmbedPdfCapability<UICapability>(registry, "ui");

  const schema = ui?.getSchema();
  if (!ui || !schema) {
    return;
  }

  ui.mergeSchema({
    toolbars: Object.fromEntries(
      Object.entries(schema.toolbars).map(([toolbarId, toolbar]) => [
        toolbarId,
        {
          ...toolbar,
          responsive: filterEmbedPdfResponsiveRules(
            toolbar.responsive,
            disabledToolbarItemIds,
          ),
          items: filterEmbedPdfToolbarItems(toolbar.items, disabledCommandIds),
        },
      ]),
    ),
    menus: Object.fromEntries(
      Object.entries(schema.menus).map(([menuId, menu]) => [
        menuId,
        {
          ...menu,
          items: filterEmbedPdfMenuItems(menu.items, disabledCommandIds),
        },
      ]),
    ),
  });
}
