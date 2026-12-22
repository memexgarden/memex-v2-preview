import { HealthMonitorHttpService } from "../../../health-monitor-http-service";
import type { HealthMonitorHttpServiceInterface } from "../../edge-router/types";

export function createHealthMonitorHttpService(): HealthMonitorHttpServiceInterface {
  return new HealthMonitorHttpService();
}
