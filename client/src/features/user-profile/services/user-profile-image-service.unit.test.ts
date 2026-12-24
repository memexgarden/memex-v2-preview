import { expect, it } from "vitest";
import { UserProfileImageService } from "./user-profile-image-service";

const WEBP = "image/webp";
const file = new File(["photo"], "photo.png", { type: "image/png" });

/** A browser that decodes and encodes at once, except for the given faults. */
function createService({
  image = {},
  loads = true,
  encoded = new Blob(["webp"], { type: WEBP }),
  hasContext = true,
  readError = null,
}: {
  image?: { naturalWidth?: number; naturalHeight?: number };
  loads?: boolean;
  encoded?: Blob | null;
  hasContext?: boolean;
  readError?: Error | null;
} = {}) {
  const openUrls = new Set<string>();
  const drawn: unknown[][] = [];
  const service = new UserProfileImageService({
    createFileReader: () => {
      const reader = {
        result: null as string | null,
        error: readError,
        onload: () => {},
        onerror: () => {},
        readAsDataURL: () => {
          if (readError) return reader.onerror();
          reader.result = "data:image/png;base64,cGhvdG8=";
          reader.onload();
        },
      };
      return reader as unknown as FileReader;
    },
    createImage: () => {
      const element = {
        naturalWidth: 1000,
        naturalHeight: 500,
        ...image,
        onload: () => {},
        onerror: () => {},
        set src(url: string) {
          expect(openUrls.has(url)).toBe(true);
          queueMicrotask(() => (loads ? element.onload() : element.onerror()));
        },
      };
      return element as unknown as HTMLImageElement;
    },
    createCanvas: () =>
      ({
        getContext: () =>
          hasContext
            ? { drawImage: (...args: unknown[]) => drawn.push(args.slice(1)) }
            : null,
        toBlob: (done: (blob: Blob | null) => void) => done(encoded),
      }) as unknown as HTMLCanvasElement,
    createObjectUrl: () => {
      openUrls.add("blob:photo");
      return "blob:photo";
    },
    revokeObjectUrl: (url) => {
      expect(openUrls.delete(url)).toBe(true);
    },
    createFile: (bits, name, options) => new File(bits, name, options),
    now: () => 7,
  });
  const convert = () =>
    service.convertImage({
      file,
      maxDimension: 500,
      outputName: "avatar.webp",
      imageLabel: "Avatar",
      mimeType: WEBP,
    });
  return { service, convert, openUrls, drawn };
}

it("makes a smaller WebP file and releases the source", async () => {
  const { convert, openUrls, drawn } = createService();

  const converted = await convert();

  expect(converted).toMatchObject({
    name: "avatar.webp",
    type: WEBP,
    lastModified: 7,
  });
  expect(await converted.text()).toBe("webp");
  expect(drawn).toEqual([[0, 0, 500, 250]]);
  expect(openUrls.size).toBe(0);
});

it.each([
  ["Failed to load profile image", { loads: false }],
  [
    "Avatar image dimensions are unavailable",
    { image: { naturalWidth: 0, naturalHeight: 0 } },
  ],
  ["Canvas is unavailable", { hasContext: false }],
  ["Failed to encode profile image", { encoded: null }],
  [
    "Browser did not encode WebP Avatar image",
    { encoded: new Blob(["png"], { type: "image/png" }) },
  ],
])("rejects with '%s' and releases the source", async (message, faults) => {
  const { convert, openUrls } = createService(faults);

  await expect(convert()).rejects.toThrow(message);
  expect(openUrls.size).toBe(0);
});

it("reads a file without the prefix of the data URL", async () => {
  const { service } = createService();

  expect(await service.readFileAsBase64(file)).toBe(btoa("photo"));

  const readError = new Error("The file is gone");
  await expect(
    createService({ readError }).service.readFileAsBase64(file),
  ).rejects.toBe(readError);
});
