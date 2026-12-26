/**
 * Minimal Obsidian host runtime classes for Vitest runs.
 * The real `obsidian` module is injected by Obsidian at runtime and marked external in Vite builds.
 */
export class Notice {
  constructor(public readonly message: string) {}
}

export class Component {
  private readonly cleanups: Array<() => void> = [];

  register(cb: () => void): void {
    this.cleanups.push(cb);
  }

  unload(): void {
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup();
    }
  }
}

export class Plugin extends Component {
  app: unknown;
  manifest: unknown;

  addCommand(): void {}
  addSettingTab(): void {}
  registerEvent(): void {}
  registerView(): void {}
  registerObsidianProtocolHandler(): void {}
  registerMarkdownCodeBlockProcessor(): void {}

  registerInterval(id: number): number {
    return id;
  }

  async loadData(): Promise<unknown> {
    return {};
  }

  async saveData(_data: unknown): Promise<void> {}
}

export class ItemView {
  contentEl: HTMLElement = document.createElement("div");

  constructor(public readonly leaf: unknown) {}

  getViewType(): string {
    return "";
  }

  getDisplayText(): string {
    return "";
  }

  async onOpen(): Promise<void> {}
  async onClose(): Promise<void> {}
}

export class MarkdownRenderChild extends Component {
  constructor(public readonly containerEl: HTMLElement) {
    super();
  }

  onload(): Promise<void> | void {}
  onunload(): void {}
}

export class Modal {
  contentEl: HTMLElement = document.createElement("div");

  constructor(public readonly app: unknown) {}

  open(): void {}
  close(): void {}
  onOpen(): void {}
  onClose(): void {}
}

export class FuzzySuggestModal<T> extends Modal {
  setPlaceholder(_placeholder: string): this {
    return this;
  }

  getItems(): T[] {
    return [];
  }

  getItemText(_item: T): string {
    return "";
  }

  onChooseItem(_item: T, _evt: MouseEvent | KeyboardEvent): void {}
}

export class PluginSettingTab {
  containerEl: HTMLElement = document.createElement("div");

  constructor(
    public readonly app: unknown,
    public readonly plugin: unknown,
  ) {}

  display(): void {}
}

export class Setting {
  constructor(public readonly containerEl: HTMLElement) {}

  setName(_name: string): this {
    return this;
  }

  setDesc(_desc: string): this {
    return this;
  }

  addButton(_cb: (button: unknown) => unknown): this {
    return this;
  }

  addDropdown(_cb: (dropdown: unknown) => unknown): this {
    return this;
  }

  addComponent(_cb: (el: HTMLElement) => unknown): this {
    return this;
  }
}

export class TAbstractFile {
  path = "";
  name = "";
}

export class TFile extends TAbstractFile {}

export class TFolder extends TAbstractFile {}

export function normalizePath(value: string): string {
  return value
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/|\/$/g, "");
}
