import { randomUUID } from "node:crypto";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { errors, GatewayError } from "./errors.mjs";
import { classifyUserFile, userFilePrefixes } from "./user-file.mjs";

const objectKey = ({ bucket, name }) => `${bucket}/${name}`;

export class StorageQuotaLogic {
  constructor({ storage, service }) {
    this.storage = storage;
    this.service = service;
  }

  observedSize(key) {
    const separator = key.indexOf("/");
    return this.storage
      .headObject(key.slice(0, separator), key.slice(separator + 1))
      .pipe(
        Effect.flatMap((head) =>
          head && !Number.isSafeInteger(head.ContentLength)
            ? Effect.fail(new Error("Missing object size in storage inventory"))
            : Effect.succeed({ key, size: head?.ContentLength ?? 0 }),
        ),
      );
  }

  observedSizes(keys) {
    return Effect.forEach(keys, (key) => this.observedSize(key), {
      concurrency: "unbounded",
    });
  }

  /** Gives every stored file of the user to `add`. */
  readInventory({ userId, pdfIds }, add) {
    return Effect.gen({ self: this }, function* () {
      for (const prefix of userFilePrefixes(userId)) {
        let pageToken;
        do {
          const page = yield* this.storage.listObjectSizes(prefix, pageToken);
          for (const item of page.items) yield* add(item);
          pageToken = page.nextPageToken;
        } while (pageToken);
      }
      // Shared PDF names do not contain the uploader. The database supplies
      // just this owner's canonical IDs, including the legacy image bucket.
      for (let offset = 0; offset < pdfIds.length; offset += 8) {
        const keys = pdfIds
          .slice(offset, offset + 8)
          .flatMap((id) => [
            `pdf-assets/${id}/${id}.pdf`,
            `images/${id}/${id}.pdf`,
          ]);
        for (const item of yield* this.observedSizes(keys)) {
          if (item.size > 0) yield* add(item);
        }
      }
    });
  }

  initialize(request, { userId, pdfIds }) {
    return Effect.gen({ self: this }, function* () {
      const submit = (inventory, initialized) =>
        this.service
          .request({
            ...request,
            action: "inventory",
            userId,
            inventory,
            initialized,
          })
          .pipe(
            Effect.flatMap((result) =>
              result.status === "initialized"
                ? Effect.void
                : Effect.fail(new Error("Storage inventory failed")),
            ),
          );
      let batch = [];
      yield* this.readInventory({ userId, pdfIds }, (item) =>
        Effect.suspend(() => {
          batch.push(item);
          if (batch.length < 256) return Effect.void;
          const full = batch;
          batch = [];
          return submit(full, false);
        }),
      );
      yield* submit(batch, true);
    });
  }

  finish(request, success, keys) {
    return Effect.gen({ self: this }, function* () {
      const result = yield* this.service.request({
        ...request,
        action: "finish",
        success,
        observed: success ? undefined : yield* this.observedSizes(keys),
      });
      if (result.status !== "finished") {
        return yield* Effect.fail(
          new Error("Storage reservation settlement failed"),
        );
      }
    });
  }

  reserve(request) {
    return Effect.gen({ self: this }, function* () {
      let result = yield* this.service.request(request);
      if (result.status === "inventory") {
        yield* this.initialize(request, result);
        result = yield* this.service.request(request);
      }
      while (result.status === "reconcile") {
        yield* this.finish(
          { ...request, reservationId: result.reservationId },
          false,
          result.keys,
        );
        result = yield* this.service.request(request);
      }
      return result;
    });
  }

  /**
   * Runs an accepted write and settles its reservation one time. Nothing can
   * interrupt it: a client that leaves must not leave the reservation open.
   */
  mutate({ operation, source, destination, owner, size }, write) {
    return Effect.gen({ self: this }, function* () {
      const file = classifyUserFile(source.bucket, source.name);
      const target =
        destination && classifyUserFile(destination.bucket, destination.name);
      if (!file && !target && !owner) return yield* write;
      if (
        !file ||
        (destination &&
          (!target || (target.userId && target.userId !== file.userId))) ||
        (owner && file.userId && owner.toLowerCase() !== file.userId)
      ) {
        return yield* Effect.fail(errors.accessDenied());
      }
      const userId = file.userId ?? owner;
      if (!userId && operation === "put") {
        return yield* Effect.fail(
          errors.invalidRequest("Missing storage owner"),
        );
      }
      const request = {
        action: "reserve",
        operation,
        key: objectKey(source),
        destination: destination && objectKey(destination),
        userId: userId ?? undefined,
        size,
        reservationId: randomUUID(),
      };
      const result = yield* this.reserve(request);
      if (result.status === "unowned" && operation === "delete") {
        return yield* write;
      }
      if (result.status === "exceeded") {
        return yield* Effect.fail(
          new GatewayError(413, {
            statusCode: "413",
            error: "Storage quota exceeded",
            message: `Storage limit reached (${result.limit / 1_000_000} MB). Remove files to free space.`,
            code: "StorageQuotaExceeded",
          }),
        );
      }
      if (result.status === "conflict") {
        return yield* Effect.fail(
          new GatewayError(409, {
            statusCode: "409",
            error: "Conflict",
            message: "Another operation owns this storage object",
            code: "StorageConflict",
          }),
        );
      }
      if (result.status !== "reserved") {
        return yield* Effect.fail(new Error("Storage reservation failed"));
      }
      const written = yield* Effect.exit(write);
      yield* this.finish(
        request,
        Exit.isSuccess(written),
        [request.key, request.destination].filter(Boolean),
      ).pipe(
        // The client gets the settlement failure, so the first cause of the
        // open reservation is only in the log.
        Effect.tapError(() =>
          Effect.sync(() => {
            if (Exit.isFailure(written)) {
              console.error(
                "[storage-gateway] write failed before its settlement failed:",
                Cause.squash(written.cause),
              );
            }
          }),
        ),
      );
      yield* written;
    }).pipe(Effect.uninterruptible);
  }
}
