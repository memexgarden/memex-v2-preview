import { Effect, Result } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  SubstackImportBackgroundEvent,
  SubstackImportBackgroundRemoteInterface,
  SubstackImportBackgroundState,
  SubstackImportInput,
} from "./types";
import type {
  SubstackBrowserParser,
  SubstackPostArtifact,
} from "@/features/substack2markdown/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SubstackImportBrowserServiceInterface,
  SubstackImportHttpServiceInterface,
} from "../services/types";

export interface SubstackImportBackgroundDeps extends Pick<
  BackgroundModuleDeps,
  "services"
> {
  browserService: SubstackImportBrowserServiceInterface;
  httpService: SubstackImportHttpServiceInterface;
  loadParser(): Promise<SubstackBrowserParser>;
}

function initialCounts(): SubstackImportBackgroundState["counts"] {
  return {
    discovered: 0,
    attempted: 0,
    imported: 0,
    skipped: 0,
    failed: 0,
  };
}

function initialProgress(): SubstackImportBackgroundState {
  return {
    status: "pristine",
    counts: initialCounts(),
    lastError: null,
    currentUrl: null,
    currentTitle: null,
    lastSuccessfulSyncAt: null,
  };
}

function parsePublishedAt(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function extensionOriginPattern(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}/*`;
}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const parse = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

export class SubstackImportBackgroundLogic extends LogicWithRPC<
  SubstackImportBackgroundDeps,
  SubstackImportBackgroundState,
  SubstackImportBackgroundEvent,
  SubstackImportBackgroundRemoteInterface
> {
  remoteInterface: SubstackImportBackgroundRemoteInterface =
    this.createRemoteInterface({
      events: this.events,
      getStatus: this.getStatus,
      importFromUrl: this.importFromUrl,
    });

  constructor(deps: SubstackImportBackgroundDeps) {
    super({
      deps,
      initialState: initialProgress(),
    });
  }

  private owner?: string;
  private progress = initialProgress();

  private currentOwner() {
    return Effect.tryPromise({
      try: () => this.deps.services.auth.getCurrentUser(),
      catch: (error) => error,
    }).pipe(Effect.map((user) => user?.uid));
  }

  getStatus(): Promise<SubstackImportBackgroundState> {
    return this.withRpcReadSignal((signal) =>
      Effect.runPromise(
        this.currentOwner().pipe(
          Effect.map((userId) =>
            userId && userId === this.owner ? this.progress : initialProgress(),
          ),
          Effect.tapError((error) =>
            Effect.sync(() =>
              this.deps.services.errorHandling.captureError(error, {
                context: "substack-import:read-status",
                errorClass: "yellow",
              }),
            ),
          ),
        ),
        { signal },
      ),
    );
  }

  private setupRuntimeMessageListeners(): void {
    const signal = this.signal;
    const unsubscribe = this.deps.browserService.listenForStartImport(
      (message, sendResponse) => {
        if (signal.aborted) return false;
        void this.importFromUrl({
          url: String(message.url ?? ""),
          mode: message.mode,
          limit: typeof message.limit === "number" ? message.limit : undefined,
          since: typeof message.since === "string" ? message.since : null,
        })
          .then((state) =>
            sendResponse({
              status: state.status === "error" ? "error" : "success",
              message: state.lastError ?? undefined,
            }),
          )
          .catch((error) =>
            sendResponse({
              status: "error",
              message: normalizeErrorMessage(error),
            }),
          );
        return true;
      },
    );
    this.registerCleanup(unsubscribe);
  }

  private setImportState(
    updates: Partial<SubstackImportBackgroundState>,
  ): void {
    this.progress = { ...this.progress, ...updates };
    if (this.signal.aborted) return;
    this.setState(this.progress);
    this.events.emitDetached({
      type: "statusChanged",
      state: this.progress,
    });
  }

  private ensureHostPermission(url: string): Effect.Effect<void, unknown> {
    const { browserService } = this.deps;
    return Effect.gen(function* () {
      const origin = yield* parse(() => extensionOriginPattern(url));
      if (yield* request(() => browserService.hasHostPermission(origin))) {
        return;
      }
      if (
        !(yield* request(() => browserService.requestHostPermission(origin)))
      ) {
        yield* Effect.fail(
          new Error(`Substack import requires access to ${origin}`),
        );
      }
    });
  }

  // The parsers (cheerio, fast-xml-parser, marked, turndown) load on the
  // first import, so they stay out of the web app's first load.
  private async loadSubstack2Markdown(): Promise<SubstackBrowserParser> {
    try {
      return await this.deps.loadParser();
    } catch (error) {
      this.deps.services.errorHandling.captureError(error, {
        context: "substack-import:load-substack2markdown",
        errorClass: "red",
      });
      throw error;
    }
  }

  private async saveArtifact(
    artifact: SubstackPostArtifact,
  ): Promise<ContentEntity> {
    const response = await this.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      {
        data: {
          type: "substack",
          url: artifact.canonicalUrl,
          title: artifact.title,
          description: artifact.description,
          author: artifact.author,
          published_at: parsePublishedAt(artifact.publishedText),
          html: artifact.cleanedHtml,
        },
      },
    );
    return response.entity;
  }

  importFromUrl(
    input: SubstackImportInput,
  ): Promise<SubstackImportBackgroundState> {
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const userId = yield* this.currentOwner();
        if (!userId) return yield* Effect.fail(new AccountChangedError());
        if (this.progress.status === "running") {
          return yield* Effect.fail(
            new Error("A Substack import is already running"),
          );
        }
        if (!input.url.trim())
          return yield* Effect.fail(new Error("Substack URL is required"));
        if (this.owner !== userId) this.progress = initialProgress();
        this.owner = userId;
        return yield* this.runImport(input);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.deps.services.errorHandling.captureError(error, {
              context: "substack-import:start",
              errorClass: "yellow",
            }),
          ),
        ),
        Effect.uninterruptible,
      ),
    );
  }

  private runImport(
    input: SubstackImportInput,
  ): Effect.Effect<SubstackImportBackgroundState, unknown> {
    return Effect.gen({ self: this }, function* () {
      const url = input.url.trim();
      this.setImportState({
        status: "running",
        counts: initialCounts(),
        lastError: null,
        currentUrl: url,
        currentTitle: null,
      });

      const substack2markdown = yield* request(() =>
        this.loadSubstack2Markdown(),
      );
      const publicationUrl = yield* parse(() =>
        substack2markdown.getPublicationUrl(url),
      );
      yield* this.ensureHostPermission(publicationUrl);
      const verification = yield* request(() =>
        substack2markdown.verifySubstackPublication({
          url: publicationUrl,
          fetchImpl: (fetchUrl, init) =>
            this.deps.httpService.fetchWithCredentials(fetchUrl, init),
          credentials: "include",
        }),
      );
      if (!verification.ok) {
        return yield* Effect.fail(
          new Error(
            verification.reason ||
              "This URL does not look like a Substack publication.",
          ),
        );
      }

      const mode =
        input.mode ??
        ((yield* parse(() => substack2markdown.isPostUrl(url)))
          ? "single-post"
          : input.since
            ? "delta"
            : "backfill");
      const result = yield* request(() =>
        substack2markdown.scrapeSubstackArtifacts({
          url,
          mode,
          since: input.since ?? null,
          limit: input.limit,
          fetchImpl: (fetchUrl, init) =>
            this.deps.httpService.fetchWithCredentials(fetchUrl, init),
          credentials: "include",
        }),
      );

      let lastSaveError: string | null = null;
      let counts: SubstackImportBackgroundState["counts"] = {
        discovered: result.totalUrls,
        attempted: result.attempted,
        imported: 0,
        skipped: result.skipped.length,
        failed: 0,
      };

      for (const artifact of result.artifacts) {
        this.setImportState({
          currentUrl: artifact.canonicalUrl,
          currentTitle: artifact.title,
          counts,
        });
        if ((yield* this.currentOwner()) !== this.owner)
          return yield* Effect.fail(new AccountChangedError());
        const save = yield* Effect.result(
          request(() => this.saveArtifact(artifact)),
        );
        if (Result.isSuccess(save)) {
          counts = {
            ...counts,
            imported: counts.imported + 1,
          };
        } else {
          const error = save.failure;
          this.deps.services.errorHandling.captureError(error, {
            context: "substack-import:save-artifact",
            errorClass: "yellow",
          });
          lastSaveError = normalizeErrorMessage(error);
          counts = {
            ...counts,
            failed: counts.failed + 1,
          };
        }
      }

      for (const skipped of result.skipped.filter(
        (item) => item.reason === "premium_or_inaccessible",
      )) {
        const popup = yield* Effect.result(
          this.deps.browserService.extractHtmlFromPopup(skipped.url),
        );
        if (Result.isFailure(popup)) {
          this.deps.services.errorHandling.captureError(popup.failure, {
            context: "substack-import:open-post",
            errorClass: "yellow",
          });
          continue;
        }
        const html = popup.success;
        const artifact = html
          ? yield* parse(() =>
              substack2markdown.artifactFromHtml({ html, url: skipped.url }),
            )
          : null;
        if (!artifact) continue;
        if ((yield* this.currentOwner()) !== this.owner)
          return yield* Effect.fail(new AccountChangedError());
        const save = yield* Effect.result(
          request(() => this.saveArtifact(artifact)),
        );
        if (Result.isSuccess(save)) {
          counts = {
            ...counts,
            imported: counts.imported + 1,
            skipped: Math.max(0, counts.skipped - 1),
          };
        } else {
          const error = save.failure;
          this.deps.services.errorHandling.captureError(error, {
            context: "substack-import:save-artifact",
            errorClass: "yellow",
          });
          lastSaveError = normalizeErrorMessage(error);
          counts = {
            ...counts,
            failed: counts.failed + 1,
          };
        }
      }

      if (lastSaveError !== null) {
        this.setImportState({
          status: "error",
          counts,
          lastError: `Failed to save ${counts.failed} Substack posts. Last error: ${lastSaveError}`,
          currentUrl: null,
          currentTitle: null,
        });
        return this.progress;
      }

      const lastSuccessfulSyncAt = new Date().toISOString();
      this.setImportState({
        status: "success",
        counts,
        currentUrl: null,
        currentTitle: null,
        lastSuccessfulSyncAt,
      });
      return this.progress;
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.services.errorHandling.captureError(error, {
            context: "substack-import:run",
            errorClass: "yellow",
          });
          this.setImportState({
            status: "error",
            lastError: normalizeErrorMessage(error),
            currentUrl: null,
            currentTitle: null,
          });
          return this.progress;
        }),
      ),
    );
  }

  protected async onInitialize(): Promise<void> {
    this.setupRuntimeMessageListeners();
  }
}
