import { getEnv } from "../../core/utils/env";
import { optionalRecord } from "./qdrant-search-helpers";

const QDRANT_DENSE_QUANTIZATION_CONFIG = {
  scalar: {
    type: "int8",
    quantile: 0.99,
    always_ram: true,
  },
} as const;

type QdrantMemoryMode = "disk" | "tenant" | "tenant-ram" | "balanced" | "ram";

interface QdrantMemoryModeProfile {
  mode: QdrantMemoryMode;
  quantizationAlwaysRam: boolean;
  onDiskPayload: boolean;
  sparseIndexOnDisk: boolean;
  hnswOnDisk: boolean;
  payloadIndexOnDisk: boolean;
}

export function isTenantScopedQdrantMemoryMode(
  mode: QdrantMemoryMode,
): boolean {
  return mode === "tenant" || mode === "tenant-ram";
}

export function resolveQdrantMemoryModeProfile(): QdrantMemoryModeProfile {
  const raw = getEnv("MEMEX_PERF_QDRANT_MEMORY_MODE").trim().toLowerCase();
  if (!raw || raw === "tenant") {
    // Keep keyword search and graph navigation fast. Dense vectors and
    // their quantized copies are paged in as individual libraries search.
    return {
      mode: "tenant",
      quantizationAlwaysRam: false,
      onDiskPayload: true,
      sparseIndexOnDisk: false,
      hnswOnDisk: false,
      payloadIndexOnDisk: true,
    };
  }
  if (raw === "tenant-ram") {
    // Keep tenant-scoped HNSW, lexical index, and int8 quantized vectors in RAM
    // while leaving raw float32 vectors, point payloads, and non-tenant payload
    // indexes on disk.
    return {
      mode: "tenant-ram",
      quantizationAlwaysRam: true,
      onDiskPayload: true,
      sparseIndexOnDisk: false,
      hnswOnDisk: false,
      payloadIndexOnDisk: true,
    };
  }
  if (raw === "ram") {
    return {
      mode: "ram",
      quantizationAlwaysRam: true,
      onDiskPayload: false,
      sparseIndexOnDisk: false,
      hnswOnDisk: false,
      payloadIndexOnDisk: false,
    };
  }
  if (raw === "balanced") {
    return {
      mode: "balanced",
      quantizationAlwaysRam: true,
      onDiskPayload: true,
      sparseIndexOnDisk: true,
      hnswOnDisk: true,
      payloadIndexOnDisk: true,
    };
  }
  if (raw === "disk") {
    return {
      mode: "disk",
      quantizationAlwaysRam: false,
      onDiskPayload: true,
      sparseIndexOnDisk: true,
      hnswOnDisk: true,
      payloadIndexOnDisk: true,
    };
  }
  throw new Error(
    `Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "${raw}": expected disk, tenant, tenant-ram, balanced, or ram`,
  );
}

export function denseQuantizationConfig(alwaysRam: boolean) {
  return {
    scalar: {
      type: QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.type,
      quantile: QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.quantile,
      always_ram: alwaysRam,
    },
  };
}

export function hasExpectedDenseQuantization(
  config: Record<string, unknown>,
  alwaysRam: boolean,
): boolean {
  const quantization = optionalRecord(config.quantization_config);
  const scalar = optionalRecord(quantization?.scalar);
  if (!scalar) return false;
  return (
    scalar.type === QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.type &&
    scalar.always_ram === alwaysRam &&
    typeof scalar.quantile === "number" &&
    Math.abs(
      scalar.quantile - QDRANT_DENSE_QUANTIZATION_CONFIG.scalar.quantile,
    ) < 1e-6
  );
}
