export function buildSerializedClipboardServiceSource(): string {
  return String.raw`
  class ClipboardService {
    constructor(deps) {
      this.deps = deps;
    }

    async copyText(text, options = {}) {
      if (this.deps.devtoolsCopy) {
        if (!options.continueAfterDevtoolsError) {
          this.deps.devtoolsCopy(text);
          return true;
        }
        try {
          this.deps.devtoolsCopy(text);
          return true;
        } catch {
          // DevTools may leave the inspected page unfocused.
        }
      }

      if (options.fallback === "selection") {
        const textarea = this.deps.document.createElement("textarea");
        textarea.dataset.testid = 'clipboard-selection-fallback';
        textarea.value = text;
        textarea.setAttribute("readonly", "true");
        textarea.style.position = "fixed";
        textarea.style.top = "0";
        textarea.style.left = "0";
        textarea.style.width = "1px";
        textarea.style.height = "1px";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        this.deps.document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, text.length);

        try {
          return this.deps.document.execCommand("copy");
        } catch {
          return false;
        } finally {
          this.deps.document.body.removeChild(textarea);
        }
      }

      if (this.deps.clipboard?.writeText) {
        await this.deps.clipboard.writeText(text);
        return true;
      }

      return false;
    }
  }

  const clipboardService = new ClipboardService({
    clipboard: typeof navigator === "undefined" ? undefined : navigator.clipboard,
    document,
    devtoolsCopy: typeof copy === "function" ? copy : undefined,
  });`;
}
