import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";

/**
 * The keyboard shortcuts of the standby, for the in-page UI. They keep the
 * keys that the person holds down. The bindings of the UI wait until it can
 * handle them. Until then the bindings of the standby stay, so a press never
 * runs twice.
 */
export class HeldKeyboardShortcuts implements KeyboardShortcutsServiceInterface {
  private waiting: (() => void)[] | null = [];

  constructor(private readonly shortcuts: KeyboardShortcutsServiceInterface) {}

  release(): void {
    const changes = this.waiting ?? [];
    this.waiting = null;
    for (const change of changes) change();
  }

  // The standby started the service.
  async initialize(): Promise<void> {
    if (!this.waiting) await this.shortcuts.initialize();
  }

  // A UI that stops before it took over leaves the standby its shortcuts.
  async cleanup(): Promise<void> {
    if (!this.waiting) await this.shortcuts.cleanup();
  }

  bindShortcut: KeyboardShortcutsServiceInterface["bindShortcut"] = (...args) =>
    this.change(() => this.shortcuts.bindShortcut(...args));

  unbindShortcut: KeyboardShortcutsServiceInterface["unbindShortcut"] = (
    ...args
  ) => this.change(() => this.shortcuts.unbindShortcut(...args));

  private change(run: () => void): void {
    if (this.waiting) this.waiting.push(run);
    else run();
  }
}
