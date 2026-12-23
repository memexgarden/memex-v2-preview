import {
  getLastPointerDownViewportY,
  initializeBrowserDeviceInfoTracking,
} from "@/features/core/utils/device-info";
import type { PointerTrackingServiceInterface } from "./types";

export class BrowserPointerTrackingService implements PointerTrackingServiceInterface {
  start(): void {
    initializeBrowserDeviceInfoTracking();
  }

  getLastPointerDownViewportY(): number | null {
    return getLastPointerDownViewportY();
  }
}
