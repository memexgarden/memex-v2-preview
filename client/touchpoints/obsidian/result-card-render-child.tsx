import { Effect, Scope } from "effect";
import { MarkdownRenderChild } from "obsidian";
import { createRoot, type Root } from "react-dom/client";
import { UIFrontendAppProvider } from "@/features/core/live/ui/frontend-app-runtime";
import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { ObsidianResourceScope } from "./obsidian-resource-scope";
import { ObsidianResultCardBlock } from "./result-card-block";
import type { ObsidianRuntime } from "./runtime";

/** What a click on a result card opens. */
interface ResultCardHost {
  openExternalUrl(url: string): Promise<void>;
  openSearchNotesInSidebar(params: {
    contentEntityId: string;
    title: string;
  }): Promise<void>;
}

export class ResultCardRenderChild extends MarkdownRenderChild {
  private readonly mountScope = new ObsidianResourceScope();
  private root: Root | null = null;
  private shadowHost: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;

  constructor(
    containerEl: HTMLElement,
    private readonly plugin: ResultCardHost,
    private readonly runtime: ObsidianRuntime,
    private readonly source: string,
    private readonly pluginScope?: Scope.Scope,
  ) {
    super(containerEl);
  }

  async onload(): Promise<void> {
    const scope = this.mountScope.open(this.pluginScope);
    await this.mountScope.runScoped(
      scope,
      Effect.gen({ self: this }, function* () {
        yield* this.runtime.ensureContextEffect();
        const shadowHost = document.createElement("div");
        shadowHost.className = "memex-obsidian-result-card-shadow-host";
        shadowHost.style.display = "block";
        shadowHost.style.margin = "1rem 0";
        const shadowRoot = shadowHost.attachShadow({ mode: "open" });
        attachUiStylesToShadowRoot(shadowRoot);
        const mountEl = document.createElement("div");
        mountEl.style.display = "block";
        shadowRoot.appendChild(mountEl);
        this.containerEl.replaceChildren(shadowHost);
        this.shadowHost = shadowHost;
        this.shadowRoot = shadowRoot;

        const root = createRoot(mountEl);
        this.root = root;
        const stopContainerClickHandling =
          this.registerContainerClickHandling();

        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            stopContainerClickHandling();
            root.unmount();
            if (this.root === root) {
              this.root = null;
            }
            shadowHost.remove();
            if (this.shadowHost === shadowHost) {
              this.shadowHost = null;
            }
            if (this.shadowRoot === shadowRoot) {
              this.shadowRoot = null;
            }
          }),
        );

        root.render(
          <OverlayEnvironmentProvider anchor={mountEl}>
            <UIFrontendAppProvider context={this.runtime.getContextValue()}>
              <ObsidianResultCardBlock
                runtime={this.runtime}
                source={this.source}
                isolationRoot={shadowRoot}
                onOpenExternalUrl={(url) => this.plugin.openExternalUrl(url)}
                onOpenNotes={(params) =>
                  this.plugin.openSearchNotesInSidebar(params)
                }
              />
            </UIFrontendAppProvider>
          </OverlayEnvironmentProvider>,
        );
      }),
    );
  }

  onunload(): void {
    this.mountScope.closeSync();
  }

  private hasInteractiveTarget(event: MouseEvent): boolean {
    const interactiveTargetSelector = [
      "a[href]",
      "button",
      "input",
      "textarea",
      "select",
      '[contenteditable="true"]',
      '[data-result-card-interactive="true"]',
      '[data-inline-video-player="true"]',
      '[data-result-card-action-menu="true"]',
      '[data-result-card-tag-pill="true"]',
      '[data-testid="mobile-action-sheet-panel"]',
    ].join(",");

    return event.composedPath().some((target) => {
      return (
        target instanceof HTMLElement &&
        target.matches(interactiveTargetSelector)
      );
    });
  }

  private registerContainerClickHandling(): () => void {
    const handleContainerClick = (event: MouseEvent) => {
      if (this.hasInteractiveTarget(event)) {
        return;
      }

      const resultCardBlock = this.shadowRoot?.querySelector(
        ".memex-obsidian-result-card-block",
      ) as HTMLElement | null;

      if (resultCardBlock == null) {
        return;
      }

      if (event.shiftKey) {
        const notesContentEntityId = resultCardBlock.dataset.notesContentId;
        const notesTitle = resultCardBlock.dataset.notesTitle;
        if (!notesContentEntityId || !notesTitle) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        void this.plugin.openSearchNotesInSidebar({
          contentEntityId: notesContentEntityId,
          title: notesTitle,
        });
        return;
      }

      const resultUrl = resultCardBlock.dataset.resultUrl;
      if (!resultUrl) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      void this.plugin.openExternalUrl(resultUrl);
    };

    this.containerEl.addEventListener("click", handleContainerClick);

    return () => {
      this.containerEl.removeEventListener("click", handleContainerClick);
    };
  }
}
