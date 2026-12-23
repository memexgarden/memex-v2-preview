import { BrowserFileService } from "@/features/ui-environment/services/browser-file-service";
import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";

export function createBrowserFileService(): BrowserFileServiceInterface {
  return new BrowserFileService({
    get document() {
      return document;
    },
    createFileReader: () => new FileReader(),
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
  });
}
