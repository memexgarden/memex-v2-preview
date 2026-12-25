import { isCloudOutageStatus } from "@/features/core/utils/is-cloud-outage";
import type { QueuedSaveRequest } from "@/features/save-outbox/storage/types";

const CONNECTION_FAILURE =
  /^\[CloudFunctionsService\] save-content-entity (?:could not reach Memex\.|failed \((\d{3})\b)/;

/**
 * True for a save that an earlier version gave up during an outage. Only the
 * stored message tells the reason. A note stays stopped: another device can
 * have a newer text, and the draft of the note still offers the retry.
 */
export function isStoppedByOutage(row: QueuedSaveRequest): boolean {
  if (
    row.nextRetryAt !== Number.MAX_SAFE_INTEGER ||
    row.functionName !== "save-content-entity" ||
    ("data" in row.payload &&
      "type" in row.payload.data &&
      row.payload.data.type === "annotation")
  )
    return false;
  const failure = CONNECTION_FAILURE.exec(row.lastErrorMessage ?? "");
  return (
    failure !== null &&
    (failure[1] === undefined || isCloudOutageStatus(Number(failure[1])))
  );
}
