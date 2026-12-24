import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  AddNoteElement,
  AddNoteMediaRangeElement,
  AddNoteParagraphElement,
  AddNoteReferenceElement,
  AddNoteTextSelectorElement,
  AddNoteToContentInput,
  AddNoteToContentOutput,
  SaveContentInput,
  SaveContentUnsavedReference,
  SaveContentUrlInput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { extractTextFromTiptapJSON } from "@app/common/features/annotations/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

type InlineMark = NonNullable<JSONContent["marks"]>[number];

type ResolvedTarget = {
  contentId: string;
  entity?: ContentEntity;
};

type BuildAnnotationPayloadResult = {
  content: JSONContent;
  relatedContentIds: string[];
  unsavedReferences: SaveContentUnsavedReference[];
};

const MARKDOWN_INLINE_PATTERNS: Array<{
  mark: (match: RegExpExecArray) => InlineMark;
  text: (match: RegExpExecArray) => string;
  pattern: RegExp;
}> = [
  {
    pattern: /`([^`]+)`/,
    text: (match) => match[1],
    mark: () => ({ type: "code" }),
  },
  {
    pattern: /\[([^\]]+)]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
    text: (match) => match[1],
    mark: (match) => ({
      type: "link",
      attrs: {
        href: match[2],
        target: "_blank",
        rel: "noopener noreferrer nofollow",
      },
    }),
  },
  {
    pattern: /\*\*([^*]+)\*\*|__([^_]+)__/,
    text: (match) => match[1] ?? match[2],
    mark: () => ({ type: "bold" }),
  },
  {
    pattern: /~~([^~]+)~~/,
    text: (match) => match[1],
    mark: () => ({ type: "strike" }),
  },
  {
    pattern: /\*([^*\n]+)\*|_([^_\n]+)_/,
    text: (match) => match[1] ?? match[2],
    mark: () => ({ type: "italic" }),
  },
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function assertUrl(value: string, fieldName: string): string {
  try {
    return new URL(value).toString();
  } catch {
    throw new Error(`${fieldName} must be a valid URL`);
  }
}

function assertContentId(value: string): string {
  if (!isUuidString(value)) {
    throw new Error("content_id must be a valid content entity UUID");
  }
  return value;
}

function getReturnedContentEntityId(entity: ContentEntity): string {
  const contentEntityId = (entity as { contentEntityId?: unknown })
    .contentEntityId;
  if (typeof contentEntityId === "string" && contentEntityId.length > 0) {
    return contentEntityId;
  }
  if (typeof entity.id === "string" && entity.id.length > 0) {
    return entity.id;
  }
  throw new Error("Saved content response did not include a content id");
}

function textNode(text: string, marks?: InlineMark[]): JSONContent {
  return {
    type: "text",
    text,
    ...(marks?.length ? { marks } : {}),
  };
}

function parseInlineMarkdown(
  text: string,
  marks: InlineMark[] = [],
): JSONContent[] {
  let best:
    | {
        index: number;
        match: RegExpExecArray;
        mark: InlineMark;
        text: string;
      }
    | undefined;

  for (const pattern of MARKDOWN_INLINE_PATTERNS) {
    const match = pattern.pattern.exec(text);
    if (!match) {
      continue;
    }
    const candidate = {
      index: match.index,
      match,
      mark: pattern.mark(match),
      text: pattern.text(match),
    };
    if (!best || candidate.index < best.index) {
      best = candidate;
    }
  }

  if (!best) {
    return text.length > 0 ? [textNode(text, marks)] : [];
  }

  const before = text.slice(0, best.index);
  const after = text.slice(best.index + best.match[0].length);
  return [
    ...parseInlineMarkdown(before, marks),
    ...parseInlineMarkdown(best.text, [...marks, best.mark]),
    ...parseInlineMarkdown(after, marks),
  ];
}

function paragraphFromLines(lines: string[]): JSONContent {
  const content: JSONContent[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      content.push({ type: "hardBreak" });
    }
    content.push(...parseInlineMarkdown(line));
  });
  return content.length > 0
    ? { type: "paragraph", content }
    : { type: "paragraph" };
}

function isMarkdownBlockStart(line: string): boolean {
  return (
    /^#{1,6}\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^([-*+])\s+/.test(line) ||
    /^\d+\.\s+/.test(line) ||
    /^(```|~~~)/.test(line) ||
    /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)
  );
}

function markdownToTiptapBlocks(markdown: string): JSONContent[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: JSONContent[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const fence = trimmed.match(/^(```|~~~)\s*(\S+)?/);
    if (fence) {
      const fenceMarker = fence[1];
      const language = fence[2];
      const codeLines: string[] = [];
      index += 1;
      while (
        index < lines.length &&
        !lines[index].trim().startsWith(fenceMarker)
      ) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({
        type: "codeBlock",
        attrs: language ? { language } : {},
        content: [textNode(codeLines.join("\n"))],
      });
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({
        type: "heading",
        attrs: { level: heading[1].length },
        content: parseInlineMarkdown(heading[2]),
      });
      index += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed)) {
      blocks.push({ type: "horizontalRule" });
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({
        type: "blockquote",
        content: markdownToTiptapBlocks(quoteLines.join("\n")),
      });
      continue;
    }

    const unorderedListItem = line.match(/^([-*+])\s+(.+)$/);
    if (unorderedListItem) {
      const items: JSONContent[] = [];
      while (index < lines.length) {
        const item = lines[index].match(/^([-*+])\s+(.+)$/);
        if (!item) {
          break;
        }
        items.push({
          type: "listItem",
          content: [paragraphFromLines([item[2]])],
        });
        index += 1;
      }
      blocks.push({ type: "bulletList", content: items });
      continue;
    }

    const orderedListItem = line.match(/^(\d+)\.\s+(.+)$/);
    if (orderedListItem) {
      const items: JSONContent[] = [];
      const start = Number(orderedListItem[1]);
      while (index < lines.length) {
        const item = lines[index].match(/^(\d+)\.\s+(.+)$/);
        if (!item) {
          break;
        }
        items.push({
          type: "listItem",
          content: [paragraphFromLines([item[2]])],
        });
        index += 1;
      }
      blocks.push({
        type: "orderedList",
        attrs: { start },
        content: items,
      });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim().length > 0 &&
      (paragraphLines.length === 0 || !isMarkdownBlockStart(lines[index]))
    ) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push(paragraphFromLines(paragraphLines));
  }

  return blocks.length > 0 ? blocks : [{ type: "paragraph" }];
}

function memexReferenceNode(contentId: string): JSONContent {
  return {
    type: "memex-reference",
    attrs: {
      contentId,
    },
  };
}

function assertTextSelectorElement(
  element: Record<string, unknown>,
): AddNoteTextSelectorElement {
  const text = nonEmptyString(element.text);
  if (!text) {
    throw new Error("text_selector.text is required");
  }
  return { type: "text_selector", text };
}

function assertMediaRangeElement(
  element: Record<string, unknown>,
): AddNoteMediaRangeElement {
  if (
    typeof element.start_time !== "number" ||
    !Number.isFinite(element.start_time)
  ) {
    throw new Error("media_range.start_time must be a finite number");
  }
  if (
    typeof element.end_time !== "number" ||
    !Number.isFinite(element.end_time)
  ) {
    throw new Error("media_range.end_time must be a finite number");
  }
  if (element.end_time <= element.start_time) {
    throw new Error("media_range.end_time must be greater than start_time");
  }
  const text = nonEmptyString(element.text);
  return {
    type: "media_range",
    start_time: element.start_time,
    end_time: element.end_time,
    ...(text ? { text } : {}),
  };
}

function assertParagraphElement(
  element: Record<string, unknown>,
): AddNoteParagraphElement {
  const text = nonEmptyString(element.text);
  if (!text) {
    throw new Error("paragraph.text is required");
  }
  return { type: "paragraph", text };
}

function assertReferenceElement(
  element: Record<string, unknown>,
): AddNoteReferenceElement {
  const url = nonEmptyString(element.url);
  const contentId = nonEmptyString(element.content_id);
  if (url && contentId) {
    throw new Error("reference must include only one of url or content_id");
  }
  return {
    type: "reference",
    ...(url ? { url: assertUrl(url, "url") } : {}),
    ...(contentId ? { content_id: assertContentId(contentId) } : {}),
  };
}

function assertNoteElements(note: unknown): AddNoteElement[] {
  if (!Array.isArray(note)) {
    throw new Error("note must be a markdown string or an array of elements");
  }

  return note.map((element) => {
    if (!isObject(element) || typeof element.type !== "string") {
      throw new Error("Each note element must include a type");
    }

    switch (element.type) {
      case "text_selector":
        return assertTextSelectorElement(element);
      case "media_range":
        return assertMediaRangeElement(element);
      case "paragraph":
        return assertParagraphElement(element);
      case "reference":
        return assertReferenceElement(element);
      default:
        throw new Error(`Unsupported note element type: ${element.type}`);
    }
  });
}

type NoteTarget = { url: string } | { contentId: string };

/** Checks the whole request, so that a refused note saves no page. */
function parseNoteRequest(input: AddNoteToContentInput): {
  target: NoteTarget;
  note: string | AddNoteElement[];
} {
  const url = nonEmptyString(input.url);
  const contentId = nonEmptyString(input.content_id);
  if (url && contentId) {
    throw new Error("Provide only one of url or content_id");
  }
  if (!url && !contentId) {
    throw new Error("One of url or content_id must be provided");
  }
  return {
    target: contentId
      ? { contentId: assertContentId(contentId) }
      : { url: assertUrl(url as string, "url") },
    note:
      typeof input.note === "string"
        ? input.note
        : assertNoteElements(input.note),
  };
}

function assertUserHasContent(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  contentId: string;
}): Effect.Effect<void, unknown> {
  return attempt(() =>
    params.deps.storage.pageInteractions.findUserLibraryEntry({
      userId: params.userId,
      contentEntityId: params.contentId,
    }),
  ).pipe(
    Effect.flatMap((libraryEntry) =>
      libraryEntry
        ? Effect.void
        : Effect.fail(
            new Error(`Content entry not found for id: ${params.contentId}`),
          ),
    ),
  );
}

function saveUrlTarget(params: {
  deps: FunctionHandlerDeps;
  url: string;
  waitForIndexing?: boolean;
}): Effect.Effect<ResolvedTarget, unknown> {
  return Effect.gen(function* () {
    const input: SaveContentUrlInput = { data: { url: params.url } };
    if (params.waitForIndexing !== undefined) {
      input.waitForIndexing = params.waitForIndexing;
    }
    const result = yield* attempt(() =>
      params.deps.pageInteractionsRuntimeWorkflow.saveContentEntityFunction(
        input,
        params.deps,
      ),
    );
    return {
      contentId: yield* attemptSync(() =>
        getReturnedContentEntityId(result.entity),
      ),
      entity: result.entity,
    };
  });
}

function resolveTarget(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  target: NoteTarget;
  waitForIndexing?: boolean;
}): Effect.Effect<ResolvedTarget, unknown> {
  const { deps, userId, target, waitForIndexing } = params;
  return "url" in target
    ? saveUrlTarget({ deps, url: target.url, waitForIndexing })
    : Effect.as(
        assertUserHasContent({ deps, userId, contentId: target.contentId }),
        target,
      );
}

function resolveReferenceContentId(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  reference: AddNoteReferenceElement;
  fallbackContentId: string;
}): Effect.Effect<string, unknown> {
  const { deps, userId, reference } = params;
  if (reference.content_id) {
    const contentId = reference.content_id;
    return Effect.as(
      assertUserHasContent({ deps, userId, contentId }),
      contentId,
    );
  }
  if (reference.url) {
    return Effect.map(
      saveUrlTarget({ deps, url: reference.url }),
      (saved) => saved.contentId,
    );
  }
  return Effect.succeed(params.fallbackContentId);
}

function buildAnnotationPayload(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  targetContentId: string;
  note: string | AddNoteElement[];
}): Effect.Effect<BuildAnnotationPayloadResult, unknown> {
  return Effect.gen(function* () {
    const relatedContentIds = new Set<string>([params.targetContentId]);
    const unsavedReferences: SaveContentUnsavedReference[] = [];

    if (typeof params.note === "string") {
      return {
        content: {
          type: "doc",
          content: markdownToTiptapBlocks(params.note),
        },
        relatedContentIds: [...relatedContentIds],
        unsavedReferences,
      };
    }

    const content: JSONContent[] = [];
    for (const element of params.note) {
      switch (element.type) {
        case "paragraph": {
          content.push(...markdownToTiptapBlocks(element.text));
          break;
        }
        case "text_selector": {
          const clientReferenceId = generateUUID();
          const selector: Partial<SelectorEntity> & {
            type: "selector";
            selector_type: "text_selector";
            target_id: string;
            quote: string;
            unsaved: true;
          } = {
            type: "selector",
            selector_type: "text_selector",
            target_id: params.targetContentId,
            quote: element.text,
            unsaved: true,
          };
          unsavedReferences.push({
            clientReferenceId,
            entity: selector,
          });
          content.push(memexReferenceNode(clientReferenceId));
          break;
        }
        case "media_range": {
          const clientReferenceId = generateUUID();
          const selector: Partial<SelectorEntity> & {
            type: "selector";
            selector_type: "media_range";
            target_id: string;
            start_time: number;
            end_time: number;
            unsaved: true;
          } = {
            type: "selector",
            selector_type: "media_range",
            target_id: params.targetContentId,
            start_time: element.start_time,
            end_time: element.end_time,
            ...(element.text ? { text: element.text } : {}),
            unsaved: true,
          };
          unsavedReferences.push({
            clientReferenceId,
            entity: selector,
          });
          content.push(memexReferenceNode(clientReferenceId));
          break;
        }
        case "reference": {
          const contentId = yield* resolveReferenceContentId({
            deps: params.deps,
            userId: params.userId,
            reference: element,
            fallbackContentId: params.targetContentId,
          });
          relatedContentIds.add(contentId);
          content.push(memexReferenceNode(contentId));
          break;
        }
      }
    }

    return {
      content: {
        type: "doc",
        content: content.length > 0 ? content : [{ type: "paragraph" }],
      },
      relatedContentIds: [...relatedContentIds],
      unsavedReferences,
    };
  });
}

export class PageInteractionsLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  addNoteToContent(
    input: AddNoteToContentInput,
  ): Promise<AddNoteToContentOutput> {
    return runBoundaryEffect(this.addNoteEffect(input));
  }

  private addNoteEffect(
    input: AddNoteToContentInput,
  ): Effect.Effect<AddNoteToContentOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const deps = this.deps;
      const userId = deps.userId;
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      const request = yield* attemptSync(() => parseNoteRequest(input));
      const target = yield* resolveTarget({
        deps,
        userId,
        target: request.target,
        waitForIndexing: input.waitForIndexing,
      });
      const annotationPayload = yield* buildAnnotationPayload({
        deps,
        userId,
        targetContentId: target.contentId,
        note: request.note,
      });
      const contentText = extractTextFromTiptapJSON({
        content: annotationPayload.content,
      }).trim();
      const annotation: Partial<AnnotationEntity> & {
        id: string;
        type: "annotation";
        content: JSONContent;
        text: string;
      } = {
        id: generateUUID(),
        type: "annotation",
        content: annotationPayload.content,
        text: contentText,
      };
      const saveInput: SaveContentInput = {
        data: annotation,
        relatedContentIds: annotationPayload.relatedContentIds,
      };
      if (annotationPayload.unsavedReferences.length > 0) {
        saveInput.unsavedReferences = annotationPayload.unsavedReferences;
      }
      if (input.waitForEnrichment !== undefined) {
        saveInput.waitForEnrichment = input.waitForEnrichment;
      }
      if (input.waitForIndexing !== undefined) {
        saveInput.waitForIndexing = input.waitForIndexing;
      }

      const result = yield* attempt(() =>
        deps.pageInteractionsRuntimeWorkflow.saveContentEntityFunction(
          saveInput,
          deps,
        ),
      );
      const entityIds = new Set<string>();
      const entities = [...result.entities];
      for (const entity of entities) {
        if (typeof entity.id === "string") {
          entityIds.add(entity.id);
        }
      }
      if (
        target.entity &&
        typeof target.entity.id === "string" &&
        !entityIds.has(target.entity.id)
      ) {
        entities.push(target.entity);
      }

      return {
        ...result,
        entities,
      };
    });
  }
}
