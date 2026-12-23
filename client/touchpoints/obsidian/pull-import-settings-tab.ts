import {
  type App,
  type DropdownComponent,
  normalizePath,
  type Plugin,
  PluginSettingTab,
  Setting,
} from "obsidian";
import { FolderSuggestModal } from "./folder-suggest-modal";
import {
  OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS,
  OBSIDIAN_IMPORT_DOCS_URL,
  type MemexObsidianSettings,
  type ObsidianImportContentType,
  type PullImportRuleSettings,
  type PullImportSettings,
} from "./pull-import-definitions";

/** The settings and actions of the plugin that this tab shows. */
interface PullImportSettingsPlugin extends Plugin {
  settings: MemexObsidianSettings;
  startLoginFlow(): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  updatePullImportSettings(pullImport: PullImportSettings): Promise<void>;
  addPullImportRule(): Promise<void>;
  removePullImportRule(ruleId: string): Promise<void>;
  updatePullImportRule(
    ruleId: string,
    patch: Partial<PullImportRuleSettings>,
  ): Promise<void>;
  runPullImportNow(): Promise<void>;
}

const ALL_CONTENT_TYPES_DROPDOWN_VALUE = "__all_content_types__";

const CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE = "__custom_content_types__";

type ContentTypeDropdownValue =
  | ObsidianImportContentType
  | typeof ALL_CONTENT_TYPES_DROPDOWN_VALUE
  | typeof CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE;

function getFolderSettingButtonText(path: string): string {
  const normalizedPath = normalizePath(path);
  return normalizedPath.length > 0 ? normalizedPath : "Vault root";
}

function getContentTypeDropdownValue(
  contentTypes: ObsidianImportContentType[],
): ContentTypeDropdownValue {
  if (areAllImportContentTypesSelected(contentTypes)) {
    return ALL_CONTENT_TYPES_DROPDOWN_VALUE;
  }

  return contentTypes.length === 1
    ? contentTypes[0]
    : CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE;
}

function areAllImportContentTypesSelected(
  contentTypes: ObsidianImportContentType[],
): boolean {
  const selectedTypes = new Set(contentTypes);
  return OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS.every((definition) =>
    selectedTypes.has(definition.type),
  );
}

export class MemexObsidianSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: PullImportSettingsPlugin,
    private readonly getFolderPaths: () => string[],
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.replaceChildren();

    new Setting(containerEl)
      .setName("Login with Memex")
      .setDesc("Start OAuth login in your browser and redirect back.")
      .addButton((button) => {
        button
          .setButtonText("Login")
          .setCta()
          .onClick(() => {
            void this.plugin.startLoginFlow();
          });
      });

    const pullImportTitle = document.createElement("h3");
    pullImportTitle.textContent = "Pull imports";
    containerEl.appendChild(pullImportTitle);

    this.addPullImportCheckboxSetting({
      name: "Enable pull imports",
      desc: "Check Memex on an interval and import new matching content into this vault.",
      checked: this.plugin.settings.pullImport.enabled,
      onChange: (enabled) => {
        const pullImport = this.plugin.settings.pullImport;
        void this.plugin.updatePullImportSettings({
          ...pullImport,
          enabled,
          lastFetchedUpdatedAt:
            enabled && pullImport.lastFetchedUpdatedAt == null
              ? new Date().toISOString()
              : pullImport.lastFetchedUpdatedAt,
        });
      },
    });

    this.addPullImportTextSetting({
      name: "Poll interval",
      desc: "Minutes between checks. The minimum is 1 minute.",
      value: String(this.plugin.settings.pullImport.pollIntervalMinutes),
      inputType: "number",
      onChange: (value) => {
        void this.plugin.updatePullImportSettings({
          ...this.plugin.settings.pullImport,
          pollIntervalMinutes: Number.parseInt(value, 10),
        });
      },
    });

    this.addPullImportFolderSetting({
      name: "Memex plugin folder",
      desc: "Base vault folder for Memex. Set template and import destinations separately.",
      value: this.plugin.settings.pullImport.pluginFolderPath,
      onChange: (value) => {
        void this.plugin
          .updatePullImportSettings({
            ...this.plugin.settings.pullImport,
            pluginFolderPath: value,
          })
          .then(() => this.display());
      },
    });

    this.addPullImportFolderSetting({
      name: "Template folder",
      desc: "Vault folder containing one editable template per Memex content type.",
      value: this.plugin.settings.pullImport.templatesFolderPath,
      onChange: (value) => {
        void this.plugin
          .updatePullImportSettings({
            ...this.plugin.settings.pullImport,
            templatesFolderPath: value,
          })
          .then(() => this.display());
      },
    });

    new Setting(containerEl)
      .setName("Import cursor")
      .setDesc(
        this.plugin.settings.pullImport.lastFetchedUpdatedAt ??
          "Imports will start from the current time when first enabled or run.",
      )
      .addButton((button) => {
        button.setButtonText("Reset to Now").onClick(() => {
          void this.plugin.updatePullImportSettings({
            ...this.plugin.settings.pullImport,
            lastFetchedUpdatedAt: new Date().toISOString(),
          });
        });
      });

    new Setting(containerEl)
      .setName("Run pull import now")
      .setDesc("Check Memex immediately using the current rules.")
      .addButton((button) => {
        button
          .setButtonText("Run Now")
          .setCta()
          .onClick(() => {
            void this.plugin.runPullImportNow();
          });
      });

    new Setting(containerEl)
      .setName("Template placeholder docs")
      .setDesc("Open the list of supported template placeholders.")
      .addButton((button) => {
        button.setButtonText("Open Docs").onClick(() => {
          void this.plugin.openExternalUrl(OBSIDIAN_IMPORT_DOCS_URL);
        });
      });

    const rulesTitle = document.createElement("h4");
    rulesTitle.textContent = "Import rules";
    containerEl.appendChild(rulesTitle);

    this.plugin.settings.pullImport.rules.forEach((rule, index) => {
      this.displayPullImportRule(rule, index);
    });

    new Setting(containerEl)
      .setName("Add import rule")
      .setDesc(
        "Rules are evaluated independently. Overlaps create one note per matching rule.",
      )
      .addButton((button) => {
        button.setButtonText("Add Rule").onClick(() => {
          void this.plugin.addPullImportRule().then(() => this.display());
        });
      });
  }

  private displayPullImportRule(
    rule: PullImportRuleSettings,
    index: number,
  ): void {
    const title = document.createElement("h5");
    title.textContent = `${index + 1}. ${rule.name}`;
    this.containerEl.appendChild(title);

    this.addPullImportCheckboxSetting({
      name: "Rule enabled",
      desc: "Disabled rules are ignored by polling.",
      checked: rule.enabled,
      onChange: (enabled) => {
        void this.plugin.updatePullImportRule(rule.id, { enabled });
      },
    });

    this.addPullImportTextSetting({
      name: "Rule name",
      desc: "Only shown in these settings.",
      value: rule.name,
      onChange: (name) => {
        void this.plugin.updatePullImportRule(rule.id, { name });
      },
    });

    this.addPullImportFolderSetting({
      name: "Destination folder",
      desc: "Imported notes for this rule are created in this folder.",
      value: rule.targetFolderPath,
      onChange: (targetFolderPath) => {
        void this.plugin
          .updatePullImportRule(rule.id, {
            targetFolderPath,
          })
          .then(() => this.display());
      },
    });

    new Setting(this.containerEl)
      .setName("Content types")
      .setDesc("Choose which Memex content type this rule should import.")
      .addDropdown((dropdown) => {
        this.configureContentTypeDropdown(dropdown, rule);
      });

    new Setting(this.containerEl)
      .setName("Remove rule")
      .setDesc("Remove this import rule.")
      .addButton((button) => {
        button.setButtonText("Remove").onClick(() => {
          void this.plugin
            .removePullImportRule(rule.id)
            .then(() => this.display());
        });
      });
  }

  private addPullImportCheckboxSetting(params: {
    name: string;
    desc: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
  }): void {
    new Setting(this.containerEl)
      .setName(params.name)
      .setDesc(params.desc)
      .addComponent((el) => {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = params.checked;
        input.addEventListener("change", () => {
          params.onChange(input.checked);
        });
        el.appendChild(input);
      });
  }

  private addPullImportTextSetting(params: {
    name: string;
    desc: string;
    value: string;
    inputType?: "number" | "text";
    onChange: (value: string) => void;
  }): void {
    new Setting(this.containerEl)
      .setName(params.name)
      .setDesc(params.desc)
      .addComponent((el) => {
        const input = document.createElement("input");
        input.type = params.inputType ?? "text";
        input.value = params.value;
        input.style.minWidth = "240px";
        input.addEventListener("change", () => {
          params.onChange(input.value);
        });
        el.appendChild(input);
      });
  }

  private addPullImportFolderSetting(params: {
    name: string;
    desc: string;
    value: string;
    onChange: (value: string) => void;
  }): void {
    new Setting(this.containerEl)
      .setName(params.name)
      .setDesc(params.desc)
      .addButton((button) => {
        button
          .setButtonText(getFolderSettingButtonText(params.value))
          .onClick(() => {
            new FolderSuggestModal(this.app, {
              currentPath: params.value,
              getFolderPaths: this.getFolderPaths,
              onChoose: params.onChange,
            }).open();
          });
      });
  }

  private configureContentTypeDropdown(
    dropdown: DropdownComponent,
    rule: PullImportRuleSettings,
  ): void {
    const selectedValue = getContentTypeDropdownValue(rule.contentTypes);

    dropdown.addOption(
      ALL_CONTENT_TYPES_DROPDOWN_VALUE,
      `All listed content types (${OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS.length})`,
    );
    if (selectedValue === CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE) {
      dropdown.addOption(
        CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE,
        `Custom selection (${rule.contentTypes.length})`,
      );
    }
    for (const definition of OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS) {
      dropdown.addOption(definition.type, definition.label);
    }

    dropdown.setValue(selectedValue);
    dropdown.onChange((value) => {
      if (value === CUSTOM_CONTENT_TYPES_DROPDOWN_VALUE) {
        return;
      }

      const contentTypes =
        value === ALL_CONTENT_TYPES_DROPDOWN_VALUE
          ? OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS.map(
              (definition) => definition.type,
            )
          : [value as ObsidianImportContentType];

      void this.plugin.updatePullImportRule(rule.id, { contentTypes });
    });
  }
}
