import {
  mapPdfContentIdDeterministicSync,
  mapUserLibraryIdDeterministicSync,
} from "@app/common/features/core/utils/content/content-id-policy";
import { createHash } from "node:crypto";

export function mapPdfContentIdDeterministicForWorker({
  fingerprint,
}: {
  fingerprint: string;
}) {
  return mapPdfContentIdDeterministicSync({ fingerprint });
}

export function mapUserLibraryIdDeterministicForWorker({
  userId,
  contentId,
}: {
  userId: string;
  contentId: string;
}) {
  return mapUserLibraryIdDeterministicSync({ userId, contentId });
}

export function hasPdfMagicBytes(bytes: Uint8Array) {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function hashPdfBytes(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
