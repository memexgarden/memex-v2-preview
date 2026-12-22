import { MEMEX_LOGO_URL } from "./memex-app-logo";

export const MEMEX_APP_RESOURCE_URI = "ui://memex/web-app-v7.html";
export const MEMEX_APP_MIME_TYPE = "text/html;profile=mcp-app";

export function buildMemexAppHtml(webOrigin: string): string {
  const serializedOrigin = JSON.stringify(webOrigin).replaceAll("<", "\\u003c");
  return String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Memex</title>
  <style>
    :root {
      color-scheme: light dark;
      --memex-loading-background: Canvas;
      --memex-loading-text: CanvasText;
    }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; font-family: system-ui, sans-serif; background: var(--memex-loading-background); color: var(--memex-loading-text); }
    iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
    #status { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 1rem; padding: 1.5rem; background: var(--memex-loading-background); color: var(--memex-loading-text); text-align: center; }
    #status img { width: 64px; height: 64px; object-fit: contain; }
    #status-label { max-width: 36ch; margin: 0; font-size: 16px; font-weight: 600; line-height: 1.5; }
    #status[hidden] { display: none; }
  </style>
</head>
<body>
  <iframe id="memex" title="Memex web app" allow="clipboard-write; microphone" referrerpolicy="no-referrer"></iframe>
  <div id="status" role="status" aria-live="polite">
    <img src="${MEMEX_LOGO_URL}" alt="" width="64" height="64">
    <p id="status-label">Opening Memex…</p>
    <a id="sign-in" hidden>Open Memex to sign in</a>
  </div>
  <script>
    const webOrigin = ${serializedOrigin};
    const frame = document.getElementById('memex');
    const status = document.getElementById('status');
    const statusLabel = document.getElementById('status-label');
    const signIn = document.getElementById('sign-in');
    signIn.href = new URL('/dashboard', webOrigin).href;
    signIn.target = '_blank';
    signIn.rel = 'noopener noreferrer';
    const nonce = crypto.randomUUID();
    const pending = new Map();
    let nextId = 0;
    let connectedUserId;
    let connectedAccountReceived = false;
    let frameStarted = false;
    let frameReady = false;
    let loadingTimeout;
    let composerAvailable = false;
    let composerContent = [];
    let composerRevision = 0;

    function applyHostTheme(context) {
      if (context?.theme === 'light' || context?.theme === 'dark') {
        document.documentElement.style.colorScheme = context.theme;
      }
    }

    function updateComposerSnapshot(context) {
      composerContent = context && Array.isArray(context.content) ? context.content : [];
      composerRevision++;
    }

    function getComposerSnapshot() {
      return {
        available: composerAvailable,
        content: composerContent.filter(item => item.type === 'text' && typeof item.text === 'string' &&
          item._meta && typeof item._meta['openai/title'] === 'string' && typeof item._meta['memex/contentId'] === 'string')
      };
    }

    async function handleComposerRequest(message) {
      if (typeof message.id !== 'string') return;
      try {
        if (message.method === 'updateContext') {
          if (!composerAvailable) throw new Error('This host does not support composer attachments.');
          if (!Array.isArray(message.content) || !message.content.every(item => item && item.type === 'text' &&
              typeof item.text === 'string' && typeof item._meta?.['openai/title'] === 'string' &&
              typeof item._meta?.['memex/contentId'] === 'string')) {
            throw new Error('Invalid composer attachment.');
          }
          const revision = composerRevision;
          await request('ui/update-model-context', { content: message.content });
          if (revision === composerRevision) updateComposerSnapshot({ content: message.content });
        } else if (message.method !== 'getContext') {
          throw new Error('Unknown composer request.');
        }
        frame.contentWindow.postMessage({ type: 'MEMEX_MCP_COMPOSER_RESPONSE', nonce, id: message.id,
          result: getComposerSnapshot() }, webOrigin);
      } catch (error) {
        frame.contentWindow.postMessage({ type: 'MEMEX_MCP_COMPOSER_RESPONSE', nonce, id: message.id,
          error: typeof error.message === 'string' ? error.message : 'Could not update the composer.' }, webOrigin);
      }
    }

    function showError(text) {
      clearTimeout(loadingTimeout);
      status.hidden = false;
      statusLabel.textContent = text;
    }

    function request(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error('ChatGPT request timed out'));
        }, 30000);
        pending.set(id, { resolve, reject, timeout });
        window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
      });
    }

    function openApp(result) {
      if (connectedAccountReceived) return;
      connectedUserId = result && result._meta && result._meta.memexAppUserId;
      if (!connectedUserId || result.isError) {
        showError('Could not sign in to Memex. Reconnect Memex with read and write access, then reopen the app.');
        return;
      }
      connectedAccountReceived = true;
      if (frameReady) void sendSession();
    }

    function startFrame() {
      if (frameStarted) return;
      frameStarted = true;
      if (window.location.origin !== webOrigin) {
        showError('Open your dashboard in Memex to continue.');
        signIn.textContent = 'Open Memex';
        signIn.hidden = false;
        return;
      }
      const connection = { parentOrigin: window.location.origin, nonce };
      // The frame name preserves the connection across Memex page navigation.
      frame.name = 'memex-mcp-app:' + JSON.stringify(connection);
      const url = new URL('/dashboard', webOrigin);
      url.searchParams.set('mcpApp', '1');
      url.searchParams.set('parentOrigin', connection.parentOrigin);
      url.searchParams.set('nonce', nonce);
      frame.src = url.href;
      loadingTimeout = setTimeout(() => showError('Memex did not finish opening. Close and reopen the app to try again.'), 60000);
    }

    function sendSession() {
      if (!frameReady || !connectedAccountReceived) return;
      frame.contentWindow.postMessage({
        type: 'MEMEX_MCP_APP_SESSION', nonce, userId: connectedUserId
      }, webOrigin);
    }

    window.addEventListener('message', event => {
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (event.source === frame.contentWindow && event.origin === webOrigin && message.nonce === nonce) {
        if (message.type === 'MEMEX_MCP_COMPOSER_REQUEST') void handleComposerRequest(message);
        if (message.type === 'MEMEX_MCP_APP_READY') {
          frameReady = true;
          void sendSession();
        }
        if (message.type === 'MEMEX_MCP_APP_AUTHENTICATED') {
          clearTimeout(loadingTimeout);
          status.hidden = true;
        }
        if (message.type === 'MEMEX_MCP_APP_AUTH_ERROR') {
          showError('Sign in to Memex with the account connected to ChatGPT, then reopen the app.');
          signIn.hidden = false;
        }
        return;
      }
      if (event.source !== window.parent || message.jsonrpc !== '2.0') return;
      if (message.method === 'ui/resource-teardown') {
        clearTimeout(loadingTimeout);
        connectedUserId = undefined;
        frame.src = 'about:blank';
        window.parent.postMessage({ jsonrpc: '2.0', id: message.id, result: {} }, '*');
        return;
      }
      if (typeof message.id === 'number') {
        const handler = pending.get(message.id);
        if (!handler) return;
        pending.delete(message.id);
        clearTimeout(handler.timeout);
        if (message.error) handler.reject(message.error);
        else handler.resolve(message.result);
      } else if (message.method === 'ui/notifications/tool-result') {
        openApp(message.params);
      } else if (message.method === 'ui/notifications/host-context-changed') {
        applyHostTheme(message.params);
        if (Object.prototype.hasOwnProperty.call(message.params || {}, 'openai/modelContext')) {
          updateComposerSnapshot(message.params['openai/modelContext']);
        }
      } else if (message.method === 'ui/notifications/tool-cancelled') {
        showError('Memex could not open. Close and reopen the app to try again.');
      }
    });

    // Start loading while the host identifies the connected account.
    startFrame();
    request('ui/initialize', {
      appInfo: { name: 'Memex', version: '7.0.0' },
      appCapabilities: { availableDisplayModes: ['fullscreen'] },
      protocolVersion: '2026-01-26'
    }).then(result => {
      applyHostTheme(result.hostContext);
      composerAvailable = result.hostCapabilities?.updateModelContext?.text != null;
      updateComposerSnapshot(result.hostContext?.['openai/modelContext']);
      window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*');
    }).catch(() => showError('Could not connect Memex to ChatGPT. Close and reopen the app to try again.'));
  </script>
</body>
</html>`;
}
