import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { getUIFrontendRuntime } from "@/features/core/live/ui/frontend-app-runtime";
import type { HighlightUserBubbleContext } from "@/features/annotations/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { isEmulator } from "@/features/core/utils/env";
import type { OptionsScriptEvent } from "@/features/core/live/options-script/events";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";
import type {
  ContentEntity,
  PdfContentEntity,
} from "@app/common/features/page-interactions/types";
import type { CachedContentEntity, ExtGlobalUIState } from "../types";
import { BaseGlobalUILogic } from "./base-global-ui-logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { taskResult } from "@/features/core/utils/task-result";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import { getBaseGlobalUIInitialState } from "./global-ui-initial-state";
import type {
  ExtUIProps,
  ExtUIDependencies,
  ExtUIPlugins,
} from "./global-ui-logic-types";
import { savePdfUrlToLibrary } from "@/features/global-ui-state/utils/save-pdf-url";

export interface OptionsScriptGlobalUIState extends ExtGlobalUIState {
  savePdfState: TaskState;
  savePdfError: string | null;
}

export interface OptionsScriptPlugins extends ExtUIPlugins {}

export interface Dependencies extends ExtUIDependencies {
  disposeDemoContext?: () => Promise<void>;
}

export interface Props extends ExtUIProps {
  closeTab: () => void;
}

type PdfUnsavedReferenceProvider =
  Effect.Effect<SaveContentUnsavedReference | undefined, unknown> | undefined;

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class OptionsScriptGlobalUILogic extends BaseGlobalUILogic<
  Dependencies,
  OptionsScriptGlobalUIState,
  OptionsScriptEvent,
  OptionsScriptRemoteInterface,
  OptionsScriptPlugins,
  Props
> {
  protected getHighlightUserBubbleContext(): HighlightUserBubbleContext {
    return {
      app: getUIFrontendRuntime(this.deps).app,
      services: this.deps.services,
      bgModules: this.deps.bgModules,
      events: this.events,
      globalLogic: this,
      globalState: this.state,
      uiCapabilities: createAppUICapabilities(),
    };
  }

  /** The page of an open tab has its own load, so only the app pages do this. */
  protected getStateWithoutAccountContent(): Partial<ExtGlobalUIState> {
    // An open document that nobody has saved belongs to the tab, not to an
    // account. The next account can still save it. During its save it already
    // shows as saved.
    const { currentContentEntity } = this.state;
    const open = resolveCurrentContentEntity(this.state);
    const kept =
      currentContentEntity &&
      open &&
      (open.unsaved || this.runningPdfSaves.has(currentContentEntity))
        ? {
            currentContentEntity,
            contentEntities: { [currentContentEntity]: open },
          }
        : { currentContentEntity: undefined, contentEntities: {} };
    return {
      ...kept,
      referencesByContentEntityId: {},
      notesLoadStateByContentEntityId: {},
      publicTokenByContentEntityId: {},
      contentProcessingByEntityId: {},
      savingContentEntityIds: {},
      optimisticSavedContentEntityIds: new Set(),
      visitedSharedLinks: [],
      pendingDeleteContentEntityId: undefined,
      showDeletePageConfirmation: false,
      deletePageState: "pristine",
      twitterClaimDashboardNotice: null,
    };
  }

  private currentPdfUnsavedReferenceProvider: PdfUnsavedReferenceProvider;
  private readonly runningPdfSaves = new Map<string, Promise<void>>();

  constructor(deps: Dependencies & { initialInputs: Props }) {
    const baseState = getBaseGlobalUIInitialState(deps.initialInputs);
    super({
      ...deps,
      initialState: {
        ...baseState,
        savePdfState: "pristine",
        savePdfError: null,
      },
    });
  }

  /** The listeners stop first, also when the demo library fails to close. */
  protected onCleanup(): Promise<void> {
    this.currentPdfUnsavedReferenceProvider = undefined;
    const { disposeDemoContext } = this.deps;
    const stopListeners = cacheRead(() => super.onCleanup());
    return runBoundaryEffect(
      Effect.gen(function* () {
        const stopped = yield* Effect.exit(stopListeners);
        if (disposeDemoContext) yield* cacheRead(disposeDemoContext);
        yield* stopped;
      }),
    );
  }

  private getCurrentPdfUnsavedReference(
    targetContentId: string,
  ): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
    return Effect.suspend(
      () =>
        this.currentPdfUnsavedReferenceProvider ?? Effect.succeed(undefined),
    ).pipe(
      Effect.map((reference) =>
        reference?.clientReferenceId === targetContentId
          ? reference
          : undefined,
      ),
    );
  }

  private sendUnsavedPdf(params: {
    contentId: string;
    sourceUrl: string;
    userId: string | undefined;
    isSameAccount: () => boolean;
  }): Effect.Effect<ContentEntity, unknown> {
    const { contentId, isSameAccount, sourceUrl, userId } = params;
    const { pageInteractions } = this.deps.bgModules;
    return Effect.gen({ self: this }, function* () {
      // This step uploads a local PDF, so it can take a long time.
      const unsavedReference =
        yield* this.getCurrentPdfUnsavedReference(contentId);
      if (!isSameAccount())
        return yield* Effect.fail(new AccountChangedError());
      if (!unsavedReference) {
        return yield* attempt(() =>
          savePdfUrlToLibrary({
            url: sourceUrl,
            pageInteractions,
            expectedUserId: userId,
          }),
        );
      }

      const pdfEntity = unsavedReference.entity as Partial<PdfContentEntity>;
      return yield* attempt(() =>
        pageInteractions.saveContentEntity({
          data: {
            ...pdfEntity,
            type: "pdf",
            url: pdfEntity.url ?? sourceUrl,
            source_urls:
              pdfEntity.source_urls ?? (sourceUrl ? [sourceUrl] : undefined),
          },
          ...(unsavedReference.pdfSourceStorage
            ? { pdfSourceStorage: unsavedReference.pdfSourceStorage }
            : {}),
          ...(userId !== undefined && { expectedUserId: userId }),
        }),
      );
    });
  }

  private applySavedPdfCurrentPageEntity(params: {
    previousEntity: CachedContentEntity;
    savedEntity: ContentEntity;
    isShown: boolean;
  }): void {
    const contentEntities = { ...this.state.contentEntities };
    if (params.previousEntity.id !== params.savedEntity.id) {
      delete contentEntities[params.previousEntity.id];
    }

    contentEntities[params.savedEntity.id] = {
      ...params.savedEntity,
      unsaved: false,
    };

    this.addContentEntitiesToCache([params.savedEntity]);
    if (!params.isShown) {
      this.setState({ contentEntities });
      return;
    }
    this.currentPdfUnsavedReferenceProvider = undefined;
    this.setState({
      contentEntities,
      currentContentEntity: params.savedEntity.id,
      pageReadyForStorageOps: true,
    });
  }

  /**
   * Rejects when the save fails: the caller reports the failure. The user
   * saves this page, so the save also completes after it closes. A second call
   * for the same PDF gets the result of the running save. Another PDF starts
   * its own save.
   */
  saveCurrentPage = (): Promise<void> => {
    const id = this.state.currentContentEntity;
    if (!id) return Promise.resolve();
    const running = this.runningPdfSaves.get(id);
    if (running) return running;
    const write = Effect.uninterruptible(this.saveCurrentPdf());
    const save = runBoundaryEffect(
      this.signal.aborted
        ? write
        : taskResult((task) => {
            this.setState({ savePdfState: "pristine" });
            return this.executeTask("savePdf", task);
          }, write),
    ).finally(() => this.runningPdfSaves.delete(id));
    this.runningPdfSaves.set(id, save);
    return save;
  };

  private saveCurrentPdf(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const currentContentEntity = resolveCurrentContentEntity(this.state);
      if (
        currentContentEntity?.type !== "pdf" ||
        currentContentEntity.unsaved !== true
      ) {
        return;
      }

      const sourceUrl = currentContentEntity.url?.trim();
      if (!sourceUrl) {
        return yield* Effect.fail(
          new Error("PDF URL is required to save this document"),
        );
      }

      const { currentContentEntity: shownId, user } = this.state;
      const userId = user?.id;
      // The user can still load when the save starts.
      const isSameAccount = () =>
        userId === undefined || this.state.user?.id === userId;
      const showUnsaved = (unsaved: boolean) =>
        this.setState({
          contentEntities: {
            ...this.state.contentEntities,
            [currentContentEntity.id]: { ...currentContentEntity, unsaved },
          },
        });

      showUnsaved(false);
      yield* this.withTabBlockingEffect(
        this.sendUnsavedPdf({
          contentId: currentContentEntity.id,
          sourceUrl,
          userId,
          isSameAccount,
        }),
      ).pipe(
        Effect.flatMap((savedEntity) =>
          isSameAccount()
            ? Effect.try({
                try: () =>
                  this.applySavedPdfCurrentPageEntity({
                    previousEntity: currentContentEntity,
                    savedEntity,
                    isShown: this.state.currentContentEntity === shownId,
                  }),
                catch: (error) => error,
              })
            : Effect.fail(new AccountChangedError()),
        ),
        Effect.tapError(() =>
          Effect.sync(() => {
            if (this.state.currentContentEntity === currentContentEntity.id) {
              showUnsaved(true);
            }
          }),
        ),
      );
    });
  }

  setCurrentPdfUnsavedReference(reference: PdfUnsavedReferenceProvider): void {
    this.currentPdfUnsavedReferenceProvider = reference;
  }

  protected buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: string,
  ): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
    const cachedReference = super.buildSourceContentUnsavedReferenceForNoteSave(
      targetContentId,
    );
    return Effect.gen({ self: this }, function* () {
      const currentContentEntity = resolveCurrentContentEntity(this.state);
      if (
        this.state.currentContentEntity !== targetContentId ||
        !currentContentEntity ||
        (currentContentEntity.unsaved !== true &&
          !this.hasInFlightSourceContentSave(targetContentId))
      ) {
        return undefined;
      }

      const pdfReference =
        currentContentEntity.type === "pdf"
          ? yield* this.getCurrentPdfUnsavedReference(targetContentId)
          : undefined;
      return pdfReference ?? (yield* cachedReference);
    });
  }

  protected clearSourceContentUnsavedReferenceForNoteSave(
    _targetContentId: string,
  ): void {
    this.currentPdfUnsavedReferenceProvider = undefined;
  }

  remoteInterface: OptionsScriptRemoteInterface = {
    events: this.events,
    auth: {
      handleOAuthSuccess: async (params: {
        newUserLandingUrl: string | null;
      }) => {
        if (
          params.newUserLandingUrl != null &&
          !isEmulator(this.deps.services.runtimeConfig)
        ) {
          window.location.href = params.newUserLandingUrl;
        } else {
          this.currentInputs.closeTab();
        }
      },
      handleOAuthError: async (providerId, error) => {
        // TODO: Do something. e.g., display an error message to the user.
      },
    },
  };
}
