import { createHash } from 'node:crypto'
import { lstat, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export function stateDirs(stateDir) {
    const key = createHash('sha256').update(stateDir).digest('hex').slice(0, 12)
    return {
        logsDir: path.join(stateDir, 'logs'),
        pidsDir: path.join(stateDir, 'pids'),
        // macOS allows 103 bytes for a socket path, which a state directory in
        // a deep checkout exceeds, so the length must not depend on it.
        pgSocketDir: path.join(os.tmpdir(), `memex-pg-${key}`),
    }
}

// The socket directory sits under the system temp folder, which other users can
// write to on Linux. Postgres trusts local connections through the socket, so
// a directory that another user made first would give them the database.
// A Promise, not Effect: "Effect for async work" in code-architecture.md
// covers Logic, plugins, Services, Storage, handlers and background work, not
// the launcher, and the self-hosting bundle ships the launcher without
// node_modules (build-self-hosting-bundle.mjs), so it imports only Node.
// Follow-up: memex-16w.68.
export async function makeSocketDir(dir) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const info = await lstat(dir)
    const owner = process.getuid?.() ?? info.uid
    if (!info.isDirectory() || info.uid !== owner || info.mode & 0o077) {
        throw new Error(
            `${dir} must be a directory that only this user owns and can open. Remove it and start again.`,
        )
    }
}
