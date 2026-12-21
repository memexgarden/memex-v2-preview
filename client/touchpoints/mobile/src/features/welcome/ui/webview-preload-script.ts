export function buildWebViewPreloadScript(params: {
    backgroundColor: string
    colorTheme: 'light' | 'dark'
    storageStatements: string
}): string {
    const backgroundColor = JSON.stringify(params.backgroundColor)
    const colorTheme = JSON.stringify(params.colorTheme)
    return `(() => {
  try {
    const initialBackgroundColor = ${backgroundColor};
    const initialColorTheme = ${colorTheme};

    const applyInitialBackground = () => {
      if (document.documentElement) {
        document.documentElement.dataset.memexTheme = initialColorTheme;
        document.documentElement.style.backgroundColor = initialBackgroundColor;
        document.documentElement.style.colorScheme = initialColorTheme;
      }
      if (document.body) {
        document.body.style.backgroundColor = initialBackgroundColor;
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
        document.documentElement.style.backgroundColor = initialBackgroundColor;
      }
      if (document.body) {
        document.body.style.width = '100%';
        document.body.style.maxWidth = '100%';
        document.body.style.overflowX = 'hidden';
        document.body.style.backgroundColor = initialBackgroundColor;
      }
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
true;`
}
