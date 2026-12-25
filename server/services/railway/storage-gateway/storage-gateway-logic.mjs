import * as Effect from "effect/Effect";
import { errors } from "./errors.mjs";
import { signJwt } from "./tokens.mjs";
import { classifyUserFile } from "./user-file.mjs";

const SIGNED_UPLOAD_URL_TTL_SECONDS = 2 * 60 * 60;

export class StorageGatewayLogic {
  constructor(deps) {
    this.deps = deps;
  }

  signDownload({ bucket, name, expiresIn }) {
    return Effect.gen({ self: this }, function* () {
      if (!(yield* this.deps.storage.headObject(bucket, name))) {
        return yield* Effect.fail(errors.noSuchKey());
      }
      return signJwt(
        { url: `${bucket}/${name}`, scope: "download" },
        this.deps.authJwtSecret,
        expiresIn,
      );
    });
  }

  signUpload({ bucket, name, upsert }) {
    return Effect.gen({ self: this }, function* () {
      if (!upsert && (yield* this.deps.storage.headObject(bucket, name))) {
        return yield* Effect.fail(errors.duplicate());
      }
      return signJwt(
        { url: `${bucket}/${name}`, upsert, scope: "upload" },
        this.deps.authJwtSecret,
        SIGNED_UPLOAD_URL_TTL_SECONDS,
      );
    });
  }

  readObject(params) {
    return this.deps.storage.readObject(params);
  }

  renderImage(params) {
    return this.deps.imageRender.renderImage(params);
  }

  putObject({ bucket, name, upsert, upload, owner, sourceName }) {
    return Effect.gen({ self: this }, function* () {
      const destination = { bucket, name };
      if (sourceName) {
        const source = classifyUserFile(bucket, sourceName);
        const target = classifyUserFile(bucket, name);
        if (
          source?.kind !== "pdf" ||
          !source.userId ||
          source.userId !== owner?.toLowerCase() ||
          target?.kind !== "pdf" ||
          target.userId
        ) {
          return yield* Effect.fail(errors.accessDenied());
        }
      }
      const { storage, quota } = this.deps;
      yield* quota.mutate(
        {
          operation: sourceName ? "move" : "put",
          source: sourceName ? { bucket, name: sourceName } : destination,
          destination: sourceName ? destination : undefined,
          owner,
          size: upload.contentLength,
        },
        Effect.gen(function* () {
          yield* storage.putObject(bucket, name, upsert, upload);
          if (sourceName) yield* storage.deleteObject(bucket, sourceName);
        }),
      );
    });
  }

  moveObject({ source, destination }) {
    return Effect.gen({ self: this }, function* () {
      const { storage, quota } = this.deps;
      const head = yield* storage.headObject(source.bucket, source.name);
      if (!head) return yield* Effect.fail(errors.noSuchKey());
      yield* quota.mutate(
        {
          operation: "move",
          source,
          destination,
          size: head.ContentLength,
        },
        Effect.gen(function* () {
          const current = yield* storage.headObject(source.bucket, source.name);
          if (!current) return yield* Effect.fail(errors.noSuchKey());
          if (
            current.ContentLength !== head.ContentLength ||
            current.ETag !== head.ETag
          ) {
            return yield* Effect.fail(
              errors.invalidRequest(
                "The source object changed during the move",
              ),
            );
          }
          if (yield* storage.headObject(destination.bucket, destination.name)) {
            return yield* Effect.fail(errors.duplicate());
          }
          yield* storage.moveObject(source, destination);
        }),
      );
    });
  }

  /** Each name is an Effect, so an invalid name stops only the later ones. */
  deleteObjects({ bucket, names }) {
    return Effect.gen({ self: this }, function* () {
      const deleted = [];
      for (const readName of names) {
        const name = yield* readName;
        const head = yield* this.deps.storage.headObject(bucket, name);
        if (!head) continue;
        yield* this.removeObject(bucket, name);
        deleted.push({
          bucket_id: bucket,
          name,
          metadata: {
            size: head.ContentLength,
            mimetype: head.ContentType,
            eTag: head.ETag,
          },
        });
      }
      return deleted;
    });
  }

  deleteObject({ bucket, name }) {
    return Effect.gen({ self: this }, function* () {
      if (!(yield* this.deps.storage.headObject(bucket, name))) {
        return yield* Effect.fail(errors.noSuchKey());
      }
      yield* this.removeObject(bucket, name);
    });
  }

  removeObject(bucket, name) {
    return this.deps.quota.mutate(
      { operation: "delete", source: { bucket, name } },
      this.deps.storage.deleteObject(bucket, name),
    );
  }
}
