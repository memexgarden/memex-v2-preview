// The hosted edge router and self-hosted deployments serve their runtime
// configuration at this path. The client prefers the runtime public origin
// and publishable key to the bundled values when available.
globalThis.__MEMEX_RUNTIME_CONFIG__ ??= undefined;
