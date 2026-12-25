import * as Effect from "effect/Effect";
import { attempt } from "./effects.mjs";

export class ImageRenderService {
  constructor({ url, token }) {
    this.url = url;
    this.token = token;
  }

  isConfigured() {
    return Boolean(this.url && this.token);
  }

  /** The response of a scope: the render and its body stop with the scope. */
  render(payload) {
    return Effect.flatMap(Effect.abortSignal, (signal) =>
      attempt(() =>
        fetch(`${this.url}/image/render`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(payload),
          signal,
        }),
      ),
    );
  }
}
