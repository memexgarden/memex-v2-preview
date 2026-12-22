import { HealthMonitorHttpService } from "../../edge-router/services/health-monitor-http-service";
import type { HealthMonitorHttpServiceInterface } from "../../edge-router/types";

export function createHealthMonitorHttpService(): HealthMonitorHttpServiceInterface {
  return new HealthMonitorHttpService();
}
