import type { NavigateFunction } from "react-router-dom";
import type { SharedLinkUrlMode } from "@app/common/features/core/utils/content/shared-link-url";
import { Cause, Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildReaderEntryPath } from "../utils/reader-entry-path";
import { needsStoredHtml } from "../utils/stored-html";
import {
  resolveReadRouteTarget,
  type ReadRouteOpening,
  type ReadRouteResolution,
} from "./read-route-resolution";

type ReadRouteLogicInputs = {
  targetKind: "content" | "externalUrl";
  targetContentId: string | undefined;
  targetUrl: string | undefined;
  targetMode: SharedLinkUrlMode;
  targetInviteToken: string | undefined;
  targetSharedResourceId: string | undefined;
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  search: OptionsContextType["bgModules"]["search"];
  currentUserId: string | undefined;
  locationSearch: string;
  navigate: NavigateFunction;
};

interface ReadRouteDeps {
  errorHandling: Pick<
    OptionsContextType["bgModules"]["errorHandling"],
    "events"
  >;
  initialInputs: ReadRouteLogicInputs;
  /** Query parameters of the host page that stay when the route id changes. */
  hostQueryParams: readonly string[];
  loadImportUrlToLibrary(): Promise<{
    importUrlToLibrary(params: {
      url: string;
      pageInteractions: ReadRouteLogicInputs["pageInteractions"];
      expectedUserId?: string;
      isSameAccount?: () => boolean;
    }): Promise<{ libraryEntryId: string }>;
  }>;
}

/**
 * Resolves the read route's target, imports an external URL into the library,
 * and replaces the route id with the user's library entry once it is known.
 */
export class ReadRouteLogic extends Logic<
  ReadRouteDeps,
  {
    resolution: ReadRouteResolution | null;
    hasFailed: boolean;
    /** The failure stays on the page while the retry runs. */
    isRetrying: boolean;
  },
  never,
  { imports: KeyedSavesPlugin }
> {
  private readonly targetRequest = new LatestRequest(() => this.signal);
  private readonly lookupRequest = new LatestRequest(() => this.signal);
  private importRunId = 0;
  private hadAccount = this.currentInputs.currentUserId !== undefined;
  /** Open while the route shows the target that it last resolved. */
  private targetSignal: AbortSignal | undefined;
  private openedEntity: ContentEntity | undefined;
  private ownEntryId: string | undefined;

  constructor(deps: ReadRouteDeps) {
    const inputs = deps.initialInputs;
    super({
      deps,
      plugins: { imports: () => new KeyedSavesPlugin() },
      initialState: {
        hasFailed: false,
        isRetrying: false,
        resolution:
          inputs.targetKind === "externalUrl"
            ? {
                kind: "reader",
                url: inputs.targetUrl ?? "",
                mode: inputs.targetMode,
                inviteToken: inputs.targetInviteToken,
              }
            : null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.resolveTarget();
    this.importExternalUrl();
  }

  protected onInputsChange(previous: ReadRouteLogicInputs): void {
    const inputs = this.currentInputs;
    // The first user ID belongs to the session that already loads.
    const accountChanged =
      this.hadAccount && previous.currentUserId !== inputs.currentUserId;
    this.hadAccount ||= inputs.currentUserId !== undefined;
    const targetChanged =
      accountChanged ||
      previous.targetKind !== inputs.targetKind ||
      previous.targetContentId !== inputs.targetContentId ||
      previous.targetUrl !== inputs.targetUrl ||
      previous.targetMode !== inputs.targetMode ||
      previous.targetInviteToken !== inputs.targetInviteToken ||
      previous.targetSharedResourceId !== inputs.targetSharedResourceId ||
      previous.pageInteractions !== inputs.pageInteractions ||
      previous.search !== inputs.search;
    if (accountChanged && !inputs.currentUserId) {
      // After a sign-out no account can save the page.
      this.importRunId += 1;
    } else if (
      accountChanged ||
      previous.targetKind !== inputs.targetKind ||
      previous.targetUrl !== inputs.targetUrl ||
      previous.pageInteractions !== inputs.pageInteractions
    ) {
      this.importExternalUrl();
    }
    if (targetChanged) {
      if (!accountChanged && this.isOwnEntryRoute(previous)) return;
      this.resolveTarget();
      return;
    }
    if (
      previous.locationSearch !== inputs.locationSearch ||
      previous.navigate !== inputs.navigate
    ) {
      this.lookUpLibraryEntry();
    }
  }

  /** Only the first load gets the item: a later load needs the current one. */
  takeOpenedEntity = (contentId: string): ContentEntity | null => {
    const entity = this.openedEntity;
    this.openedEntity = undefined;
    return entity?.id === contentId ? entity : null;
  };

  /** Called by the reader after it saves the route's content. */
  handleSavedContentEntityId = (contentId: string): void => {
    const signal = this.targetSignal;
    if (!signal || this.shouldPreservePublicLibraryEntryRoute()) {
      return;
    }
    this.openOwnLibraryEntry({
      contentId,
      signal,
      onFound: (entryId) => this.replaceReaderRouteContentId(entryId),
    });
  };

  /**
   * The user's entry of the shown content needs no new resolution. After a
   * public note it does, because the entry shows the user's own notes.
   */
  private isOwnEntryRoute(previous: ReadRouteLogicInputs): boolean {
    const inputs = this.currentInputs;
    const { resolution } = this.state;
    return (
      this.ownEntryId !== undefined &&
      resolution?.kind === "reader" &&
      resolution.publicNoteId === undefined &&
      inputs.targetKind === "content" &&
      inputs.targetContentId === this.ownEntryId &&
      inputs.targetMode === resolution.mode &&
      inputs.targetInviteToken === resolution.inviteToken &&
      inputs.targetSharedResourceId === resolution.sharedResourceId &&
      inputs.pageInteractions === previous.pageInteractions &&
      inputs.search === previous.search
    );
  }

  retry = (): void => {
    if (this.state.isRetrying) return;
    this.resolveTarget({ isRetry: true });
  };

  private resolveTarget({ isRetry = false } = {}): void {
    const signal = this.targetRequest.start();
    this.targetSignal = signal;
    const inputs = this.currentInputs;
    if (inputs.targetKind === "externalUrl") {
      this.applyOpening({
        resolution: {
          kind: "reader",
          url: inputs.targetUrl ?? "",
          mode: inputs.targetMode,
          inviteToken: inputs.targetInviteToken,
        },
      });
      return;
    }

    const target = {
      kind: "content" as const,
      contentId: inputs.targetContentId ?? "",
      mode: inputs.targetMode,
      inviteToken: inputs.targetInviteToken,
      sharedResourceId: inputs.targetSharedResourceId,
    };
    if (isRetry) {
      this.setState({ isRetrying: true });
    } else {
      this.applyOpening({ resolution: null });
    }
    void runTask({
      name: "resolveTarget",
      deps: this.deps,
      signal,
      task: () =>
        resolveReadRouteTarget({
          pageInteractions: inputs.pageInteractions,
          search: inputs.search,
          includeHtml: needsStoredHtml(
            new URLSearchParams(inputs.locationSearch).get("demo")?.trim(),
          ),
          target,
          reportFailure: (error) =>
            this.captureFailure(error, "Resolve reader link"),
        }).pipe(
          Effect.map((opening) => {
            if (signal.aborted) return;
            this.applyOpening(opening);
          }),
          Effect.tapCause((cause) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.setState({ hasFailed: true, isRetrying: false });
              this.captureFailure(Cause.squash(cause), "Resolve reader link");
            }),
          ),
        ),
    });
  }

  private applyOpening({
    resolution,
    contentEntity,
    ownEntryId,
  }:
    | ReadRouteOpening
    | { resolution: null; contentEntity?: never; ownEntryId?: never }): void {
    this.openedEntity = contentEntity;
    this.ownEntryId = ownEntryId;
    this.setState({ resolution, hasFailed: false, isRetrying: false });
    this.lookUpLibraryEntry();
  }

  /** Replaces the route id with the user's own library entry for the content. */
  private lookUpLibraryEntry(): void {
    const signal = this.lookupRequest.start();
    const { resolution } = this.state;
    const { targetContentId } = this.currentInputs;
    if (
      resolution?.kind !== "reader" ||
      !resolution.contentId ||
      (this.ownEntryId !== undefined && this.ownEntryId === targetContentId) ||
      this.shouldPreservePublicLibraryEntryRoute()
    ) {
      return;
    }

    this.openOwnLibraryEntry({
      contentId: resolution.contentId,
      signal,
      onFound: (entryId) => {
        this.ownEntryId = entryId;
        if (entryId !== targetContentId) {
          this.replaceReaderRouteContentId(entryId);
        }
      },
    });
  }

  private openOwnLibraryEntry({
    contentId,
    signal,
    onFound,
  }: {
    contentId: string;
    signal: AbortSignal;
    onFound: (libraryEntryId: string) => void;
  }): void {
    const { pageInteractions } = this.currentInputs;
    void runTask({
      name: "openOwnLibraryEntry",
      deps: this.deps,
      signal,
      task: () =>
        Effect.tryPromise({
          try: () =>
            pageInteractions.getCurrentUserLibraryEntryIdForContentId({
              contentEntityId: contentId,
            }),
          catch: (error) => error,
        }).pipe(
          Effect.map((libraryEntryId) => {
            if (signal.aborted) return;
            if (libraryEntryId) onFound(libraryEntryId);
          }),
          Effect.tapCause((cause) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.captureFailure(
                Cause.squash(cause),
                "Look up reader library entry",
              );
            }),
          ),
        ),
    });
  }

  /** Rule W: a started import and its failure report finish also when the route changes. */
  private importExternalUrl(): void {
    this.importRunId += 1;
    const runId = this.importRunId;
    const { signal } = this;
    const {
      targetKind,
      targetUrl,
      pageInteractions,
      currentUserId: userId,
    } = this.currentInputs;
    // The user can still load when the import starts.
    const isSameAccount = () =>
      userId === undefined || this.currentInputs.currentUserId === userId;
    if (targetKind !== "externalUrl" || !targetUrl) {
      return;
    }

    const { loadImportUrlToLibrary } = this.deps;
    // Each import has its own key, so an import of another URL does not wait.
    void this.plugins.imports.save(String(runId), () =>
      Effect.gen({ self: this }, function* () {
        const { importUrlToLibrary } = yield* Effect.tryPromise({
          try: () => loadImportUrlToLibrary(),
          catch: (error) => error,
        });
        const { libraryEntryId } = yield* Effect.tryPromise({
          try: () =>
            importUrlToLibrary({
              url: targetUrl,
              pageInteractions,
              expectedUserId: userId,
              isSameAccount,
            }),
          catch: (error) => error,
        });
        if (signal.aborted || runId !== this.importRunId) return;
        this.replaceReaderRouteContentId(libraryEntryId);
      }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            const error = Cause.squash(cause);
            // The next account starts an import of its own.
            if (isAccountChangedError(error)) return;
            this.captureFailure(error, "Import reader URL");
          }),
        ),
        Effect.uninterruptible,
      ),
    );
  }

  private captureFailure(error: unknown, context: string): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  private shouldPreservePublicLibraryEntryRoute(): boolean {
    const inputs = this.currentInputs;
    const { resolution } = this.state;
    return (
      inputs.targetKind === "content" &&
      !inputs.targetInviteToken &&
      !inputs.targetSharedResourceId &&
      resolution?.kind === "reader" &&
      resolution.sharedResourceId != null
    );
  }

  private replaceReaderRouteContentId(contentId: string): void {
    const { resolution } = this.state;
    const reader = resolution?.kind === "reader" ? resolution : null;
    const { locationSearch, navigate } = this.currentInputs;
    const nextPath = buildReaderEntryPath({
      contentId,
      mode: reader?.mode ?? "notes",
      inviteToken: reader?.inviteToken,
      sharedResourceId: reader?.sharedResourceId,
      locationSearch,
      hostQueryParams: this.deps.hostQueryParams,
    });

    navigate(nextPath, {
      replace: true,
    });
  }
}
