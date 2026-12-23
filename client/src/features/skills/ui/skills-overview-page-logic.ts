import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import type { SkillMetadata } from "../types";

export interface SkillsOverviewState {
  skills: SkillMetadata[];
  filteredSkills: SkillMetadata[];
  availableTags: string[];
  selectedTags: string[];
  query: string;
  isQueryInvalid: boolean;
  loadState: TaskState;
  loadError: string | null;
}

function getOverviewState(params: {
  skills: SkillMetadata[];
  query: string;
  selectedTags: string[];
  loadState: TaskState;
  loadError: string | null;
}): SkillsOverviewState {
  const query = params.query.trim();
  let queryRegex: RegExp | null = null;

  if (query.length > 0) {
    try {
      queryRegex = new RegExp(query, "i");
    } catch {
      return {
        ...params,
        filteredSkills: [],
        availableTags: Array.from(
          new Set(params.skills.flatMap((skill) => skill.tags)),
        ).sort((a, b) => a.localeCompare(b)),
        isQueryInvalid: true,
      };
    }
  }

  return {
    ...params,
    filteredSkills: params.skills.filter((skill) => {
      if (
        params.selectedTags.length > 0 &&
        !params.selectedTags.every((tag) => skill.tags.includes(tag))
      ) {
        return false;
      }
      return (
        queryRegex == null ||
        queryRegex.test(
          [skill.title, skill.description, ...skill.tags].join(" "),
        )
      );
    }),
    availableTags: Array.from(
      new Set(params.skills.flatMap((skill) => skill.tags)),
    ).sort((a, b) => a.localeCompare(b)),
    isQueryInvalid: false,
  };
}

export class SkillsOverviewPageLogic extends Logic<
  Record<string, never>,
  SkillsOverviewState
> {
  constructor(deps: Record<string, never>) {
    super({
      deps,
      initialState: getOverviewState({
        skills: [],
        query: "",
        selectedTags: [],
        loadState: "pristine",
        loadError: null,
      }),
    });
  }

  protected async onInitialize(): Promise<void> {
    await this.executeTask("load", () => this.loadSkillsEffect());
  }

  private loadSkillsEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { loadAllSkillMetadata } = yield* Effect.tryPromise({
        try: () => import("../utils/library"),
        catch: (error) => error,
      });
      const skills = yield* Effect.tryPromise({
        try: () => loadAllSkillMetadata(),
        catch: (error) => error,
      });
      this.replaceFilters({ skills });
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => this.replaceFilters({ skills: [] })),
      ),
    );
  }

  setQuery = (query: string) => this.replaceFilters({ query });
  /** Keeps typing in the search field away from page-level key handlers. */
  isolateSearchKeyEvent = (event: {
    stopPropagation(): void;
    nativeEvent: { stopImmediatePropagation(): void };
  }) => {
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
  };

  toggleTag = (tag: string) => {
    this.replaceFilters({
      selectedTags: this.state.selectedTags.includes(tag) ? [] : [tag],
    });
  };

  clearFilters = () => this.replaceFilters({ query: "", selectedTags: [] });

  private replaceFilters(
    updates: Partial<
      Pick<
        SkillsOverviewState,
        "skills" | "query" | "selectedTags" | "loadState"
      >
    >,
  ) {
    this.setState(
      getOverviewState({
        skills: updates.skills ?? this.state.skills,
        query: updates.query ?? this.state.query,
        selectedTags: updates.selectedTags ?? this.state.selectedTags,
        loadState: updates.loadState ?? this.state.loadState,
        loadError: this.state.loadError,
      }),
    );
  }
}
