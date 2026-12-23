import type {
  LatexRenderRequestMessage,
  LatexRenderResponseMessage,
} from "./extension-messages";
import type { LatexOffscreenServiceInterface } from "./types";

type SendLatexRenderMessage = (
  message: LatexRenderRequestMessage,
  responseCallback: (response: LatexRenderResponseMessage | undefined) => void,
) => void;

type ChromeRuntimeWithLastError = typeof chrome.runtime & {
  readonly lastError?: { message: string };
};

export class LatexOffscreenService implements LatexOffscreenServiceInterface {
  isAvailable(): boolean {
    return (
      typeof chrome !== "undefined" &&
      typeof chrome.runtime?.sendMessage === "function"
    );
  }

  renderLatex(
    request: LatexRenderRequestMessage,
  ): Promise<LatexRenderResponseMessage | undefined> {
    if (!this.isAvailable()) {
      throw new Error("Chrome runtime messaging is unavailable");
    }

    return new Promise((resolve, reject) => {
      const sendMessage = chrome.runtime.sendMessage as SendLatexRenderMessage;

      sendMessage(request, (response) => {
        const lastError = (chrome.runtime as ChromeRuntimeWithLastError)
          .lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }

        resolve(response);
      });
    });
  }
}
