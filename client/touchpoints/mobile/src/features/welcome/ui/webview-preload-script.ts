export function buildWebViewPreloadScript(params: {
  /**
   * The background that a Memex page shows until its own styles load. Null
   * for a website: the inline colours would win over the site's own styles
   * and leave, for example, its light text on our light background.
   */
  shell: { backgroundColor: string; colorTheme: "light" | "dark" } | null;
  storageStatements: string;
}): string {
  const shell = JSON.stringify(params.shell);
  return `(() => {
  try {
    const shell = ${shell};

    const applyInitialBackground = () => {
      if (!shell) return;
      if (document.documentElement) {
        document.documentElement.dataset.memexTheme = shell.colorTheme;
        document.documentElement.style.backgroundColor = shell.backgroundColor;
        document.documentElement.style.colorScheme = shell.colorTheme;
      }
      if (document.body) {
        document.body.style.backgroundColor = shell.backgroundColor;
      }
    };

    const ensureViewport = () => {
      let meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute('name', 'viewport');
        document.head.appendChild(meta);
      }
      const isViewerRoute = window.location.pathname === '/viewer';
      meta.setAttribute(
        'content',
        isViewerRoute
          ? 'width=device-width, initial-scale=1, viewport-fit=cover'
          : 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover'
      );
    };

    const applyLayoutGuards = () => {
      if (document.documentElement) {
        document.documentElement.style.width = '100%';
        document.documentElement.style.maxWidth = '100%';
        document.documentElement.style.overflowX = 'hidden';
      }
      if (document.body) {
        document.body.style.width = '100%';
        document.body.style.maxWidth = '100%';
        document.body.style.overflowX = 'hidden';
      }
      applyInitialBackground();
    };

${params.storageStatements}
    applyInitialBackground();
    ensureViewport();
    applyLayoutGuards();
    document.addEventListener('DOMContentLoaded', applyInitialBackground);
    window.addEventListener('load', applyLayoutGuards);
  } catch {
  }
})();
true;`;
}
