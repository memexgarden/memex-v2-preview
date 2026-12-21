import type { CommonJson } from "@app/common/storage/database-client-types";

export const toCommonJson = (value: unknown): CommonJson => value as CommonJson;
