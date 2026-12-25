import * as Effect from "effect/Effect";
import { attemptSync } from "./effects.mjs";
import { errors } from "./errors.mjs";

export class ImageRenderLogic {
  constructor({ store, renderer }) {
    this.store = store;
    this.renderer = renderer;
  }

  renderImage({ bucket, name, accept, ifNoneMatch, readTransform }) {
    return Effect.gen({ self: this }, function* () {
      if (!this.renderer.isConfigured()) {
        return yield* Effect.fail(errors.renderDisabled());
      }
      const head = yield* this.store.headObject(bucket, name);
      if (!head) return yield* Effect.fail(errors.noSuchKey());
      // Report disabled rendering or a missing source before invalid transforms.
      const transform = yield* attemptSync(readTransform);
      const sourceUrl = yield* this.store.signRenderSourceUrl(bucket, name);
      const response = yield* this.renderer.render({
        sourceUrl,
        ...(head.ETag ? { sourceETag: head.ETag } : {}),
        ...(head.LastModified
          ? { sourceLastModified: head.LastModified.toUTCString() }
          : {}),
        ...(accept !== undefined ? { accept } : {}),
        ...(ifNoneMatch !== undefined ? { ifNoneMatch } : {}),
        transform,
      });
      return { head, response };
    });
  }
}
