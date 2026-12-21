// Backwards-compatible entrypoint. The canonical synchronizer now owns every
// Memex agent adapter, including Claude Code.
await import("./sync-memex-agent-plugin.mjs");
