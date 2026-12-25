import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { KindleClippingsToolModule } from "@/features/kindle-clippings/types";

type LandingLogic = InstanceType<KindleClippingsToolModule["LandingLogic"]>;

interface DashboardKindleClippingsImportOverlayLogicDependencies {
  sourceText: string;
  manualImportStartedAt: number;
  previousManualImportStartedAt: number | null;
  uiContext: ExtUIContextType;
  onClose: () => void;
  tool: KindleClippingsToolModule;
  landingState: LandingLogic["state"];
  processText: LandingLogic["processText"];
  onEnrichChange: LandingLogic["onEnrichChange"];
  setDateFilterFromTimestamp: LandingLogic["setDateFilterFromTimestamp"];
}

interface DashboardKindleClippingsImportOverlayLogicState {
  processState: TaskState;
  processError: string | null;
  saveState: TaskState;
  saveError: string | null;
}

export class DashboardKindleClippingsImportOverlayLogic extends Logic<
  { initialInputs: DashboardKindleClippingsImportOverlayLogicDependencies },
  DashboardKindleClippingsImportOverlayLogicState
> {
  private didProcess = false;
  private submittedAt?: number;

  constructor(deps: {
    initialInputs: DashboardKindleClippingsImportOverlayLogicDependencies;
  }) {
    super({
      deps,

      initialState: {
        processState: "pristine",
        processError: null,
        saveState: "pristine",
        saveError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (this.didProcess) {
      return;
    }
    this.didProcess = true;
    this.currentInputs.onEnrichChange(true);
    if (this.currentInputs.previousManualImportStartedAt != null) {
      this.currentInputs.setDateFilterFromTimestamp(
        this.currentInputs.previousManualImportStartedAt + 1,
      );
    }
    await this.executeTask("process", () =>
      this.currentInputs.processText(this.currentInputs.sourceText),
    );
  }

  handleImport = async (): Promise<void> => {
    const landingState = this.currentInputs.landingState;
    if (
      this.signal.aborted ||
      this.submittedAt === this.currentInputs.manualImportStartedAt ||
      !landingState.parsed ||
      !landingState.canExport ||
      this.state.saveState === "running"
    ) {
      return;
    }

    const parsed = landingState.parsed;
    const inputs = this.currentInputs;
    this.submittedAt = inputs.manualImportStartedAt;
    const signal = this.signal;
    const { globalLogic } = inputs.uiContext;
    const userId = globalLogic.state.user?.id;
    // The save finishes for its account. Another account must not see it.
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    const request = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => error });
    const attempt = <A>(run: () => A) =>
      Effect.try({ try: run, catch: (error) => error });
    await this.executeTask("save", () =>
      Effect.gen({ self: this }, function* () {
        const dashboardImport = yield* request(() =>
          inputs.uiContext.uiCapabilities.kindleImport.loadDashboardImport(),
        );
        const preparedImport = yield* request(() =>
          dashboardImport.prepareDashboardImport({
            state: {
              savedAt: inputs.manualImportStartedAt,
              previousManualImportStartedAt:
                inputs.previousManualImportStartedAt,
              parsed,
              bookMetadata: inputs.tool.getBookMetadataForStorage(
                landingState.books,
              ),
            },
            contentLookup: inputs.uiContext.bgModules.pageInteractions,
          }),
        );

        const skippedBooksMessage = yield* attempt(() => {
          if (!isSameAccount()) return null;
          globalLogic.addContentEntitiesAndReferencesToCache({
            entities: preparedImport.contentEntities,
            referencesByContentEntityId:
              preparedImport.referencesByContentEntityId,
          });
          return dashboardImport.formatSkippedBooksMessage(
            preparedImport.skippedBooks,
          );
        });
        if (skippedBooksMessage) {
          this.emitMessage("yellow", skippedBooksMessage);
        }

        yield* request(() =>
          globalLogic.runWithTabBlocking(() =>
            dashboardImport.savePreparedDashboardImport({
              importData: preparedImport,
              cloudFunctions: {
                callFunction: (_name, input) =>
                  inputs.uiContext.bgModules.pageInteractions.saveContentEntityBatch(
                    { ...input, expectedUserId: userId },
                  ),
              },
            }),
          ),
        );
        yield* attempt(() => {
          if (!isSameAccount()) return;
          globalLogic.addContentEntitiesToCache(
            dashboardImport.updateDashboardImportContentEntitySaveState({
              contentEntitiesById: globalLogic.state.contentEntities,
              importContentEntityIds: preparedImport.importContentEntityIds,
            }),
          );
        });
        // Without a new time, the next import tries the skipped books again.
        if (userId && preparedImport.skippedBooks.length === 0)
          yield* request(() =>
            inputs.uiContext.bgModules.kindleClippingsTool.saveLastManualImportStartedAt(
              { userId, startedAt: inputs.manualImportStartedAt },
            ),
          );
        if (signal.aborted) return;
        if (isSameAccount())
          this.emitMessage("green", "Imported Kindle clippings into Memex.");
        yield* attempt(() => inputs.onClose());
      }).pipe(
        Effect.mapError((error) => {
          this.submittedAt = undefined;
          this.captureImportError(error, inputs.uiContext);
          const message =
            error instanceof Error
              ? error.message
              : "Failed to import Kindle clippings.";
          // The import stopped between its steps, and the person must know it.
          if (isSameAccount() || isAccountChangedError(error))
            this.emitMessage("red", message);
          return new Error(message, { cause: error });
        }),
        Effect.uninterruptible,
      ),
    );
  };

  private captureImportError(
    error: unknown,
    { bgModules }: Pick<ExtUIContextType, "bgModules">,
  ): void {
    bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Failed to import Kindle clippings",
        errorClass: "yellow",
      },
    });
  }

  private emitMessage(
    errorCategory: "green" | "yellow" | "red",
    message: string,
  ): void {
    this.currentInputs.uiContext.events.emitDetached({
      type: "showError",
      errorCategory,
      message,
    });
  }
}
