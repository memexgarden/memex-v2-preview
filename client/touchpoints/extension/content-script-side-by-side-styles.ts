/** Makes room for the sidebar beside the page. Returns the function that removes the styles. */
export function addSideBySideStyles(): () => void {
  const style = document.createElement("style");
  style.id = "memex-global-styles";
  style.textContent = `
        html.memex-side-by-side {
            margin-right: var(--memex-sidebar-width) !important;
            width: calc(100% - var(--memex-sidebar-width)) !important;
        }

        html.memex-side-by-side body {
            max-width: 100% !important;
            overflow-x: hidden !important;
        }
    `;
  (document.head ?? document.documentElement).appendChild(style);
  return () => style.remove();
}
