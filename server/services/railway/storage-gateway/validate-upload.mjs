import * as Effect from "effect/Effect";
import { attempt, attemptSync } from "./effects.mjs";
import { errors } from "./errors.mjs";

// Match the image renderer's limits per frame and across all animation frames.
const MAX_FRAME_PIXELS = 16_800_000;
const MAX_TOTAL_PIXELS = 100_000_000;

const imageFormats = new Map([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "heif"],
]);

const isValidImage = Effect.fnUntraced(function* (bytes, format) {
  const { default: sharp } = yield* attempt(() => import("sharp"));
  return yield* Effect.acquireUseRelease(
    attemptSync(() =>
      sharp(bytes, {
        animated: true,
        failOn: "warning",
        limitInputPixels: MAX_TOTAL_PIXELS,
      }),
    ),
    (image) =>
      Effect.gen(function* () {
        const info = yield* attempt(() => image.metadata());
        const framePixels = info.width * (info.pageHeight ?? info.height);
        if (
          info.format !== format ||
          (format === "heif" && info.compression !== "av1") ||
          framePixels > MAX_FRAME_PIXELS ||
          framePixels * (info.pages ?? 1) > MAX_TOTAL_PIXELS
        ) {
          return false;
        }
        // Metadata alone can succeed on an image with missing pixel data.
        yield* attempt(() => image.stats());
        return true;
      }),
    (image) => Effect.sync(() => image.destroy()),
  ).pipe(Effect.orElseSucceed(() => false));
});

/** A MuPDF object lives in WebAssembly memory until it is destroyed. */
const ownedByScope = (create) =>
  Effect.acquireRelease(attemptSync(create), (owned) =>
    Effect.sync(() => owned.destroy()),
  );

const isValidPdf = Effect.fnUntraced(function* (bytes) {
  // MuPDF also accepts other formats and can repair truncated documents.
  // Like PDF readers, allow other bytes around the markers in the first and
  // last 1024 bytes.
  const header = bytes.toString("latin1", 0, 1024);
  const tail = bytes.toString("latin1", Math.max(0, bytes.length - 1024));
  if (!/%PDF-(?:1\.[0-7]|2\.0)/.test(header) || !tail.includes("%%EOF")) {
    return false;
  }
  const mupdf = yield* attempt(() => import("mupdf"));
  return yield* Effect.gen(function* () {
    // MuPDF keeps its own copy of the bytes when it cannot open them, so the
    // copy needs an owner here.
    const copy = yield* ownedByScope(() => new mupdf.Buffer(bytes));
    const document = yield* ownedByScope(() =>
      mupdf.Document.openDocument(copy, "application/pdf"),
    );
    const hasPages = yield* attemptSync(
      () => document.isPDF() && document.countPages() >= 1,
    );
    if (!hasPages) return false;
    yield* ownedByScope(() => document.loadPage(0));
    return true;
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => false),
  );
});

// Kind is derived from the verified object path. The sender's declaration must
// match a format allowed for that destination, and the decoder must agree.
export const validateUpload = Effect.fnUntraced(function* (
  kind,
  { contentType, body },
) {
  const type = contentType.split(";", 1)[0].trim().toLowerCase();
  const mime = type === "image/jpg" ? "image/jpeg" : type;
  if (kind === "pdf") {
    if (mime !== "application/pdf" || !(yield* isValidPdf(body))) {
      return yield* Effect.fail(
        errors.invalidRequest("Invalid PDF or mismatched content type"),
      );
    }
  } else {
    const format = imageFormats.get(mime);
    if (
      !format ||
      (mime === "image/avif" && kind === "image") ||
      !(yield* isValidImage(body, format))
    ) {
      return yield* Effect.fail(
        errors.invalidRequest("Invalid image or mismatched content type"),
      );
    }
  }
  return mime;
});
