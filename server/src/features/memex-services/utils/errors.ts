import { MEMEX_SERVICES_ERRORS } from "../types";
import type { MemexServicesErrorCode } from "@app/common/features/memex-services/contracts";

export function isMemexServicesErrorCode(
  value: unknown,
): value is MemexServicesErrorCode {
  return (
    typeof value === "string" && Object.hasOwn(MEMEX_SERVICES_ERRORS, value)
  );
}
