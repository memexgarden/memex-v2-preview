import { Effect } from "effect";
import type { SkillDetail, SkillMetadata } from "../types";

type SkillMetadataModule = {
  default: SkillMetadata;
};

const metadataModules = import.meta.glob<SkillMetadataModule>(
  "./library/*/metadata.json",
);
const markdownModules = import.meta.glob<string>("./library/*/skill.md", {
  query: "?raw",
  import: "default",
});

function getSkillIdFromPath(path: string, fileName: string): string | null {
  const escapedFileName = fileName.replace(".", "\\.");
  const match = path.match(new RegExp(`/([^/]+)/${escapedFileName}$`));

  return match?.[1] ?? null;
}

const metadataModuleById = Object.fromEntries(
  Object.entries(metadataModules).flatMap(([path, loader]) => {
    const id = getSkillIdFromPath(path, "metadata.json");

    return id == null ? [] : [[id, loader]];
  }),
) as Record<string, () => Promise<SkillMetadataModule>>;

const markdownModuleById = Object.fromEntries(
  Object.entries(markdownModules).flatMap(([path, loader]) => {
    const id = getSkillIdFromPath(path, "skill.md");

    return id == null ? [] : [[id, loader]];
  }),
) as Record<string, () => Promise<string>>;

function normalizeSkillMetadata(metadata: SkillMetadata): SkillMetadata {
  return {
    ...metadata,
    tags: [...metadata.tags].sort((a, b) => a.localeCompare(b)),
  };
}

function readMetadata(
  loader: () => Promise<SkillMetadataModule>,
): Effect.Effect<SkillMetadata, unknown> {
  return Effect.tryPromise({ try: loader, catch: (error) => error }).pipe(
    Effect.map((metadataModule) =>
      normalizeSkillMetadata(metadataModule.default),
    ),
  );
}

export function loadAllSkillMetadata(): Effect.Effect<
  SkillMetadata[],
  unknown
> {
  return Effect.forEach(Object.values(metadataModuleById), readMetadata, {
    concurrency: "unbounded",
  }).pipe(
    Effect.map((skills) =>
      skills.sort((a, b) => a.title.localeCompare(b.title)),
    ),
  );
}

export function loadSkillDetail(
  id: string,
): Effect.Effect<SkillDetail | null, unknown> {
  if (
    !Object.hasOwn(markdownModuleById, id) ||
    !Object.hasOwn(metadataModuleById, id)
  ) {
    return Effect.succeed(null);
  }

  return Effect.all(
    {
      metadata: readMetadata(metadataModuleById[id]),
      markdown: Effect.tryPromise({
        try: () => markdownModuleById[id](),
        catch: (error) => error,
      }),
    },
    { concurrency: "unbounded" },
  );
}
