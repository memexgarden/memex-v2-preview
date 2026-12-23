import type {
  ClipboardRichContent,
  ClipboardServiceInterface,
  ClipboardTextCopyOptions,
} from "@/features/ui-environment/services/types";

export interface ClipboardServiceDeps {
  clipboard?: Pick<Clipboard, "write" | "writeText">;
  document?: Document;
  createClipboardItem?: (data: Record<string, Blob>) => ClipboardItem;
}

export class ClipboardService implements ClipboardServiceInterface {
  constructor(private readonly deps: ClipboardServiceDeps) {}

  isTextWriteAvailable(): boolean {
    return this.deps.clipboard?.writeText != null;
  }

  async copyText(
    text: string,
    options: ClipboardTextCopyOptions = {},
  ): Promise<void> {
    const selectionFallback = options.selectionFallback ?? "none";

    if (
      selectionFallback === "before-api" &&
      this.copyTextWithSelection(text)
    ) {
      return;
    }

    if (
      selectionFallback === "before-api" &&
      options.allowPermissionPrompt !== true
    ) {
      throw new Error("Clipboard write failed");
    }

    if (this.deps.clipboard?.writeText != null) {
      await this.deps.clipboard.writeText(text);
      return;
    }

    if (
      selectionFallback === "after-api-unavailable" &&
      this.copyTextWithSelection(text)
    ) {
      return;
    }

    throw new Error("Clipboard write failed");
  }

  async copyRichContent(
    content: ClipboardRichContent,
    options: { fallbackText?: string } = {},
  ): Promise<void> {
    if (
      this.deps.clipboard?.write != null &&
      this.deps.createClipboardItem != null
    ) {
      await this.deps.clipboard.write([
        this.deps.createClipboardItem({
          "text/html": new Blob([content.html], {
            type: "text/html",
          }),
          "text/plain": new Blob([content.plainText], {
            type: "text/plain",
          }),
        }),
      ]);
      return;
    }

    if (options.fallbackText != null) {
      await this.copyText(options.fallbackText);
      return;
    }

    throw new Error("Clipboard write failed");
  }

  private copyTextWithSelection(text: string): boolean {
    const document = this.deps.document;
    if (document == null) {
      return false;
    }

    const textarea = document.createElement("textarea");
    textarea.dataset.testid = "clipboard-selection-fallback";
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";

    const activeElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
      activeElement?.focus();
    }
  }
}
