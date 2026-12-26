import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { getPreservedMobileViewerSearch } from "@/features/core/utils/open-in-viewer";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import { isNativeTouchPresentation } from "@/features/core/utils/host-environment";
import type { ToolPageDependencies } from "../tool-page-dependencies";
import {
  runInToolSession,
  type ToolSession,
} from "../../utils/open-tool-session";
import { normalizeWebsiteToolUrl } from "../../utils/website-tool-url";

const PDF_MIME_TYPE = "application/pdf";

function getPdfToolFileError(file: File | null): string | null {
  if (!file) {
    return "Choose a PDF file.";
  }
  const hasPdfMimeType = file.type === PDF_MIME_TYPE;
  const hasPdfExtension = file.name.toLowerCase().endsWith(".pdf");
  return hasPdfMimeType || hasPdfExtension
    ? null
    : "Choose a PDF file to annotate.";
}

function buildPdfToolViewerUrl(input: {
  contentId: string;
  search?: string;
  window?: Window;
}): string {
  const preservedSearch = getPreservedMobileViewerSearch(input.search ?? "");
  const params = new URLSearchParams(preservedSearch);
  params.set("contentId", input.contentId);

  const windowObject =
    input.window ?? (typeof window === "undefined" ? undefined : window);
  if (windowObject && isNativeTouchPresentation(windowObject)) {
    params.set("mobileViewer", "1");
    return `/dashboard?${params.toString().replace(/\+/g, "%20")}`;
  }

  params.delete("contentId");
  const queryString = params.toString().replace(/\+/g, "%20");
  const readPath = buildSharedReadPath({ contentId: input.contentId });
  return `${readPath}${queryString ? `?${queryString}` : ""}`;
}

function getEntityId(entity: ContentEntity): string {
  if (!entity.id) {
    throw new Error("Imported PDF is missing a content ID");
  }
  return entity.id;
}

export interface PdfToolLandingLogicDependencies extends Pick<
  ToolPageDependencies,
  "loadWebPlatform" | "importPdfUrl"
> {
  autoOpen?: boolean;
  window: Window;
}

export interface PdfToolLandingLogicState {
  importError: string | null;
  isAutoOpening: boolean;
  importState: TaskState;
  url: string;
}

export class PdfToolLandingLogic extends Logic<
  { initialInputs: PdfToolLandingLogicDependencies },
  PdfToolLandingLogicState
> {
  private redirectedContentId: string | null = null;

  constructor(deps: { initialInputs: PdfToolLandingLogicDependencies }) {
    const props = deps.initialInputs;
    super({
      deps,

      initialState: {
        importError: null,
        isAutoOpening:
          props.autoOpen === true &&
          typeof props.window !== "undefined" &&
          new URLSearchParams(props.window.location.search).has("openUrl"),
        importState: "pristine",
        url: "",
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (!this.currentInputs.autoOpen) {
      return;
    }

    const currentUrl = new URL(this.currentInputs.window.location.href);
    const openUrl = normalizeWebsiteToolUrl(
      currentUrl.searchParams.get("openUrl") ?? "",
    );
    if (!openUrl) {
      this.setState({ isAutoOpening: false });
      return;
    }

    currentUrl.searchParams.delete("openUrl");
    this.currentInputs.window.history.replaceState(
      this.currentInputs.window.history.state,
      "",
      `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
    );
    this.setState({ url: openUrl });
    void this.importPdf({ url: openUrl });
  }

  importPdfFile = (file: File | null): void => {
    const error = getPdfToolFileError(file);
    if (error || !file) {
      this.setState({ importError: error });
      return;
    }
    void this.importPdf({ localFile: file });
  };

  setUrl = (url: string): void => {
    this.setState({
      url,
      ...(this.state.importError ? { importError: null } : {}),
    });
  };

  submitUrl = (): void => {
    const normalizedUrl = normalizeWebsiteToolUrl(this.state.url);
    if (!normalizedUrl) {
      this.setState({ importError: "Paste a valid public PDF URL." });
      return;
    }
    void this.importPdf({ url: normalizedUrl });
  };

  private async importPdf(params: {
    localFile?: File;
    url?: string;
  }): Promise<void> {
    await this.executeTask("import", () =>
      // A started import finishes after the page closes; only the reader does not open.
      Effect.uninterruptible(this.importPdfEffect(params, this.currentInputs)),
    );
  }

  private importPdfEffect(
    params: { localFile?: File; url?: string },
    {
      loadWebPlatform,
      importPdfUrl,
    }: Pick<
      PdfToolLandingLogicDependencies,
      "loadWebPlatform" | "importPdfUrl"
    >,
  ): Effect.Effect<void, Error> {
    const { signal } = this;
    const importInSession = Effect.fnUntraced(
      { self: this },
      function* ({ bgModules: { pageInteractions }, userId }: ToolSession) {
        const { url } = params;
        if (url) {
          const { libraryEntryId } = yield* Effect.tryPromise({
            try: () =>
              importPdfUrl({ url, pageInteractions, expectedUserId: userId }),
            catch: (error) => error,
          });
          yield* this.openImportedPdfEffect(() => libraryEntryId, signal);
          return;
        }

        const { importPdfToLibrary } = yield* Effect.tryPromise({
          try: () => import("@/features/core/utils/import-pdf-to-library"),
          catch: (error) => error,
        });
        const importedEntity = yield* importPdfToLibrary({
          ...params,
          pageInteractions,
          expectedUserId: userId,
        });
        yield* this.openImportedPdfEffect(
          () => getEntityId(importedEntity),
          signal,
        );
      },
    );
    return runInToolSession({
      loadWebPlatform,
      failureContext: "Failed to import a PDF in the PDF tool",
      work: importInSession,
    }).pipe(
      Effect.mapError((error) => {
        console.error("Failed to import PDF tool file", error);
        this.setState({ isAutoOpening: false });
        return new Error(
          error instanceof Error ? error.message : "Failed to open this PDF.",
        );
      }),
    );
  }

  private openImportedPdfEffect(
    getContentId: () => string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.try({
      try: () => {
        if (!signal.aborted) this.openImportedPdf(getContentId());
      },
      catch: (error) => error,
    });
  }

  private openImportedPdf(contentId: string): void {
    if (this.redirectedContentId === contentId) {
      return;
    }
    this.redirectedContentId = contentId;
    this.currentInputs.window.location.href = buildPdfToolViewerUrl({
      contentId,
      search: this.currentInputs.window.location.search,
      window: this.currentInputs.window,
    });
  }
}
