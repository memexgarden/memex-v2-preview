import type { ObsidianSidebarSessionCache } from "./sidebar-session-cache";

/**
 * Owns the sidebar pages of one loaded plugin. A closed pane parks its page for
 * the next open. The host cannot see if a page still sends an accepted message,
 * so only plugin unload removes a page. There are never more pages than panes
 * that were open at the same time.
 */
export class ObsidianSidebarSessionPool {
  private readonly sessions = new Set<ObsidianSidebarSessionCache>();
  private parked: ObsidianSidebarSessionCache[] = [];

  constructor(
    private readonly createSession: () => ObsidianSidebarSessionCache,
  ) {}

  /** Gives the page that closed last, or a new one, to a single pane. */
  take(): ObsidianSidebarSessionCache {
    const session = this.parked.pop() ?? this.createSession();
    this.sessions.add(session);
    return session;
  }

  park(session: ObsidianSidebarSessionCache): void {
    if (!this.sessions.has(session)) return;
    if (!session.hasPage) {
      // The pane closed before it opened a page, so there is nothing to keep.
      this.sessions.delete(session);
      return;
    }
    session.park();
    this.parked.push(session);
  }

  dispose(): void {
    for (const session of this.sessions) session.dispose();
    this.sessions.clear();
    this.parked = [];
  }
}
