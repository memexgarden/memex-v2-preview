import { Effect, Semaphore } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  ChatGptComposerEvent,
  ChatGptComposerRemoteInterface,
  ComposerAttachment,
  ComposerReference,
  ComposerServiceInterface,
} from "../types";

function buildAttachment(reference: ComposerReference): ComposerAttachment {
  const source =
    reference.kind === "search"
      ? reference.sourceUrl
      : reference.metadata.share_url;
  if (typeof source !== "string" || !source) {
    throw new Error("The Memex item has no source reference.");
  }
  const excerpts =
    reference.kind === "search"
      ? [reference.text]
      : ["text", "transcript", "summary", "description"]
          .map((key) => reference.metadata[key])
          .filter(
            (value): value is string =>
              typeof value === "string" && !!value.trim(),
          );
  return {
    type: "text",
    text: [
      reference.title,
      `Source: ${source}`,
      ...(reference.kind === "search"
        ? []
        : [`Memex content ID: ${reference.id}`]),
      ...new Set(excerpts),
    ].join("\n\n"),
    _meta: {
      "openai/title": reference.title,
      "memex/contentId": reference.id,
    },
  };
}

export class ChatGptComposerBackgroundLogic extends LogicWithRPC<
  { composerService?: ComposerServiceInterface },
  Record<string, never>,
  ChatGptComposerEvent,
  ChatGptComposerRemoteInterface
> {
  /** Each update reads the list of the host and writes it back. */
  private readonly updateLock = Semaphore.makeUnsafe(1);

  remoteInterface: ChatGptComposerRemoteInterface = this.createRemoteInterface({
    hasHostConnection: this.hasHostConnection,
    isAvailable: this.isAvailable,
    addReference: this.addReference,
    events: this.events,
  });

  constructor(deps: { composerService?: ComposerServiceInterface }) {
    super({ deps, initialState: {} });
  }

  async hasHostConnection(): Promise<boolean> {
    return !!this.deps.composerService;
  }

  isAvailable(): Promise<boolean> {
    const service = this.deps.composerService;
    if (!service) return Promise.resolve(false);
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        service.getContext().pipe(Effect.map(({ available }) => available)),
        signal,
      ),
    );
  }

  /** An addition that the user started finishes, also after its caller closes. */
  addReference(reference: ComposerReference): Promise<void> {
    return runBoundaryEffect(
      this.updateLock.withPermit(this.addReferenceEffect(reference)),
    );
  }

  private addReferenceEffect(
    reference: ComposerReference,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const service = this.deps.composerService;
      if (!service) {
        return yield* Effect.fail(
          new Error("The ChatGPT composer is unavailable."),
        );
      }
      const context = yield* service.getContext();
      if (!context.available) {
        return yield* Effect.fail(
          new Error("This host does not support composer attachments."),
        );
      }
      const attachment = yield* Effect.try({
        try: () => buildAttachment(reference),
        catch: (error) => error,
      });
      // Read the host's current selection so removed attachments stay removed.
      const content = context.content.filter(
        (item) => item._meta["memex/contentId"] !== reference.id,
      );
      yield* service.updateContext([...content, attachment]);
    });
  }
}
