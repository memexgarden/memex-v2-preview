import { Effect } from "effect";
import {
  getContentEntityReferenceIds,
  type AnnotationEntity,
  type ContentEntity,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { SidebarLogicDependencies } from "./logic-state";
import {
  compareNewestFirst,
  isOwnAnnotation,
} from "../../utils/selector-annotation-order";
import {
  emitSidebarDashboardEventsEffect,
  type SidebarDashboardEventDeps,
} from "./sidebar-dashboard-events";

type GlobalLogic = SidebarLogicDependencies["globalLogic"];

export type SidebarSelectorNoteDeps = SidebarDashboardEventDeps & {
  globalLogic: Pick<GlobalLogic, "state" | "plugins" | "loadNotesForContentId">;
  bgModules: Pick<SidebarLogicDependencies["bgModules"], "errorHandling">;
};

export const getCachedContentEntity = (
  globalLogic: Pick<GlobalLogic, "state">,
  contentEntityId?: string,
): ContentEntity | undefined => {
  if (!contentEntityId) {
    return undefined;
  }

  return globalLogic.state.contentEntities?.[contentEntityId] as
    ContentEntity | undefined;
};

const getReferenceIdsForAnnotation = (
  globalLogic: Pick<GlobalLogic, "state">,
  annotation: AnnotationEntity,
): string[] => [
  ...new Set([
    ...(annotation.reference_content_ids ?? []),
    ...getContentEntityReferenceIds(
      globalLogic.state.referencesByContentEntityId?.[annotation.id]
        ?.contentEntityIds,
    ),
  ]),
];

const getOwnSelectorAnnotations = (
  globalLogic: Pick<GlobalLogic, "state" | "plugins">,
  selectorId: string,
): AnnotationEntity[] =>
  globalLogic.plugins.highlightAnchoring
    .findAnnotationsBySelectorId(selectorId)
    .filter((annotation) =>
      isOwnAnnotation(annotation, globalLogic.state.user?.id),
    )
    .sort(compareNewestFirst);

const resolveExistingSelectorNoteEffect = (
  deps: Pick<SidebarSelectorNoteDeps, "signal" | "globalLogic" | "bgModules">,
  selectorId: string,
): Effect.Effect<AnnotationEntity | undefined> =>
  Effect.gen(function* () {
    const { signal } = deps;
    const cachedAnnotation = getOwnSelectorAnnotations(
      deps.globalLogic,
      selectorId,
    )[0];
    if (cachedAnnotation != null) {
      return cachedAnnotation;
    }

    const selector = getCachedContentEntity(deps.globalLogic, selectorId);
    if (selector?.type !== "selector") {
      return undefined;
    }

    return yield* Effect.tryPromise({
      try: () =>
        deps.globalLogic.loadNotesForContentId(
          (selector as SelectorEntity).target_id,
          true,
        ),
      catch: (error) => error,
    }).pipe(
      Effect.match({
        onSuccess: () =>
          getOwnSelectorAnnotations(deps.globalLogic, selectorId)[0],
        onFailure: (error) => {
          // The lookup only finds a note to reopen. A new note still works.
          if (!signal.aborted) {
            deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "sidebar:resolve-existing-selector-note",
                errorClass: "yellow",
              },
            });
          }
          return undefined;
        },
      }),
    );
  });

const resolveSelectorNotesContentId = (
  globalLogic: Pick<GlobalLogic, "state">,
  selectorId: string,
  annotation: AnnotationEntity,
): string | undefined => {
  const selector = getCachedContentEntity(globalLogic, selectorId);
  if (selector?.type === "selector") {
    return (selector as SelectorEntity).target_id;
  }

  return getReferenceIdsForAnnotation(globalLogic, annotation).find(
    (referenceId) => referenceId !== selectorId,
  );
};

/**
 * Adds a highlight to a note: a new note opens the newest own note of the
 * highlight when there is one, otherwise the highlight goes to the editor.
 */
export function addSelectorReferenceEffect(
  deps: SidebarSelectorNoteDeps,
  event: Extract<ExtUIEvent, { type: "selectorReferenceAddRequested" }>,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const routing =
      event.shiftKey === true ? "last-active-editor" : event.routing;
    const existingSelectorNote =
      routing === "new-note"
        ? yield* resolveExistingSelectorNoteEffect(deps, event.selectorId)
        : undefined;
    if (deps.signal.aborted) {
      return;
    }
    if (existingSelectorNote != null) {
      yield* emitSidebarDashboardEventsEffect(deps, {
        dashboardEvents: [
          {
            type: "showNotes",
            contentEntityId: resolveSelectorNotesContentId(
              deps.globalLogic,
              event.selectorId,
              existingSelectorNote,
            ),
            initialEditNoteId: existingSelectorNote.id,
          } as ExtUIEvent,
        ],
      });
      return;
    }

    yield* emitSidebarDashboardEventsEffect(deps, {
      dashboardEvents: [
        {
          type: "dashboardMentionRequested",
          target: "notes",
          contentEntityId: event.selectorId,
          contentEntity: getCachedContentEntity(
            deps.globalLogic,
            event.selectorId,
          ),
          routing,
        } as ExtUIEvent,
      ],
    });
  });
}
