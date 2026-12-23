import type { PdfClaimedPageRow } from "../types";
import { getCanonicalPdfContentEntityIdFromSourcePath } from "./pdf-storage-locations";

export const PDF_PAGE_LANE_ACTIVE_LIMIT = 20;

const LARGE_PDF_LANE_CHUNK_SIZE = 40;

export const DEFAULT_PAGE_JOB_MAX_ATTEMPTS = 5;

const DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS = 30_000;

const MAX_PAGE_JOB_RETRY_DELAY_MS = 30 * 60 * 1000;

export function calculatePageRetryDelayMs(nextAttempt: number) {
  const exponent = Math.max(0, nextAttempt - 1);
  return Math.min(
    MAX_PAGE_JOB_RETRY_DELAY_MS,
    DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS * 2 ** exponent,
  );
}

function splitEvenly(total: number, laneCount: number) {
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safeLaneCount = Math.max(1, Math.floor(Number(laneCount) || 1));
  const baseSize = Math.floor(safeTotal / safeLaneCount);
  const remainder = safeTotal % safeLaneCount;

  return Array.from(
    { length: safeLaneCount },
    (_unused, index) => baseSize + (index < remainder ? 1 : 0),
  );
}

export function buildPdfPageProcessingPlan(totalPages: number) {
  const safeTotalPages = Math.max(0, Math.floor(Number(totalPages) || 0));

  if (safeTotalPages <= PDF_PAGE_LANE_ACTIVE_LIMIT) {
    return {
      strategy: "single-lane",
      totalPages: safeTotalPages,
      lanes: [
        {
          laneIndex: 0,
          initialClaimSize: safeTotalPages,
          activeConcurrency: Math.max(1, safeTotalPages),
          refillClaimSize: 0,
          refillFromDatabase: false,
        },
      ],
    };
  }

  if (safeTotalPages <= 40) {
    return {
      strategy: "split-lanes",
      totalPages: safeTotalPages,
      lanes: splitEvenly(safeTotalPages, 2).map((claimSize, laneIndex) => ({
        laneIndex,
        initialClaimSize: claimSize,
        activeConcurrency: Math.max(1, claimSize),
        refillClaimSize: 0,
        refillFromDatabase: false,
      })),
    };
  }

  if (safeTotalPages <= 80) {
    return {
      strategy: "cached-split-lanes",
      totalPages: safeTotalPages,
      lanes: splitEvenly(safeTotalPages, 2).map((claimSize, laneIndex) => ({
        laneIndex,
        initialClaimSize: claimSize,
        activeConcurrency: Math.min(PDF_PAGE_LANE_ACTIVE_LIMIT, claimSize),
        refillClaimSize: 0,
        refillFromDatabase: false,
      })),
    };
  }

  return {
    strategy: "chunked-lanes",
    totalPages: safeTotalPages,
    lanes: Array.from({ length: 2 }, (_unused, laneIndex) => ({
      laneIndex,
      initialClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
      activeConcurrency: PDF_PAGE_LANE_ACTIVE_LIMIT,
      refillClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
      refillFromDatabase: true,
    })),
  };
}

export function normalizeClaimedPageRow(row: PdfClaimedPageRow) {
  const contentEntityId =
    getCanonicalPdfContentEntityIdFromSourcePath(row.source_storage_path) ??
    row.content_entity_id;

  return {
    ...row,
    id: row.ingestion_job_id,
    content_entity_id: contentEntityId,
    model: row.model,
    transcription_prompt: row.transcription_prompt,
    source_storage_path: row.source_storage_path,
    include_extracted_images: row.include_extracted_images,
  };
}
