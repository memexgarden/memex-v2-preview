import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { OnboardingTaskQueue } from "./get-started-task-queue";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import type { CurrentUser } from "./get-started-view";

/** Saves the onboarding path of the current user and keeps the local user equal to it. */
export class OnboardingPathSaver {
  private pendingDraftSave: Promise<void> = Promise.resolve();

  constructor(
    private readonly deps: {
      tasks: OnboardingTaskQueue;
      getContext: () => GetStartedPageLogicDependencies["context"];
      onDraftSaveFailed: () => void;
    },
  ) {}

  private get currentUser(): CurrentUser | null {
    return this.deps.getContext().globalState.user ?? null;
  }

  /** Does nothing when `userId` is not the current account: the result belongs to the previous one. */
  updateLocalUser(params: {
    userId: string;
    onboardingPath: OnboardingPathDoc;
    entitlements?: CurrentUser["entitlements"];
  }): void {
    const currentUser = this.currentUser;
    if (currentUser?.id !== params.userId) return;
    this.deps.getContext().globalLogic.setCurrentUser({
      ...currentUser,
      onboardingPath: params.onboardingPath,
      ...(params.entitlements ? { entitlements: params.entitlements } : {}),
    });
  }

  async save(
    nextPath: OnboardingPathDoc,
    expectedUserId: string | null | undefined = this.currentUser?.id,
  ): Promise<OnboardingPathDoc> {
    if (expectedUserId == null) {
      throw new Error("Sign in to save onboarding.");
    }
    return this.deps.tasks.run("persistPath", async () => {
      const savedPath = await this.deps
        .getContext()
        .bgModules.onboarding.saveCurrentOnboardingPath(nextPath, {
          expectedUserId,
        });
      this.updateLocalUser({
        userId: expectedUserId,
        onboardingPath: savedPath,
      });
      return savedPath;
    });
  }

  saveDraftInBackground(nextPath: OnboardingPathDoc): void {
    const expectedUserId = this.currentUser?.id;
    if (expectedUserId == null) return;
    this.updateLocalUser({
      userId: expectedUserId,
      onboardingPath: nextPath,
    });
    this.pendingDraftSave = this.pendingDraftSave
      .catch(() => undefined)
      .then(() =>
        this.deps.tasks.run("questionnaireDraft", () =>
          this.deps
            .getContext()
            .bgModules.onboarding.saveCurrentOnboardingPath(nextPath, {
              expectedUserId,
            }),
        ),
      )
      .then(() => undefined)
      .catch((error) => {
        if (this.currentUser?.id === expectedUserId) {
          this.deps.onDraftSaveFailed();
          console.error(
            "Failed to persist onboarding questionnaire draft",
            error,
          );
        }
      });
  }

  waitForDraftSave(): Promise<void> {
    return this.pendingDraftSave;
  }
}
