import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

type NoteCardRouteDeps = {
  noteId: string;
  publicToken?: string;
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  errorHandling: OptionsContextType["bgModules"]["errorHandling"];
  initialInputs: { cacheEntities: (entities: ContentEntity[]) => void };
};

export class NoteCardRouteLogic extends Logic<
  NoteCardRouteDeps,
  { loadState: TaskState; loadError: string | null; isUnavailable: boolean }
> {
  constructor(deps: NoteCardRouteDeps) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        loadError: null,
        isUnavailable: false,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const { signal } = this;
    await this.executeTask("load", () =>
      Effect.gen({ self: this }, function* () {
        const entities = yield* Effect.tryPromise({
          try: () =>
            this.deps.pageInteractions.getContentEntities(
              {
                contentIds: [this.deps.noteId],
                publicNoteId: this.deps.noteId,
                publicToken: this.deps.publicToken,
              },
              { signal },
            ),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        yield* Effect.try({
          try: () => this.showEntities(entities),
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.deps.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: { context: "web-app:note-load", errorClass: "red" },
            });
          }),
        ),
      ),
    );
  }

  private showEntities(entities: ContentEntity[]): void {
    const isUnavailable = !entities.some(
      (entity) => entity.type === "annotation",
    );
    if (!isUnavailable) this.currentInputs.cacheEntities(entities);
    this.setState({ isUnavailable });
  }
}
