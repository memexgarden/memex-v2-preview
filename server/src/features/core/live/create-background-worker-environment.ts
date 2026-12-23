import { BackgroundWorkerEnvironmentService } from "../../background-workers/services/background-worker-environment-service";

export const createBackgroundWorkerEnvironment = (repositoryRoot: string) =>
  new BackgroundWorkerEnvironmentService({ repositoryRoot });
