import { Effect } from "effect";
import {
  CONTENT_BODIES_STORAGE_BUCKET,
  DROPPED_LEGACY_METADATA_KEYS,
  isContentBodyRef,
  type ContentBodyHydrationOptions,
  type ContentBodyKind,
  type ContentBodyRef,
  type TranscriptBodyRef,
} from "@app/common/features/content-bodies/types";
import {
  buildContentBodyObjectPath,
  CONTENT_BODY_CONTENT_TYPES,
} from "@app/common/features/content-bodies/utils/content-body-metadata";
import type { ObjectStorageAccess } from "../../object-storage/types";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ContentBodyStorageInterface } from "../types";

type MetadataRecord = Record<string, unknown>;

const BODY_TRANSFER_CONCURRENCY = 8;

async function mapInBatches<T, R>(
  items: T[],
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (const batch of chunkArray(items, BODY_TRANSFER_CONCURRENCY)) {
    results.push(...(await Promise.all(batch.map(mapper))));
  }
  return results;
}

function isRecord(value: unknown): value is MetadataRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// Languages with at least one segment, so a reference answers "has a
// transcript" the same way the inline segment checks did.
function transcriptLanguages(transcript: MetadataRecord): string[] {
  return Object.keys(transcript).filter((key) => {
    const segments = transcript[key];
    return Array.isArray(segments) && segments.length > 0;
  });
}

// Stored page HTML, legacy full text and media transcripts in object storage.
// Metadata holds only their references (see content-bodies/types).
export class ContentBodyStorage implements ContentBodyStorageInterface {
  constructor(private readonly deps: ObjectStorageAccess) {}

  private async uploadBody(
    contentEntityId: string,
    kind: ContentBodyKind,
    text: string,
  ): Promise<ContentBodyRef> {
    const bytes = new TextEncoder().encode(text);
    const sha256 = await sha256Hex(bytes);
    const path = buildContentBodyObjectPath(contentEntityId, kind, sha256);
    // Objects are content-addressed, so re-uploading the same body is a
    // no-op overwrite.
    const { error } = await this.deps.objectStorage.upload({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path,
      body: bytes,
      contentType: CONTENT_BODY_CONTENT_TYPES[kind],
      upsert: true,
    });
    if (error) throw error;
    return { path, bytes: bytes.byteLength, sha256 };
  }

  readBodyEffect(ref: ContentBodyRef): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.openObjectReads(signal).download({
            bucket: CONTENT_BODIES_STORAGE_BUCKET,
            path: ref.path,
          }),
        catch: (cause) => cause,
      });
      if (error) return yield* Effect.fail(error);
      return yield* Effect.tryPromise({
        try: () => data.text(),
        catch: (cause) => cause,
      });
    });
  }

  readBody(ref: ContentBodyRef): Promise<string> {
    return runBoundaryEffect(this.readBodyEffect(ref));
  }

  async removeBodies(paths: string[]): Promise<void> {
    if (!paths.length) return;
    const { error } = await this.deps.objectStorage.remove({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      paths,
    });
    if (error) throw error;
  }

  // Uploads every inline body in `metadata` and returns a copy that holds
  // references in their place. Works on full metadata and on metadata
  // patches. Call it before every write of `content_entities.metadata`.
  async offloadMetadataBodies<T extends object>(
    contentEntityId: string,
    metadata: T,
  ): Promise<T> {
    const source = metadata as MetadataRecord;
    const next: MetadataRecord = {};
    // An `undefined` value means the key is absent, never "clear it".
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined) next[key] = value;
    }
    for (const key of DROPPED_LEGACY_METADATA_KEYS) delete next[key];
    // `full_html` was a byte-identical copy of `html`. It only fills in
    // when neither an inline body nor a newer stored one exists.
    if (
      typeof source.full_html === "string" &&
      typeof next.html !== "string" &&
      !isContentBodyRef(next.html_ref)
    ) {
      next.html = source.full_html;
    }

    const offloadTopLevel = async (
      key: "html" | "full_text",
      refKey: "html_ref" | "full_text_ref",
      kind: ContentBodyKind,
    ) => {
      if (!(key in next)) return;
      const value = next[key];
      delete next[key];
      if (typeof value === "string" && value.length > 0) {
        next[refKey] = await this.uploadBody(contentEntityId, kind, value);
      } else if (value === null) {
        // An explicit null cleared the body; clear its reference too.
        next[refKey] = null;
      }
    };
    await offloadTopLevel("html", "html_ref", "html");
    await offloadTopLevel("full_text", "full_text_ref", "full-text");

    let media = Array.isArray(next.media)
      ? next.media.map((entry) => (isRecord(entry) ? { ...entry } : entry))
      : null;

    // Legacy top-level transcript (old YouTube and TikTok rows): it
    // belongs to the first video entry, which the existing media
    // normalizers derive from it when the row has no media.
    if ("transcript" in next) {
      const legacyTranscript = next.transcript;
      delete next.transcript;
      if (legacyTranscript !== null) {
        if (!media || media.length === 0) {
          media = [{ type: "video", transcript: legacyTranscript }];
        } else {
          const first = media[0];
          if (
            isRecord(first) &&
            (first.transcript === undefined || first.transcript === null) &&
            !isContentBodyRef(first.transcript_ref)
          ) {
            first.transcript = legacyTranscript;
          }
        }
      }
    }

    if (media) {
      media = await mapInBatches(media, async (entry) => {
        if (!isRecord(entry) || !("transcript" in entry)) {
          return entry;
        }
        const { transcript, ...rest } = entry;
        if (transcript === undefined) return rest;
        if (transcript === null) {
          // An explicit null clears the stored transcript.
          delete rest.transcript_ref;
          return rest;
        }
        // Any other shape is stored as it is, never dropped.
        const ref = await this.uploadBody(
          contentEntityId,
          "transcript",
          JSON.stringify(transcript),
        );
        const transcriptRef: TranscriptBodyRef = {
          ...ref,
          languages: isRecord(transcript)
            ? transcriptLanguages(transcript)
            : [],
        };
        return { ...rest, transcript_ref: transcriptRef };
      });
      next.media = media;
    }

    return next as T;
  }

  // Returns a copy of `target` (metadata, or an entity with metadata spread
  // onto it) with the requested bodies loaded back into their old places:
  // `html`, `full_text` and `media[i].transcript`. A reference whose object
  // cannot be read fails.
  hydrateBodiesEffect<T extends object>(
    target: T,
    options: ContentBodyHydrationOptions,
  ): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      const next: MetadataRecord = { ...(target as MetadataRecord) };
      if (options.html) {
        if (isContentBodyRef(next.html_ref)) {
          next.html = yield* this.readBodyEffect(next.html_ref);
        }
        if (isContentBodyRef(next.full_text_ref)) {
          next.full_text = yield* this.readBodyEffect(next.full_text_ref);
        }
      }
      if (options.transcripts && Array.isArray(next.media)) {
        next.media = yield* Effect.forEach(
          next.media,
          (entry) => {
            if (!isRecord(entry) || !isContentBodyRef(entry.transcript_ref)) {
              return Effect.succeed(entry);
            }
            const ref = entry.transcript_ref;
            return Effect.flatMap(this.readBodyEffect(ref), (text) =>
              Effect.try({
                try: () => ({ ...entry, transcript: JSON.parse(text) }),
                catch: (cause) => cause,
              }),
            );
          },
          { concurrency: BODY_TRANSFER_CONCURRENCY },
        );
      }
      return next as T;
    });
  }

  hydrateBodies<T extends object>(
    target: T,
    options: ContentBodyHydrationOptions,
    signal?: AbortSignal,
  ): Promise<T> {
    return runBoundaryEffect(this.hydrateBodiesEffect(target, options), {
      signal,
    });
  }

  hydrateManyBodies<T extends object>(
    targets: T[],
    options: ContentBodyHydrationOptions,
  ): Effect.Effect<T[], unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!options.html && !options.transcripts) return targets;
      return yield* Effect.forEach(
        targets,
        (target) => this.hydrateBodiesEffect(target, options),
        { concurrency: BODY_TRANSFER_CONCURRENCY },
      );
    });
  }
}
