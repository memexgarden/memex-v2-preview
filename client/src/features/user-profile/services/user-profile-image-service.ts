import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UserProfileImageServiceInterface } from "../types";

export interface UserProfileImageServiceDeps {
  createFileReader(): FileReader;
  createImage(): HTMLImageElement;
  createCanvas(): HTMLCanvasElement;
  createObjectUrl(blob: Blob): string;
  revokeObjectUrl(url: string): void;
  createFile(bits: BlobPart[], name: string, options: FilePropertyBag): File;
  now(): number;
}

function stripDataUrlPrefix(dataUrl: string): string {
  const commaIndex = dataUrl.indexOf(",");
  return commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
}

function getConstrainedSize(params: {
  width: number;
  height: number;
  maxDimension: number;
}): { width: number; height: number } {
  const scale = Math.min(
    1,
    params.maxDimension / Math.max(params.width, params.height),
  );

  return {
    width: Math.max(1, Math.round(params.width * scale)),
    height: Math.max(1, Math.round(params.height * scale)),
  };
}

export class UserProfileImageService implements UserProfileImageServiceInterface {
  constructor(private readonly deps: UserProfileImageServiceDeps) {}

  readFileAsBase64(file: File): Promise<string> {
    return runBoundaryEffect(
      Effect.callback<string, Error>((resume) => {
        const reader = this.deps.createFileReader();
        const fail = (error: Error) => resume(Effect.fail(error));
        reader.onload = () =>
          typeof reader.result === "string"
            ? resume(Effect.succeed(stripDataUrlPrefix(reader.result)))
            : fail(new Error("Failed to read profile image"));
        reader.onerror = () =>
          fail(reader.error ?? new Error("Failed to read profile image"));
        reader.readAsDataURL(file);
      }),
    );
  }

  convertImage(params: {
    file: File;
    maxDimension: number;
    outputName: string;
    imageLabel: string;
    mimeType: string;
  }): Promise<File> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const image = yield* this.loadImage(params.file);
        const canvas = yield* Effect.try({
          try: () => this.drawImage(image, params),
          catch: (error) => error,
        });
        const blob = yield* this.canvasToBlob(canvas, params.mimeType);
        if (blob.type !== params.mimeType) {
          return yield* Effect.fail(
            new Error(`Browser did not encode WebP ${params.imageLabel} image`),
          );
        }

        return this.deps.createFile([blob], params.outputName, {
          type: params.mimeType,
          lastModified: this.deps.now(),
        });
      }),
    );
  }

  private drawImage(
    image: HTMLImageElement,
    { maxDimension, imageLabel }: { maxDimension: number; imageLabel: string },
  ): HTMLCanvasElement {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) {
      throw new Error(`${imageLabel} image dimensions are unavailable`);
    }

    const { width, height } = getConstrainedSize({
      width: sourceWidth,
      height: sourceHeight,
      maxDimension,
    });
    const canvas = this.deps.createCanvas();
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas is unavailable");
    }

    context.drawImage(image, 0, 0, width, height);
    return canvas;
  }

  private loadImage(file: File): Effect.Effect<HTMLImageElement, Error> {
    return Effect.acquireUseRelease(
      Effect.sync(() => this.deps.createObjectUrl(file)),
      (objectUrl) =>
        Effect.callback<HTMLImageElement, Error>((resume) => {
          const image = this.deps.createImage();
          image.onload = () => resume(Effect.succeed(image));
          image.onerror = () =>
            resume(Effect.fail(new Error("Failed to load profile image")));
          image.src = objectUrl;
        }),
      (objectUrl) => Effect.sync(() => this.deps.revokeObjectUrl(objectUrl)),
    );
  }

  private canvasToBlob(
    canvas: HTMLCanvasElement,
    mimeType: string,
  ): Effect.Effect<Blob, Error> {
    return Effect.callback((resume) =>
      canvas.toBlob(
        (blob) =>
          resume(
            blob
              ? Effect.succeed(blob)
              : Effect.fail(new Error("Failed to encode profile image")),
          ),
        mimeType,
      ),
    );
  }
}
