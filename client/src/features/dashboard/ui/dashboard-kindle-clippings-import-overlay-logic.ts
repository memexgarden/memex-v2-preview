import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { KindleClippingsToolModule } from "@/features/kindle-clippings/types";
import type { KindleDashboardImportModule } from "@/features/kindle-import/types";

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
      !landingState.parsed ||
      !landingState.canExport ||
      this.state.saveState === "running"
    ) {
      return;
    }

    const parsed = landingState.parsed;
    await this.executeTask("save", async () => {
      const signal = this.signal;
      try {
        const dashboardImport = await this.loadKindleDashboardImport();
        const preparedImport = await dashboardImport.prepareDashboardImport({
          savedAt: this.currentInputs.manualImportStartedAt,
          manualImportStartedAt: this.currentInputs.manualImportStartedAt,
          previousManualImportStartedAt:
            this.currentInputs.previousManualImportStartedAt,
          parsed,
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's import finishes also after the overlay closes.
          bookMetadata: this.currentInputs.tool.getBookMetadataForStorage(
            landingState.books,
          ),
        });

        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the imported books go into the global content cache also after the overlay closes.
        this.currentInputs.uiContext.globalLogic.addContentEntitiesAndReferencesToCache(
          {
            entities: preparedImport.contentEntities,
            referencesByContentEntityId:
              preparedImport.referencesByContentEntityId,
          },
        );
        const skippedBooksMessage = dashboardImport.formatSkippedBooksMessage(
          preparedImport.skippedBooks,
        );
        if (skippedBooksMessage) {
          this.emitMessage("yellow", skippedBooksMessage);
        }

        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's import is saved also after the overlay closes.
        await this.currentInputs.uiContext.globalLogic.runWithTabBlocking(() =>
          dashboardImport.savePreparedDashboardImport({
            importData: preparedImport,
            cloudFunctions: {
              callFunction: (_name, input) =>
                this.currentInputs.uiContext.bgModules.pageInteractions.saveContentEntityBatch(
                  input,
                ),
            },
            contentLookup: {
              getContentEntities: ({ contentIds }) =>
                this.currentInputs.uiContext.bgModules.pageInteractions.getContentEntities(
                  { contentIds },
                ),
            },
          }),
        );
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the cached books get their saved state also after the overlay closes.
        this.currentInputs.uiContext.globalLogic.addContentEntitiesToCache(
          dashboardImport.updateDashboardImportContentEntitySaveState({
            contentEntitiesById:
              this.currentInputs.uiContext.globalLogic.state.contentEntities,
            importContentEntityIds: preparedImport.importContentEntityIds,
          }),
        );
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the time of the saved import is stored also after the overlay closes, so the next import starts from it.
        await this.currentInputs.uiContext.bgModules.kindleClippingsTool.saveLastManualImportStartedAt(
          this.currentInputs.manualImportStartedAt,
        );
        if (signal.aborted) return;
        this.emitMessage("green", "Imported Kindle clippings into Memex.");
        this.currentInputs.onClose();
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to import Kindle clippings.";
        this.emitMessage("red", message);
        throw new Error(message);
      }
    });
  };

  /** The import code loads only when the person imports. */
  private async loadKindleDashboardImport(): Promise<KindleDashboardImportModule> {
    const { uiContext } = this.currentInputs;
    try {
      return await uiContext.uiCapabilities.kindleImport.loadDashboardImport();
    } catch (error) {
      uiContext.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "Failed to load the Kindle import",
          errorClass: "yellow",
        },
      });
      throw error;
    }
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
