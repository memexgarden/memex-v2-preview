export const MEMEX_APP_RESOURCE_URI = 'ui://memex/web-app-v7.html'
export const MEMEX_APP_MIME_TYPE = 'text/html;profile=mcp-app'

// The loading logo comes from client/src/files/icons/memexlogosolid.svg.
// The data URL lets it load without a network request.
const MEMEX_LOGO_URL =
    'data:image/svg+xml,%3Csvg%20width%3D%22422%22%20height%3D%22488%22%20viewBox%3D%220%200%20422%20488%22%20fill%3D%22none%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%0A%3Cpath%20d%3D%22M309.045%20394.27C311.188%20397.489%20314.691%20399.225%20318.245%20399.225C320.38%20399.225%20322.53%20398.603%20324.429%20397.309C329.505%20393.844%20330.85%20386.869%20327.429%20381.727C318.347%20368.069%20312.562%20359.53%20308.35%20354.299C316.537%20305.482%20287.099%20288.187%20268.537%20282.2C262.692%20280.299%20256.463%20283.577%20254.609%20289.489C252.754%20295.401%20255.976%20301.71%20261.806%20303.589C281.704%20310.005%20289.847%20323.707%20287.098%20346.454C271.393%20347.16%20251.56%20353.683%20244.324%20374.867C242.329%20380.726%20245.395%20387.118%20251.181%20389.146C252.378%20389.562%20253.604%20389.767%20254.801%20389.767C259.397%20389.767%20263.691%20386.848%20265.279%20382.208C269.414%20370.072%20284.415%20368.838%20291.465%20368.953C295.251%20373.954%20302.803%20384.894%20309.045%20394.27Z%22%20fill%3D%22%237ECB98%22%2F%3E%0A%3Cpath%20d%3D%22M316.937%20135.632C318.924%20139.441%20322.774%20141.619%20326.749%20141.619C328.493%20141.619%20330.266%20141.199%20331.907%20140.324C337.323%20137.428%20339.4%20130.655%20336.547%20125.169C335.033%20122.258%20299.047%2053.863%20251.447%2056.9763C245.329%2057.3579%20240.69%2062.6864%20241.065%2068.8756C241.442%2075.0645%20246.873%2079.7569%20252.814%2079.3829C280.545%2077.4596%20308.461%20119.399%20316.937%20135.632Z%22%20fill%3D%22%237ECB98%22%2F%3E%0A%3Cpath%20d%3D%22M95.3964%20141.624C93.6526%20141.624%2091.8869%20141.203%2090.2463%20140.329C84.8227%20137.441%2082.7464%20130.653%2085.5988%20125.167C87.1136%20122.256%20123.099%2053.891%20170.692%2056.9744C176.81%2057.3543%20181.451%2062.6844%20181.074%2068.8736C180.699%2075.0629%20175.347%2079.7477%20169.325%2079.381C141.616%2077.4652%20113.648%20119.39%20105.21%20135.622C103.23%20139.439%2099.3791%20141.624%2095.3964%20141.624Z%22%20fill%3D%22%237ECB98%22%2F%3E%0A%3Cpath%20d%3D%22M103.75%20399.225C101.615%20399.225%2099.4645%20398.603%2097.5655%20397.309C92.4893%20393.844%2091.1444%20386.869%2094.5655%20381.728C103.639%20368.077%20109.433%20359.538%20113.637%20354.307C105.442%20305.482%20134.888%20288.187%20153.457%20282.2C159.294%20280.299%20165.516%20283.577%20167.378%20289.489C169.233%20295.394%20166.011%20301.71%20160.181%20303.589C140.284%20310.005%20132.141%20323.706%20134.889%20346.451C150.594%20347.141%20170.493%20353.658%20177.739%20374.869C179.734%20380.729%20176.668%20387.12%20170.882%20389.148C169.685%20389.569%20168.458%20389.77%20167.262%20389.77C162.666%20389.77%20158.372%20386.851%20156.784%20382.211C152.574%20369.873%20137.538%20368.745%20130.552%20368.922C126.775%20373.902%20119.203%20384.871%20112.949%20394.27C110.807%20397.488%20107.304%20399.225%20103.75%20399.225Z%22%20fill%3D%22%237ECB98%22%2F%3E%0A%3Cpath%20fill-rule%3D%22evenodd%22%20clip-rule%3D%22evenodd%22%20d%3D%22M256.064%200C239.808%200%20225.598%205.47796%20216.059%2015.4243C214.166%2017.3963%20212.48%2019.5096%20211.006%2021.7504C209.533%2019.5104%20207.847%2017.398%20205.955%2015.4268C196.411%205.4783%20182.202%200.000110059%20165.945%200.000110059C152.113%200.000110059%20138.125%204.00411%20127.558%2010.9864C121.617%2014.908%20114.191%2018.4853%20106.329%2022.2721L106.318%2022.2772C86.7028%2031.7281%2064.4746%2042.4377%2051.6272%2064.9899C43.1223%2079.9351%2043.647%2093.4509%2044.0385%20103.322L44.0538%20103.733C44.1636%20106.682%2044.2627%20109.343%2044.1193%20111.854C42.2059%20113.837%2038.2671%20116.883%2035.7548%20118.821C31.2106%20122.324%2026.5184%20125.946%2022.6982%20130.346C-8.11442%20165.82%20-0.186083%20198.165%204.55042%20217.488C5.57756%20221.664%206.54532%20225.608%206.84134%20228.437C7.41371%20233.849%206.83609%20245.327%206.36807%20254.628L6.33865%20255.215C5.90089%20263.972%205.48869%20272.218%205.77958%20278.25C6.23545%20287.679%2010.2869%20297.453%2015.5332%20309.248C16.76%20311.995%2018.1415%20315.108%2018.6291%20316.522C22.6707%20328.272%2025.368%20352.557%2026.2473%20360.535C33.7027%20427.73%2080.4137%20451.851%20114.529%20469.468L114.542%20469.474C120.479%20472.541%20126.085%20475.436%20131.21%20478.375C140.668%20483.816%20155.018%20487.334%20167.772%20487.334C188.268%20487.334%20203.914%20478.303%20211.007%20463.099C218.099%20478.304%20233.746%20487.335%20254.243%20487.335C266.996%20487.335%20281.346%20483.818%20290.804%20478.377C295.93%20475.437%20301.536%20472.542%20307.475%20469.475L307.485%20469.469C341.6%20451.853%20388.312%20427.731%20395.767%20360.536C396.646%20352.559%20399.343%20328.281%20403.385%20316.531C403.876%20315.109%20405.254%20311.996%20406.482%20309.25C411.728%20297.455%20415.777%20287.681%20416.235%20278.244C416.526%20272.214%20416.113%20263.959%20415.675%20255.193L415.652%20254.733C415.18%20245.414%20414.595%20233.87%20415.168%20228.438C415.462%20225.61%20416.431%20221.665%20417.459%20217.489C422.195%20198.166%20430.123%20165.821%20399.311%20130.347C395.491%20125.947%20390.799%20122.325%20386.254%20118.822C383.742%20116.884%20379.803%20113.838%20377.89%20111.855C377.744%20109.313%20377.846%20106.617%20377.959%20103.624L377.97%20103.323C378.363%2093.4521%20378.887%2079.9362%20370.382%2064.9909C357.535%2042.4388%20335.307%2031.7292%20315.691%2022.2783L315.681%2022.2733C307.819%2018.4867%20300.4%2014.9091%20294.459%2010.9876C283.886%204.00517%20269.896%200%20256.064%200ZM272.94%20184.629C264.972%20142.375%20241.462%20127.985%20226.014%20123.089C226.163%20199.724%20226.184%20315.88%20225.879%20374.931C225.878%20375.313%20225.876%20375.695%20225.873%20376.074L225.875%20375.667L225.868%20376.613L225.873%20376.074L225.862%20378.077C225.863%20377.715%20225.864%20377.369%20225.864%20377.038L225.863%20377.194C225.856%20378.337%20225.849%20379.376%20225.849%20380.113L225.856%20379.164L225.849%20380.295V380.388C225.724%20401.889%20225.989%20426.534%20229.352%20447.773C231.406%20460.788%20242.593%20464.881%20254.238%20464.881C264.273%20464.881%20274.662%20461.842%20279.857%20458.849C285.089%20455.842%20290.647%20452.955%20296.344%20450.012C294.166%20450.132%20292.007%20450.191%20289.874%20450.191C272.746%20450.191%20257.318%20446.381%20247.298%20439.204C242.303%20435.626%20241.113%20428.622%20244.653%20423.555C248.177%20418.496%20255.123%20417.299%20260.104%20420.876C268.076%20426.594%20287.384%20430.463%20310.926%20425.501C333.633%20420.704%20351.906%20409.164%20361.054%20393.837C362.171%20391.965%20363.739%20390.544%20365.531%20389.629C369.522%20380.599%20372.381%20370.185%20373.728%20358.026C374.278%20353.074%20374.901%20347.795%20375.62%20342.496C374.897%20341.843%20374.247%20341.083%20373.696%20340.22C355.777%20312.245%20300.646%20239.629%20261.218%20239.554C255.092%20239.539%20250.142%20234.503%20250.156%20228.306C250.164%20222.117%20255.122%20217.103%20261.24%20217.103H261.255C308.029%20217.187%20359.181%20280.852%20381.493%20312.124C381.802%20311.085%20382.12%20310.087%20382.447%20309.134C383.255%20306.786%20384.681%20303.579%20386.265%20300.018C389.668%20292.369%20393.798%20283.083%20394.085%20277.148C394.19%20274.989%20394.176%20272.296%20394.091%20269.26C365.117%20258.108%20322.131%20225.079%20337.112%20165.959C338.634%20159.957%20344.657%20156.327%20350.612%20157.884C356.538%20159.418%20360.115%20165.54%20358.593%20171.549C348.126%20212.823%20375.51%20234.59%20392.959%20243.958C392.706%20237.07%20392.642%20230.641%20393.125%20226.056C393.583%20221.692%20394.725%20217.032%20395.941%20212.068C400.378%20193.964%20405.807%20171.812%20382.669%20145.171C380.301%20142.446%20376.661%20139.638%20372.824%20136.678C365.32%20130.889%20357.066%20124.521%20356.112%20117.069C355.451%20111.884%20355.639%20107.09%20355.821%20102.439C356.163%2093.7327%20356.484%2085.5295%20351.176%2076.207C341.782%2059.709%20323.752%2051.0231%20306.162%2042.5494C297.796%2038.519%20289.529%2034.5367%20282.339%2029.7847C275.334%2025.1594%20265.536%2022.4505%20256.063%2022.4505C240.169%2022.4505%20225.168%2030.0654%20225.699%2048.9771C225.796%2052.3383%20225.889%2071.8325%20225.962%20100.192C246.652%20105.199%20283.752%20122.267%20294.725%20180.415C295.87%20186.507%20291.931%20192.382%20285.91%20193.55C285.207%20193.684%20284.513%20193.754%20283.819%20193.754C278.609%20193.754%20273.96%20190.009%20272.94%20184.629ZM196.046%20100.202C175.35%20105.223%20138.298%20122.309%20127.332%20180.415C126.187%20186.507%20130.125%20192.382%20136.147%20193.549C136.849%20193.69%20137.544%20193.754%20138.238%20193.754C143.448%20193.754%20148.095%20190.01%20149.115%20184.629C156.992%20142.867%20180.499%20128.329%20195.994%20123.268C195.846%20199.922%20195.823%20315.977%20196.127%20374.968L196.13%20375.532L196.127%20375.149L196.135%20376.401L196.157%20380.292V380.386C196.284%20401.887%20196.012%20426.531%20192.654%20447.77C190.6%20460.785%20179.42%20464.878%20167.767%20464.878C157.733%20464.878%20147.344%20461.84%20142.149%20458.846C136.919%20455.841%20131.365%20452.955%20125.67%20450.014C127.86%20450.134%20130.031%20450.194%20132.175%20450.194C149.303%20450.194%20164.731%20446.384%20174.751%20439.207C179.746%20435.63%20180.935%20428.625%20177.396%20423.558C173.864%20418.5%20166.926%20417.302%20161.945%20420.879C153.972%20426.597%20134.665%20430.467%20111.123%20425.505C88.4159%20420.708%2070.1425%20409.167%2060.9948%20393.84C59.8669%20391.95%2058.2787%20390.519%2056.4647%20389.603C52.4788%20380.579%2049.6237%20370.173%2048.2775%20358.024C47.7278%20353.07%2047.1046%20347.789%2046.3856%20342.489C47.1053%20341.837%2047.752%20341.079%2048.3019%20340.22C66.1984%20312.245%20121.299%20239.63%20160.787%20239.554C166.912%20239.539%20171.863%20234.503%20171.848%20228.306C171.841%20222.117%20166.883%20217.103%20160.765%20217.103H160.75C113.974%20217.187%2062.8261%20280.839%2040.5107%20312.115C40.2025%20311.078%2039.8852%20310.082%2039.5583%20309.132C38.7509%20306.783%2037.3248%20303.577%2035.7409%20300.016C32.3383%20292.366%2028.2078%20283.079%2027.9204%20277.146C27.8162%20274.995%2027.8304%20272.315%2027.914%20269.294C56.8887%20258.176%2099.9801%20225.14%2084.9832%20165.959C83.461%20159.957%2077.4241%20156.327%2071.4832%20157.884C65.5572%20159.418%2061.9807%20165.54%2063.5029%20171.549C73.989%20212.896%2046.4912%20234.667%2029.0453%20244.008C29.2995%20237.101%2029.3651%20230.65%2028.8812%20226.053C28.4232%20221.689%2027.2812%20217.029%2026.0645%20212.065C21.6277%20193.961%2016.1987%20171.809%2039.3368%20145.168C41.7045%20142.443%2045.345%20139.635%2049.1818%20136.675C56.6858%20130.887%2064.9408%20124.519%2065.8943%20117.066C66.5554%20111.881%2066.3675%20107.087%2066.1852%20102.437C65.8438%2093.7297%2065.5222%2085.5266%2070.8303%2076.2041C80.2243%2059.7061%2098.2546%2051.0202%20115.844%2042.5465C124.211%2038.5162%20132.477%2034.5339%20139.668%2029.7818C146.68%2025.1495%20156.471%2022.4476%20165.943%2022.4476C181.837%2022.4476%20196.839%2030.0703%20196.307%2048.9745C196.211%2052.3362%20196.119%2071.836%20196.046%20100.202ZM196.138%20376.902L196.135%20376.401L196.13%20375.532L196.138%20376.902ZM196.157%20380.111C196.154%20379.315%20196.15%20378.587%20196.145%20377.914L196.157%20380.111Z%22%20fill%3D%22%237ECB98%22%2F%3E%0A%3C%2Fsvg%3E'

export function buildMemexAppHtml(webOrigin: string): string {
    const serializedOrigin = JSON.stringify(webOrigin).replaceAll(
        '<',
        '\\u003c',
    )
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
</html>`
}
