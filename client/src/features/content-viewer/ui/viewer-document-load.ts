import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { resolveViewerBackend } from "../utils/registry";
import {
  destroyDocumentIfPossible,
  ensureViewerAuthSession,
  getCanonicalViewerContentEntityId,
  getContentViewerStorage,
  setCurrentPdfUnsavedReferenceForViewer,
  shouldReplaceViewerUrlWithContentId,
} from "./page-document-helpers";
import type { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";

/** The members of the viewer page Logic that loading a document drives. */
export type ViewerDocumentLoadViewer = Pick<
  ContentViewerPageLogic,
  | "setLoadState"
  | "setLoadError"
  | "setFileRequest"
  | "setBackendContentEntity"
  | "setResolution"
  | "setDocumentRenderCycle"
  | "setViewerNotesSharedResourceId"
  | "globalLogicRef"
  | "bgModulesRef"
  | "eventsRef"
  | "viewerAuthSessionPromiseRef"
  | "rememberViewerAuthSession"
  | "rememberLoadedDocument"
>;

/**
 * Resolves the viewer's backend and document for the current inputs, loads its
 * notes and records the result on the viewer. The inputs and the selected
 * local file are the values when the load started.
 */
export function loadViewerDocumentEffect(
  params: {
    viewer: ViewerDocumentLoadViewer;
    inputs: ContentViewerPageInputs;
    selectedLocalFile: File | null;
    startSharedReaderInviteClaim: (token: string) => Promise<boolean> | null;
  },
  loadSignal: AbortSignal,
): Effect.Effect<void, unknown> {
  const {
    contentId,
    demoId,
    url,
    viewerPublicToken,
    viewerPublicNoteId,
    viewerSharedResourceId,
    context,
    searchParams,
    setSearchParams,
    onSavedContentEntityId,
  } = params.inputs;
  const { selectedLocalFile } = params;
  const startSharedReaderInviteClaim = (token: string) =>
    params.startSharedReaderInviteClaim(token);
  const {
    setLoadState,
    setLoadError,
    setFileRequest,
    setBackendContentEntity,
    setResolution,
    setDocumentRenderCycle,
    setViewerNotesSharedResourceId,
    globalLogicRef,
    bgModulesRef,
    eventsRef,
    viewerAuthSessionPromiseRef,
  } = params.viewer;

  const loadViewerNotesEffect = (
    currentContentEntityId: string,
    force?: boolean,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      setViewerNotesSharedResourceId(viewerSharedResourceId ?? null);
      if (loadSignal.aborted) {
        return;
      }
      const publicTokenForNotes =
        viewerPublicToken ?? (viewerSharedResourceId ? null : undefined);
      const references = yield* Effect.tryPromise({
        try: () =>
          viewerSharedResourceId
            ? globalLogicRef.current.loadNotesForContentId(
                currentContentEntityId,
                force,
                publicTokenForNotes,
                viewerSharedResourceId,
                viewerPublicNoteId,
              )
            : globalLogicRef.current.loadNotesForContentId(
                currentContentEntityId,
                force,
                publicTokenForNotes,
                undefined,
                viewerPublicNoteId,
              ),
        catch: (error) => error,
      });
      if (loadSignal.aborted) {
        return;
      }
      const sharedResourceId =
        references?.sharedNoteSources?.[0]?.sharedResourceId;
      setViewerNotesSharedResourceId(sharedResourceId ?? null);
      eventsRef.current.emitDetached({ type: "rerenderHighlights" });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (loadSignal.aborted) {
            return;
          }
          context.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "content-viewer:load-notes",
              errorClass: "yellow",
            },
          });
          context.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load viewer notes.",
          });
        }),
      ),
    );

  const scheduleViewerNotesLoad = (
    currentContentEntityId: string,
    force?: boolean,
  ) => {
    void runTask({
      name: "loadViewerNotes",
      signal: loadSignal,
      deps: { services: context.services },
      task: () => loadViewerNotesEffect(currentContentEntityId, force),
    });
  };

  return Effect.gen(function* () {
    setLoadState("running");
    setLoadError(null);
    setFileRequest(null);
    setBackendContentEntity(null);
    setResolution(null);
    setDocumentRenderCycle(0);
    setCurrentPdfUnsavedReferenceForViewer({
      globalLogic: globalLogicRef.current,
      pageInteractions: bgModulesRef.current.pageInteractions,
      resolvedDocument: null,
    });
    globalLogicRef.current.setViewerStorageReady(false);

    const sharedInviteClaimPromise = viewerPublicToken
      ? startSharedReaderInviteClaim(viewerPublicToken)
      : null;
    let viewerUser: { id: string } | null = null;

    if (!viewerPublicToken && !viewerPublicNoteId) {
      if (!viewerAuthSessionPromiseRef.current) {
        const authSessionPromise = ensureViewerAuthSession(
          bgModulesRef.current,
        ).catch((error) => {
          if (viewerAuthSessionPromiseRef.current === authSessionPromise) {
            params.viewer.rememberViewerAuthSession(null);
          }
          throw error;
        });
        params.viewer.rememberViewerAuthSession(authSessionPromise);
      }
      const authPromise = viewerAuthSessionPromiseRef.current;
      viewerUser = authPromise
        ? yield* Effect.tryPromise({
            try: () => authPromise,
            catch: (error) => error,
          })
        : null;
      if (loadSignal.aborted) {
        return;
      }
    }

    const backendResolution = yield* Effect.tryPromise({
      try: () =>
        resolveViewerBackend({
          contentId,
          demoId,
          url,
          publicNoteId: viewerPublicNoteId,
          publicToken: viewerPublicToken,
          sharedResourceId: viewerSharedResourceId,
          runtimeConfig: context.services.runtimeConfig,
          bgModules: bgModulesRef.current,
        }),
      catch: (error) => error,
    });
    if (loadSignal.aborted) {
      return;
    }

    setBackendContentEntity(backendResolution.contentEntity ?? null);

    const scheduleInviteClaimNotesRefresh = (
      currentContentEntityId: string,
    ) => {
      if (!viewerPublicToken || !sharedInviteClaimPromise) {
        return;
      }

      void runTask({
        name: "refreshViewerNotesAfterInviteClaim",
        signal: loadSignal,
        deps: { services: context.services },
        task: () =>
          Effect.gen(function* () {
            const claimed = yield* Effect.tryPromise({
              try: () => sharedInviteClaimPromise,
              catch: (error) => error,
            });
            if (!claimed || loadSignal.aborted) {
              return;
            }
            scheduleViewerNotesLoad(currentContentEntityId, true);
          }),
      });
    };

    if (backendResolution.contentEntity?.type === "pdf") {
      const currentContentEntityId = getCanonicalViewerContentEntityId(
        backendResolution.contentEntity,
      );
      globalLogicRef.current.addContentEntitiesToCache([
        backendResolution.contentEntity,
      ]);
      globalLogicRef.current.activateViewerContent(currentContentEntityId, {
        publicToken: viewerPublicToken ?? undefined,
      });
      scheduleViewerNotesLoad(currentContentEntityId);
    }

    const documentResolution = yield* Effect.tryPromise({
      try: () =>
        backendResolution.backend
          .resolveDocument({
            contentId,
            demoId,
            url,
            contentEntity: backendResolution.contentEntity,
            localFile: selectedLocalFile,
            publicToken: viewerPublicToken,
            sharedResourceId: viewerSharedResourceId,
            userId: viewerUser?.id,
            runtimeConfig: context.services.runtimeConfig,
            bgModules: bgModulesRef.current,
            services: {
              pdfSource: {
                fetchPdfSource: (sourceUrl) =>
                  Effect.runPromise(
                    context.services.pdfSource.fetchPdfSource(
                      sourceUrl,
                      loadSignal,
                    ),
                    { signal: loadSignal },
                  ),
              },
            },
            storage: getContentViewerStorage(context),
          })
          .then((resolution) => {
            // An interrupted Effect no longer receives a late document.
            if (resolution.status !== "requires-user-file") {
              const release = () =>
                destroyDocumentIfPossible(resolution.resolvedDocument.document);
              if (loadSignal.aborted) release();
              else
                loadSignal.addEventListener("abort", release, { once: true });
            }
            return resolution;
          }),
      catch: (error) => error,
    });

    if (loadSignal.aborted) {
      return;
    }

    if (documentResolution.status === "requires-user-file") {
      params.viewer.rememberLoadedDocument(null);
      setCurrentPdfUnsavedReferenceForViewer({
        globalLogic: globalLogicRef.current,
        pageInteractions: bgModulesRef.current.pageInteractions,
        resolvedDocument: null,
      });
      setResolution(null);
      setLoadState("error");
      setFileRequest(documentResolution.fileRequest);
      setLoadError(documentResolution.fileRequest.message);
      globalLogicRef.current.setViewerStorageReady(false);
      return;
    }

    const { resolvedDocument } = documentResolution;

    params.viewer.rememberLoadedDocument({
      entityId: resolvedDocument.entity.id,
      sourceUrl: resolvedDocument.sourceUrl,
    });
    setCurrentPdfUnsavedReferenceForViewer({
      globalLogic: globalLogicRef.current,
      pageInteractions: bgModulesRef.current.pageInteractions,
      resolvedDocument,
    });

    globalLogicRef.current.addContentEntitiesToCache([resolvedDocument.entity]);
    const currentContentEntityId = getCanonicalViewerContentEntityId(
      resolvedDocument.entity,
    );
    globalLogicRef.current.activateViewerContent(currentContentEntityId, {
      publicToken: viewerPublicToken ?? undefined,
      readyForStorageOps: true,
    });
    scheduleViewerNotesLoad(currentContentEntityId);
    scheduleInviteClaimNotesRefresh(currentContentEntityId);

    setResolution({
      backend: backendResolution.backend,
      resolvedDocument,
    });
    setLoadState("success");

    if (
      !viewerPublicToken &&
      shouldReplaceViewerUrlWithContentId({
        contentId,
        url,
        entity: resolvedDocument.entity,
      })
    ) {
      const nextContentId = getCanonicalViewerContentEntityId(
        resolvedDocument.entity,
      );
      if (onSavedContentEntityId) {
        onSavedContentEntityId(nextContentId);
        return;
      }

      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("contentId", nextContentId);
      nextParams.delete("url");
      setSearchParams(nextParams, { replace: true });
    }
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (loadSignal.aborted) {
          return;
        }

        params.viewer.rememberLoadedDocument(null);
        setResolution(null);
        setLoadState("error");
        setLoadError(error instanceof Error ? error.message : String(error));
        globalLogicRef.current.setViewerStorageReady(false);
        context.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "content-viewer:load-document",
            errorClass: "red",
          },
        });
      }),
    ),
  );
}
