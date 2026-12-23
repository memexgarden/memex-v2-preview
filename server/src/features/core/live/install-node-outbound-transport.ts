import { setSafeOutboundTransport } from "../services/safe-outbound-request-service";
import { nodePinnedOutboundTransport } from "../utils/safe-outbound-node-transport";

/** Makes all safe outbound requests of this Node process connect to the address that was checked. */
export function installNodeOutboundTransport(): void {
  setSafeOutboundTransport(nodePinnedOutboundTransport);
}
