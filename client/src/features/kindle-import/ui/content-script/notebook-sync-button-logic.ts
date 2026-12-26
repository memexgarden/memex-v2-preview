import { Effect } from "effect";
import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { KindleImportStatus } from "@app/common/features/books/types";
import { getKindleSyncNotice } from "../../utils/kindle-held-highlights";
import { forceKindleImportSyncEffect } from "../start-login-flow";
import type { KindleNotebookSyncButtonProps } from "./notebook-sync-button";

const KINDLE_NOTEBOOK_LOGO_SELECTOR = 'img[alt="Kindle"]';
const SYNC_BUTTON_HOST_ID = "memex-kindle-notebook-sync-button-host";
const SYNC_BUTTON_CONTAINER_ID = "memex-kindle-notebook-sync-button-container";

export interface NotebookSyncButtonLogicState {
  shadowRoot: ShadowRoot | null;
  lastSyncAt: string | null;
  syncStatus: KindleImportStatus;
  syncNotice: string | null;
  requestSyncState: TaskState;
  requestSyncError: string | null;
}

export class NotebookSyncButtonLogic extends Logic<
  Pick<
    KindleNotebookSyncButtonProps & {
      browserWindow: Pick<typeof globalThis, "MutationObserver">;
      document: Document;
    },
    "bgModules" | "browserWindow" | "document"
  > & {
    initialInputs: Omit<
      KindleNotebookSyncButtonProps & {
        browserWindow: Pick<typeof globalThis, "MutationObserver">;
        document: Document;
      },
      "bgModules" | "browserWindow" | "document"
    >;
  },
  NotebookSyncButtonLogicState
> {
  private observer: MutationObserver | null = null;

  constructor(
    deps: Pick<
      KindleNotebookSyncButtonProps & {
        browserWindow: Pick<typeof globalThis, "MutationObserver">;
        document: Document;
      },
      "bgModules" | "browserWindow" | "document"
    > & {
      initialInputs: Omit<
        KindleNotebookSyncButtonProps & {
          browserWindow: Pick<typeof globalThis, "MutationObserver">;
          document: Document;
        },
        "bgModules" | "browserWindow" | "document"
      >;
    },
  ) {
    const props = deps.initialInputs;
    super({
      deps,
      initialState: {
        shadowRoot: null,
        lastSyncAt: props.lastSyncAt ?? null,
        syncStatus: props.status ?? "pristine",
        syncNotice: props.notice ?? null,
        requestSyncState: "pristine",
        requestSyncError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    if (signal.aborted) {
      return;
    }
    this.setState({
      lastSyncAt: this.currentInputs.lastSyncAt ?? null,
      syncStatus: this.currentInputs.status ?? "pristine",
      syncNotice: this.currentInputs.notice ?? null,
    });
    this.registerCleanup(
      this.deps.bgModules.kindleImport.events.listen((event) => {
        if (signal.aborted || event.type !== "statusChanged") {
          return;
        }

        const nextLastSyncAt = event.state.settings?.lastSyncAt;
        const nextSyncStatus =
          event.state.settings?.status ??
          (event.state.isSyncing ? "running" : "pristine");
        const syncNotice = getKindleSyncNotice(event.state.settings);
        this.setState({
          ...(nextLastSyncAt ? { lastSyncAt: nextLastSyncAt } : {}),
          syncStatus: nextSyncStatus,
          syncNotice,
          // A sync with a notice succeeds without a new sync time.
          ...(syncNotice ||
          (nextSyncStatus === "success" &&
            nextLastSyncAt &&
            nextLastSyncAt !== this.state.lastSyncAt)
            ? { requestSyncError: null }
            : {}),
        });
      }),
    );
    this.connect();
  }

  private connect(): void {
    const signal = this.signal;
    if (signal.aborted) {
      return;
    }
    this.injectButtonHost(signal);
    this.observer = new this.deps.browserWindow.MutationObserver(() =>
      this.injectButtonHost(signal),
    );
    if (this.deps.document.body) {
      this.observer.observe(this.deps.document.body, {
        childList: true,
        subtree: true,
      });
    }
  }

  protected onInputsChange(previous: typeof this.currentInputs): void {
    if (
      previous.lastSyncAt !== this.currentInputs.lastSyncAt ||
      previous.status !== this.currentInputs.status ||
      previous.notice !== this.currentInputs.notice
    ) {
      this.setState({
        lastSyncAt: this.currentInputs.lastSyncAt ?? null,
        syncStatus: this.currentInputs.status ?? "pristine",
        syncNotice: this.currentInputs.notice ?? null,
        ...(this.currentInputs.status === "success"
          ? { requestSyncError: null }
          : {}),
      });
    }
  }

  private disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.deps.document.getElementById(SYNC_BUTTON_HOST_ID)?.remove();
  }

  protected async onCleanup(): Promise<void> {
    this.disconnect();
  }

  startSync = (): void => {
    if (this.state.requestSyncState === "running") return;
    const signal = this.signal;
    const { bridgeService, marketplaceDomain } = this.currentInputs;
    const { bgModules } = this.deps;
    this.setState({ syncStatus: "running" });
    void this.executeTask("requestSync", () =>
      forceKindleImportSyncEffect({
        bgModules,
        bridgeService,
        marketplaceDomain,
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed Kindle sync even after the content script stops.
            bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "kindle-import:notebook-sync",
                errorClass: "yellow",
              },
            });
            if (!signal.aborted) this.setState({ syncStatus: "error" });
          }),
        ),
        Effect.asVoid,
        Effect.uninterruptible,
      ),
    );
  };

  private injectButtonHost(signal: AbortSignal): void {
    if (signal.aborted) {
      return;
    }

    const kindleLogo = this.deps.document.querySelector<HTMLImageElement>(
      KINDLE_NOTEBOOK_LOGO_SELECTOR,
    );
    const logoParent = kindleLogo?.parentElement;
    if (!kindleLogo || !logoParent) {
      return;
    }

    const existingHost = this.deps.document.getElementById(SYNC_BUTTON_HOST_ID);
    const host = existingHost ?? this.deps.document.createElement("span");
    host.id = SYNC_BUTTON_HOST_ID;
    host.style.display = "inline-flex";
    host.style.marginLeft = "12px";
    host.style.verticalAlign = "middle";
    host.style.alignItems = "center";

    if (!existingHost) {
      logoParent.appendChild(host);
    }

    const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    attachUiStylesToShadowRoot(shadowRoot);
    let container = shadowRoot.getElementById(SYNC_BUTTON_CONTAINER_ID);
    if (!container) {
      container = this.deps.document.createElement("span");
      container.id = SYNC_BUTTON_CONTAINER_ID;
      shadowRoot.appendChild(container);
    }
    this.setState({ shadowRoot });
    this.observer?.disconnect();
  }
}

export { SYNC_BUTTON_CONTAINER_ID };
