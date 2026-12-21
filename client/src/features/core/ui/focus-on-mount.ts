// Module-level, so React sees the same ref every render: an inline callback
// would run again on each render and pull the focus back.
export const focusOnMount = (element: HTMLElement | null): void => {
  element?.focus();
};
