import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "../../mobile-browser/types";

export {
  MOBILE_SAVED_PAGE_PATH,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE,
  type MobileSavedPageQueueItem,
  type MobileSavedPageQueue,
  type MobileSavedPageNativeState,
  type MobileSavedPageNativeActions,
  type MobileSavedPageActionName,
  isMobileSavedPageActionName,
  type MobileSavedPageWebMessage,
  type MobileSavedPageNativeMessage,
  parseMobileSavedPageWebMessage,
} from "../types";

export const MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT =
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT;
