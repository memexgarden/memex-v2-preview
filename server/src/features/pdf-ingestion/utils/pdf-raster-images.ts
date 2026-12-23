import type { PdfRasterImage } from "../types";

export const PDF_RENDER_DPI = 150;

export const MAX_EXTRACTED_RASTER_IMAGES_PER_PAGE = 3;

const MIN_RASTER_WIDTH = 24;

const MIN_RASTER_HEIGHT = 24;

const MIN_RASTER_AREA = 1600;

export function shouldKeepExtractedRasterImage(image: PdfRasterImage) {
  if (image.width < MIN_RASTER_WIDTH || image.height < MIN_RASTER_HEIGHT) {
    return false;
  }
  if (image.width * image.height < MIN_RASTER_AREA) {
    return false;
  }
  return true;
}

export function toBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array) {
  const chunkType = new TextEncoder().encode(type);
  const chunk = new Uint8Array(8 + data.byteLength + 4);
  const view = new DataView(chunk.buffer);

  view.setUint32(0, data.byteLength);
  chunk.set(chunkType, 4);
  chunk.set(data, 8);

  const crcInput = new Uint8Array(chunkType.byteLength + data.byteLength);
  crcInput.set(chunkType, 0);
  crcInput.set(data, chunkType.byteLength);
  view.setUint32(8 + data.byteLength, crc32(crcInput));

  return chunk;
}

async function deflate(bytes: Uint8Array) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const compressed = stream.pipeThrough(new CompressionStream("deflate"));
  const buffer = await new Response(compressed).arrayBuffer();
  return new Uint8Array(buffer);
}

export async function encodeRawImageToPng({
  data,
  width,
  height,
  channels,
}: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  channels: number;
}) {
  const bytesPerPixel = channels;
  const rowStride = width * bytesPerPixel;
  const raw = new Uint8Array((rowStride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const sourceOffset = y * rowStride;
    const targetOffset = y * (rowStride + 1);
    raw[targetOffset] = 0;
    raw.set(
      data.subarray(sourceOffset, sourceOffset + rowStride),
      targetOffset + 1,
    );
  }

  const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = await deflate(raw);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = pngChunk("IHDR", ihdr);
  const idatChunk = pngChunk("IDAT", idat);
  const iendChunk = pngChunk("IEND", new Uint8Array());

  const png = new Uint8Array(
    signature.byteLength +
      ihdrChunk.byteLength +
      idatChunk.byteLength +
      iendChunk.byteLength,
  );
  let offset = 0;
  png.set(signature, offset);
  offset += signature.byteLength;
  png.set(ihdrChunk, offset);
  offset += ihdrChunk.byteLength;
  png.set(idatChunk, offset);
  offset += idatChunk.byteLength;
  png.set(iendChunk, offset);
  return png;
}
