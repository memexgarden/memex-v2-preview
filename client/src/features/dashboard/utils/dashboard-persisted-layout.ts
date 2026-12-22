export type ColumnType = "search" | "agent-chat";
export type DashboardSidebarMode = "locked" | "overlay";
export const DASHBOARD_ACTIVE_SIDEBAR_STORAGE_KEY =
  "dashboardActiveSidebarState";
export const DASHBOARD_ACTIVE_SIDEBAR_MODE_STORAGE_KEY =
  "dashboardActiveSidebarMode";
export const DASHBOARD_SURFACE_LAYOUT_STORAGE_KEY =
  "dashboardSurfaceLayoutState";

const DASHBOARD_LOCKED_SIDEBAR_MIN_WIDTH = 240;
const DASHBOARD_LOCKED_SIDEBAR_MAX_WIDTH = 480;

export function clampDashboardLockedSidebarWidth(width: number): number {
  return Math.min(
    DASHBOARD_LOCKED_SIDEBAR_MAX_WIDTH,
    Math.max(DASHBOARD_LOCKED_SIDEBAR_MIN_WIDTH, width),
  );
}

type PersistedDashboardSidebarState = {
  isOpen: boolean;
  mode: DashboardSidebarMode;
  width?: number;
};

export type PersistedDashboardSurfaceLayoutState = {
  primaryColumn: ColumnType;
  secondaryColumn: ColumnType | null;
  focusedColumn: ColumnType;
  sideColumnWidthPercent: number | null;
};

export type DashboardInitialActiveSidebarState = {
  activeSidebarIsOpen: boolean;
  activeSidebarMode: DashboardSidebarMode;
  activeSidebarWidth: number;
  activeSidebarPointerHasEnteredOverlay: boolean;
  activeSidebarShouldAnimate: boolean;
};

export const getDefaultDashboardActiveSidebarState =
  (): DashboardInitialActiveSidebarState => ({
    activeSidebarIsOpen: false,
    activeSidebarMode: "locked",
    activeSidebarWidth: 280,
    activeSidebarPointerHasEnteredOverlay: false,
    activeSidebarShouldAnimate: false,
  });

export const getDefaultDashboardSurfaceLayoutState =
  (): PersistedDashboardSurfaceLayoutState => ({
    primaryColumn: "search",
    secondaryColumn: null,
    focusedColumn: "search",
    sideColumnWidthPercent: null,
  });

function normalizeDashboardColumnType(value: unknown): ColumnType | null {
  if (value === "ai-chat" || value === "agent-chat") {
    return "agent-chat";
  }

  if (value === "search") {
    return "search";
  }

  return null;
}

export function resolvePersistedDashboardActiveSidebarState(
  value: unknown,
): DashboardInitialActiveSidebarState {
  if (!value || typeof value !== "object") {
    return getDefaultDashboardActiveSidebarState();
  }

  const candidate = value as Partial<PersistedDashboardSidebarState>;
  const mode =
    candidate.mode === "locked" || candidate.mode === "overlay"
      ? candidate.mode
      : "locked";

  return {
    activeSidebarIsOpen: candidate.isOpen === true,
    activeSidebarMode: mode,
    activeSidebarWidth: clampDashboardLockedSidebarWidth(
      candidate.width ?? 280,
    ),
    activeSidebarPointerHasEnteredOverlay: false,
    activeSidebarShouldAnimate: false,
  };
}

export function resolvePersistedDashboardActiveSidebarMode(
  value: unknown,
): DashboardSidebarMode | null {
  return value === "locked" || value === "overlay" ? value : null;
}

export function resolvePersistedDashboardSurfaceLayoutState(
  value: unknown,
): PersistedDashboardSurfaceLayoutState {
  if (!value || typeof value !== "object") {
    return getDefaultDashboardSurfaceLayoutState();
  }

  const candidate = value as Partial<PersistedDashboardSurfaceLayoutState>;
  const primaryColumn =
    normalizeDashboardColumnType(candidate.primaryColumn) ?? "search";
  const candidateSecondaryColumn = normalizeDashboardColumnType(
    candidate.secondaryColumn,
  );
  const secondaryColumn =
    candidateSecondaryColumn != null &&
    candidateSecondaryColumn !== primaryColumn
      ? candidateSecondaryColumn
      : null;
  const candidateFocusedColumn = normalizeDashboardColumnType(
    candidate.focusedColumn,
  );
  const focusedColumn =
    candidateFocusedColumn != null &&
    (candidateFocusedColumn === primaryColumn ||
      candidateFocusedColumn === secondaryColumn)
      ? candidateFocusedColumn
      : primaryColumn;
  const sideColumnWidthPercent =
    typeof candidate.sideColumnWidthPercent === "number" &&
    Number.isFinite(candidate.sideColumnWidthPercent) &&
    candidate.sideColumnWidthPercent > 0 &&
    candidate.sideColumnWidthPercent < 1
      ? candidate.sideColumnWidthPercent
      : null;

  return {
    primaryColumn,
    secondaryColumn,
    focusedColumn,
    sideColumnWidthPercent,
  };
}
