import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

export async function testCors(
    _payload: unknown,
    deps: WrapperDeps,
): Promise<Response> {
    const { request } = deps
    const url = new URL(request.url)
    const mode = url.searchParams.get('mode')

    if (mode === 'bridge') {
        const html = `
<html>
  <body>
    <script>
      (async () => {
        try {
          const resp = await fetch(window.location.origin + window.location.pathname);
          const data = await resp.json();

          // Send multiple times to ensure the background tab receives it
          const send = () => {
            if (window.opener) {
              window.opener.postMessage({
                memex: true,
                payload: data
              }, '*');
            }
          };
          
          send();
          // Small delay before closing to allow mobile OS to context switch
          setTimeout(() => {
            send();
            window.close();
          }, 300);
        } catch (e) {
          if (window.opener) {
            window.opener.postMessage({ memex: true, payload: 'Error: ' + e.message }, '*');
          }
          setTimeout(() => window.close(), 300);
        }
      })();
    </script>
    <div style="font-family: sans-serif; padding: 20px;">
        <h3>Memex CSP Bridge</h3>
        <p>Testing connection and sending results back...</p>
    </div>
  </body>
</html>
                `.trim()

        return new Response(html, {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
        })
    }

    return new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    })
}

export const testCorsOptions: WrapperOptions = {
    cors: {
        allowedOrigins: ['*'],
        allowCredentials: false,
    },
}
