import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import { getWebsiteUrl } from "@/features/core/utils/website/site-config";
import gemini from "@/files/images/agent-logos/gemini-color.svg";
import muse from "@/files/images/agent-logos/muse.svg";
import openclaw from "@/files/images/agent-logos/openclaw.svg";

export const installPrompt = `Install Memex ${getWebsiteUrl("/api/mcp")}`;

export const providers = [
  { label: "Claude", icon: "claude", originalImage: true },
  { label: "ChatGPT", icon: "appChatgpt", originalImage: false },
  { label: "Gemini", image: gemini },
  { label: "Grok", icon: "grok", originalImage: false },
  { label: "OpenClaw", image: openclaw },
  { label: "Hermes", icon: "hermesagent", originalImage: false },
  { label: "Muse", image: muse },
  {
    label: "Perplexity",
    icon: "aiProviderPerplexity",
    originalImage: true,
    size: 44,
  },
  { label: "Mistral", icon: "aiProviderMistralai", originalImage: true },
] as const;

type Dependencies = {
  clipboard: ClipboardServiceInterface;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
};

export class ConnectAgentLogic extends Logic<
  Dependencies,
  { copyState: TaskState; copyError: string | null }
> {
  readonly promptRef: { current: HTMLDivElement | null } = { current: null };
  private copyResetTimer?: number;

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: { copyState: "pristine", copyError: null },
    });
  }

  copyFromProvider = () => {
    this.copy();
    const card = this.promptRef.current;
    if (!card || card.getBoundingClientRect().bottom <= window.innerHeight / 2)
      return;
    card.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };

  protected async onCleanup(): Promise<void> {
    window.clearTimeout(this.copyResetTimer);
  }

  copy = () => {
    window.clearTimeout(this.copyResetTimer);
    const { signal } = this;
    void this.executeTask("copy", () =>
      Effect.gen({ self: this }, function* () {
        yield* Effect.tryPromise({
          try: () => this.deps.clipboard.copyText(installPrompt),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        this.copyResetTimer = window.setTimeout(() => {
          this.setState({ copyState: "pristine" });
        }, 3000);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportCopyFailure(error)),
        ),
        // The visitor asked for the copy, so its failure is reported also when the page closes.
        Effect.uninterruptible,
      ),
    );
  };

  private reportCopyFailure(error: unknown): void {
    this.deps.errorHandling.captureError(error, {
      context: "Copy Memex installation prompt",
      errorClass: "red",
    });
  }
}
