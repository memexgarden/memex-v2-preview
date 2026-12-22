import type { CommonJson } from "@app/common/features/core/database/database-client-types";

export const toCommonJson = (value: unknown): CommonJson => value as CommonJson;
