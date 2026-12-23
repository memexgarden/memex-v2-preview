import { MenuShortcut } from "@/features/core/ui/components/responsive-menu";
import { KeyDisplayLogic } from "@/features/core/ui/components/key-display/logic";
import { useFrontendApp } from "@/features/core/ui/frontend-app-context";
import { useLogic } from "@/features/core/logic/use-logic";
import { ADD_CONTENT_MENU_ACTIONS } from "../dashboard-action-bar-logic";
import type { DashboardActionBarLogic } from "../dashboard-action-bar-logic";
import { BotIcon, EyeIcon, FileIcon, LinkIcon } from "@/features/icons/ui";
import type { ListMenuItem } from "./dashboard-action-bar-types";

const addContentMenuDetails = {
  openAddContent: {
    id: "add-urls",
    label: "Add URL(s)",
    icon: LinkIcon,
  },
  openAddContentFiles: {
    id: "add-files",
    label: "Add PDFs and images",
    icon: FileIcon,
  },
  createAddContentView: {
    id: "create-view",
    label: "Create View",
    icon: EyeIcon,
  },
  openAutoTaggingManager: {
    id: "auto-tagging-rule",
    label: "Auto-Tagging rule",
    icon: BotIcon,
  },
};

export const getDashboardAddContentMenuItems = (
  logic: DashboardActionBarLogic,
): ListMenuItem[] =>
  ADD_CONTENT_MENU_ACTIONS.map((action, index) => {
    const item = addContentMenuDetails[action];
    return {
      ...item,
      ariaLabel: item.label,
      title: item.label,
      endAdornment: <MenuShortcutKeys keys={["Option", String(index + 1)]} />,
      onClick: () => logic.selectAddContentMenuAction(action),
    };
  });

const MenuShortcutKeys = ({ keys }: { keys: string[] }) => {
  const app = useFrontendApp();
  const { state } = useLogic({
    LogicClass: KeyDisplayLogic,
    deps: { bgModules: app.api.background, logger: app.services.logger },
    inputs: { keys },
  });
  return <MenuShortcut>{state.formattedKeys.join("")}</MenuShortcut>;
};
