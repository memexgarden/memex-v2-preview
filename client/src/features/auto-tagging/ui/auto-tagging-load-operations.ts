import { Effect } from "effect";
import type {
  AutoTaggingRuleEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  filterSelectableTags,
  normalizeErrorMessage,
} from "./auto-tagging-manager-helpers";

type GlobalPlugins = ExtUIContextType["globalLogic"]["plugins"];

export interface LoadedTagsAndRules {
  /** The tags that a rule can add, by name. */
  tags: TagEntity[];
  rules: AutoTaggingRuleEntity[];
}

export function loadTagsAndRules(
  deps: {
    globalLogic: {
      plugins: {
        tags: Pick<GlobalPlugins["tags"], "loadAllTagsIntoCache" | "state">;
        autoTagging: Pick<GlobalPlugins["autoTagging"], "loadRulesIntoCache">;
      };
    };
    bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
  },
  params: {
    signal: AbortSignal;
    onLoaded: (data: LoadedTagsAndRules) => void;
    onFailed: (message: string) => void;
  },
): Effect.Effect<void, unknown> {
  const { signal } = params;
  const { tags: tagsPlugin, autoTagging } = deps.globalLogic.plugins;
  return Effect.gen(function* () {
    const [tagsResult, rules] = yield* Effect.all(
      [
        Effect.tryPromise({
          try: () => tagsPlugin.loadAllTagsIntoCache(),
          catch: (error) => error,
        }),
        // Forced: deleting a tag elsewhere changes the rules that add it.
        Effect.tryPromise({
          try: () => autoTagging.loadRulesIntoCache({ force: true }),
          catch: (error) => error,
        }),
      ],
      { concurrency: "unbounded" },
    );
    if (signal.aborted) return;
    const tags = tagsResult ?? Object.values(tagsPlugin.state.tagEntities);
    params.onLoaded({ tags: filterSelectableTags(tags), rules });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Auto-tagging manager load failed",
            errorClass: "red",
          },
        });
        params.onFailed(normalizeErrorMessage(error));
      }),
    ),
  );
}
