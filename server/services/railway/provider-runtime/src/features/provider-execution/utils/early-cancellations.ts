interface EarlyCancellation {
  userId: string;
  executionId: string;
  expiresAt: number;
}

/**
 * Remembers the Stop of a run that is not saved yet. The start of that run can
 * still be on its way, or wait for an earlier run of its session. Only this
 * process knows these entries. Old ones leave at the next call, without a timer.
 */
export class EarlyCancellations {
  /** The oldest entry is first, because all entries live equally long. */
  private entries: EarlyCancellation[] = [];

  constructor(
    private readonly limits = {
      // A provider process may run for 30 minutes, and the next start of its
      // session waits for it.
      lifetimeMs: 35 * 60_000,
      maxEntries: 1_000,
      // One user must not push out the entries of the others.
      maxEntriesPerUser: 150,
    },
  ) {}

  get size(): number {
    return this.entries.length;
  }

  add(userId: string, executionId: string): void {
    this.take(userId, executionId);
    const { lifetimeMs, maxEntries, maxEntriesPerUser } = this.limits;
    const own = this.entries.filter((entry) => entry.userId === userId);
    const dropped =
      own.length >= maxEntriesPerUser
        ? own[0]
        : this.entries.length >= maxEntries
          ? this.entries[0]
          : undefined;
    if (dropped) {
      this.entries = this.entries.filter((entry) => entry !== dropped);
      console.warn("[provider-runtime] early_cancellation_dropped", {
        executionId: dropped.executionId,
      });
    }
    this.entries.push({
      userId,
      executionId: executionId.toLowerCase(),
      expiresAt: Date.now() + lifetimeMs,
    });
  }

  /** Whether this user stopped the run before. Forgets the entry. */
  take(userId: string, executionId: string): boolean {
    const now = Date.now();
    // The database compares IDs without their case.
    const id = executionId.toLowerCase();
    let found = false;
    this.entries = this.entries.filter((entry) => {
      if (entry.expiresAt <= now) return false;
      if (entry.userId !== userId || entry.executionId !== id) return true;
      found = true;
      return false;
    });
    return found;
  }

  clear(): void {
    this.entries = [];
  }
}
