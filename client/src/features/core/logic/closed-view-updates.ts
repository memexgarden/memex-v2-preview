/**
 * Applies the state updates of a write that can outlive its view. A closed
 * Logic ignores `setState`, so an update that arrives then waits until the
 * view opens again. A write that still runs applies its updates itself.
 */
export class ClosedViewUpdates {
  private waiting: { userId: string | undefined; update: () => void }[] = [];

  constructor(
    private readonly view: {
      isClosed: () => boolean;
      getUserId: () => string | undefined;
    },
  ) {}

  apply(update: () => void): void {
    if (this.view.isClosed()) {
      this.waiting.push({ userId: this.view.getUserId(), update });
    } else {
      update();
    }
  }

  /** Call it when the view opens. The next account gets no waiting update. */
  applyWaiting(): void {
    const { waiting } = this;
    this.waiting = [];
    const userId = this.view.getUserId();
    for (const entry of waiting) {
      if (entry.userId === userId) entry.update();
    }
  }
}
