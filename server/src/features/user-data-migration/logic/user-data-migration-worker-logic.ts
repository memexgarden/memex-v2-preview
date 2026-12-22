import { Logic } from "@app/common/features/core/logic/logic";
import type {
  UserDataMigrationWorkerBatchResult,
  UserDataMigrationWorkerServiceInterface,
} from "../types";

const MAX_BATCH_SIZE = 1;
const MAX_DOCS_PER_STEP = 100;

function clampPositiveInteger(value: number, maximum: number): number {
  if (!Number.isFinite(value)) {
    return maximum;
  }
  return Math.max(1, Math.min(Math.floor(value), maximum));
}

interface UserDataMigrationWorkerLogicProps {
  workerService: UserDataMigrationWorkerServiceInterface;
}

export class UserDataMigrationWorkerLogic extends Logic<
  UserDataMigrationWorkerLogicProps,
  Record<string, never>
> {
  constructor(deps: UserDataMigrationWorkerLogicProps) {
    super({ deps, initialState: {} });
  }

  async runBatch(
    input: { batchSize: number; maxDocsPerStep: number },
    options: { signal?: AbortSignal } = {},
  ): Promise<UserDataMigrationWorkerBatchResult> {
    return this.deps.workerService.runBatch(
      {
        batchSize: clampPositiveInteger(input.batchSize, MAX_BATCH_SIZE),
        maxDocsPerStep: clampPositiveInteger(
          input.maxDocsPerStep,
          MAX_DOCS_PER_STEP,
        ),
      },
      options,
    );
  }
}
