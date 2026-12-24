import { Effect } from "effect";

/** Loads a picture. A stop ends the load. */
export function loadImage({
  src,
  errorMessage,
}: {
  src: string;
  errorMessage: string;
}): Effect.Effect<HTMLImageElement, Error> {
  return Effect.callback((resume) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resume(Effect.succeed(image));
    image.onerror = () => resume(Effect.fail(new Error(errorMessage)));
    image.src = src;
    return Effect.sync(() => {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    });
  });
}
