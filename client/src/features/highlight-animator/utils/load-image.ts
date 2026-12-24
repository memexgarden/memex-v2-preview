import { Effect } from "effect";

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
  });
}
