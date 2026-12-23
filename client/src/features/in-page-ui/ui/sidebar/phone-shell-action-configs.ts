import type {
  PhoneShellActionConfig,
  PhoneShellActionId,
} from "@/features/in-page-ui/ui/phone-shell";
import type { ActionRibbonItemId } from "@app/common/features/users/types";
import type { SidebarLogicState } from "./logic-state";
import {
  isButtonSelected,
  type ActionRibbonButtonConfig,
} from "./sidebar-button-config";

export const buildPhoneShellActionConfigs = ({
  buttonConfigs,
  hasSummaryAction,
  isStandardSidebarOpen,
  isTagPickerSidebarOpen,
  isPageSaved,
  state,
}: {
  buttonConfigs: ActionRibbonButtonConfig[];
  hasSummaryAction: boolean;
  isStandardSidebarOpen: boolean;
  isTagPickerSidebarOpen: boolean;
  isPageSaved: boolean;
  state: SidebarLogicState;
}) => {
  const findButtonConfig = (id: ActionRibbonItemId) =>
    buttonConfigs.find((config) => config.id === id);
  const toPhoneShellActionConfig = (
    config: ActionRibbonButtonConfig | undefined,
    active: boolean,
  ): PhoneShellActionConfig | undefined =>
    config == null
      ? undefined
      : {
          icon: config.icon,
          iconFilled: config.iconFilled,
          label: config.label,
          ariaLabel: config.ariaLabel,
          active,
          isDisabled: config.isDisabled,
          onClick: config.onClick,
        };
  const askConfig = findButtonConfig("ask");
  const transcriptConfig = findButtonConfig("transcript");
  const notesConfig = findButtonConfig("notes");
  const searchConfig = findButtonConfig("search");
  const tagsConfig = findButtonConfig("addTags");
  const savePageConfig = findButtonConfig("savePage");
  const phoneShellActionConfigs: Partial<
    Record<Exclude<PhoneShellActionId, "tools">, PhoneShellActionConfig>
  > = {
    ask: toPhoneShellActionConfig(
      hasSummaryAction && askConfig
        ? { ...askConfig, label: "Summary" }
        : askConfig,
      askConfig != null &&
        isStandardSidebarOpen &&
        isButtonSelected(askConfig, state),
    ),
    notes: toPhoneShellActionConfig(
      notesConfig,
      notesConfig != null &&
        isStandardSidebarOpen &&
        isButtonSelected(notesConfig, state),
    ),
    search: toPhoneShellActionConfig(
      searchConfig,
      searchConfig != null &&
        isStandardSidebarOpen &&
        isButtonSelected(searchConfig, state),
    ),
    tags: toPhoneShellActionConfig(tagsConfig, isTagPickerSidebarOpen),
    transcript: toPhoneShellActionConfig(
      transcriptConfig,
      transcriptConfig != null &&
        isStandardSidebarOpen &&
        isButtonSelected(transcriptConfig, state),
    ),
    savePage:
      hasSummaryAction && isPageSaved
        ? undefined
        : toPhoneShellActionConfig(savePageConfig, false),
  };
  return phoneShellActionConfigs;
};
