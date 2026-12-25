import { Effect } from "effect";
import { io } from "./io.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const SELF_HOSTED_MERGED_GLOBAL_OPTIONS = `{
\tadmin off
\tpersist_config off
\tservers :{$MEMEX_GATEWAY_LISTEN_PORT:8000} {
\t\ttrusted_proxies static private_ranges
\t}
\tlog {
\t\tformat filter {
\t\t\trequest>uri regexp "[?#].*$" ""
\t\t\trequest>headers>X-Memex-Key delete
\t\t\trequest>headers>X-Api-Key delete
\t\t\trequest>headers>Apikey delete
\t\t\trequest>headers>Authorization delete
\t\t\trequest>headers>Cookie delete
\t\t\trequest>headers>X-Memex-Storage-Gateway-Secret delete
\t\t\trequest>headers>X-Memex-Auth-Gateway-Secret delete
\t\t\trequest>headers>Referer regexp "[?#].*$" ""
\t\t\tresp_headers>Location regexp "[?#].*$" ""
\t\t\tresp_headers>Set-Auth-Token delete
\t\t\twrap json
\t\t}
\t}
}
`;

function stripLeadingGlobalOptions(source) {
  let index = 0;
  const len = source.length;
  while (index < len) {
    const ch = source[index];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      index += 1;
    } else if (ch === "#") {
      while (index < len && source[index] !== "\n") index += 1;
    } else {
      break;
    }
  }
  if (source[index] !== "{") return source;
  const afterOpen = source[index + 1];
  if (
    afterOpen !== undefined &&
    afterOpen !== " " &&
    afterOpen !== "\t" &&
    afterOpen !== "\r" &&
    afterOpen !== "\n" &&
    afterOpen !== "#"
  ) {
    return source;
  }

  let depth = 0;
  let inDoubleQuote = false;
  let inBacktick = false;
  while (index < len) {
    const ch = source[index];
    if (inDoubleQuote) {
      if (ch === "\\") {
        index += 2;
        continue;
      }
      if (ch === '"') inDoubleQuote = false;
    } else if (inBacktick) {
      if (ch === "`") inBacktick = false;
    } else if (ch === "#") {
      while (index < len && source[index] !== "\n") index += 1;
      continue;
    } else if (ch === '"') {
      inDoubleQuote = true;
    } else if (ch === "`") {
      inBacktick = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        index += 1;
        break;
      }
    }
    index += 1;
  }
  return source.slice(index).trimStart();
}

export function applySelfHostedGatewayProxy(gateway, config, serverPort) {
  const baseGatewayCaddyfile =
    gateway.env.MEMEX_GATEWAY_CADDYFILE ||
    path.join(
      config.repoRoot,
      "server/services/railway/rest-gateway/Caddyfile",
    );
  const proxyCaddyfile =
    config.env.MEMEX_PROXY_CADDYFILE?.trim() ||
    path.join(
      config.repoRoot,
      "client/touchpoints/self-hosting/proxy/Caddyfile",
    );
  const caddyDataDir =
    config.env.XDG_DATA_HOME?.trim() || path.join(config.dataDir, "caddy");
  const caddyConfigDir =
    config.env.XDG_CONFIG_HOME?.trim() || path.join(config.stateDir, "caddy");
  const mergedCaddyfile = path.join(config.stateDir, "caddy", "Caddyfile");

  gateway.env = {
    ...gateway.env,
    MEMEX_GATEWAY_CADDYFILE: mergedCaddyfile,
    MEMEX_CADDY_SITE_ADDRESS:
      config.env.MEMEX_CADDY_SITE_ADDRESS?.trim() || ":80",
    MEMEX_SERVER_UPSTREAM:
      config.env.MEMEX_SERVER_UPSTREAM?.trim() || `127.0.0.1:${serverPort}`,
    MEMEX_AUTH_GATEWAY_SECRET: config.credentials.authGatewaySecret,
    XDG_DATA_HOME: caddyDataDir,
    XDG_CONFIG_HOME: caddyConfigDir,
  };

  const originalBeforeStart = gateway.beforeStart;
  gateway.beforeStart = () =>
    Effect.gen(function* () {
      if (originalBeforeStart) {
        yield* originalBeforeStart();
      }
      yield* io(() => mkdir(caddyDataDir, { recursive: true, mode: 0o700 }));
      yield* io(() => mkdir(caddyConfigDir, { recursive: true, mode: 0o700 }));
      yield* io(() =>
        mkdir(path.dirname(mergedCaddyfile), {
          recursive: true,
          mode: 0o700,
        }),
      );
      const [gatewaySource, proxySource] = yield* Effect.all(
        [
          io((signal) =>
            readFile(baseGatewayCaddyfile, { encoding: "utf8", signal }),
          ),
          io((signal) =>
            readFile(proxyCaddyfile, { encoding: "utf8", signal }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const merged = [
        SELF_HOSTED_MERGED_GLOBAL_OPTIONS.trimEnd(),
        stripLeadingGlobalOptions(gatewaySource).trimEnd(),
        stripLeadingGlobalOptions(proxySource).trimEnd(),
        "",
      ].join("\n\n");
      yield* io(() => writeFile(mergedCaddyfile, merged, { mode: 0o600 }));
    });
}

const LOCAL_WORKERS_ACCESS_LOG_TAG_DIRECTIVES = [
  "\t@workers_key {",
  "\t\theader X-Memex-Key {$MEMEX_WORKERS_KEY}",
  "\t}",
  "\tlog_append @workers_key memex_internal_caller workers",
].join("\n");

export function injectLocalWorkersAccessLogTag(source) {
  if (source.includes("memex_internal_caller")) {
    return source;
  }
  const afterGlobal = stripLeadingGlobalOptions(source);
  const globalEndOffset = source.length - afterGlobal.length;
  const anchor = "\tlog {\n";
  const index = source.indexOf(anchor, globalEndOffset);
  if (index === -1) {
    return source;
  }
  return `${source.slice(0, index)}${LOCAL_WORKERS_ACCESS_LOG_TAG_DIRECTIVES}\n\n${source.slice(index)}`;
}

export function applyLocalGatewayIdleTagging(gateway, config) {
  const baseGatewayCaddyfile =
    gateway.env.MEMEX_GATEWAY_CADDYFILE ||
    path.join(
      config.repoRoot,
      "server/services/railway/rest-gateway/Caddyfile",
    );
  const localCaddyfile = path.join(config.stateDir, "caddy", "local.Caddyfile");

  gateway.env = {
    ...gateway.env,
    MEMEX_GATEWAY_CADDYFILE: localCaddyfile,
  };

  const originalBeforeStart = gateway.beforeStart;
  gateway.beforeStart = () =>
    Effect.gen(function* () {
      if (originalBeforeStart) {
        yield* originalBeforeStart();
      }
      yield* io(() =>
        mkdir(path.dirname(localCaddyfile), { recursive: true, mode: 0o700 }),
      );
      const source = yield* io((signal) =>
        readFile(baseGatewayCaddyfile, { encoding: "utf8", signal }),
      );
      const tagged = injectLocalWorkersAccessLogTag(source);
      yield* io(() => writeFile(localCaddyfile, tagged, { mode: 0o600 }));
    });
}
