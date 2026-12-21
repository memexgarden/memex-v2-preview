import { existsSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export class CodexSessionStateStorage {
    rebaseRolloutPaths(nativeHome: string): void {
        // This is the state database used by the pinned Codex runtime. Older
        // checkpoints without a database are resolved by Codex from their logs.
        const databasePath = join(nativeHome, 'state_5.sqlite')
        if (!existsSync(databasePath)) return

        const database = new DatabaseSync(databasePath)
        try {
            database.exec('BEGIN')
            const threads = database
                .prepare('SELECT id, rollout_path FROM threads')
                .all()
            const update = database.prepare(
                'UPDATE threads SET rollout_path = ? WHERE id = ?',
            )
            for (const thread of threads) {
                if (
                    typeof thread.id !== 'string' ||
                    typeof thread.rollout_path !== 'string'
                ) {
                    throw new Error('Invalid Codex thread path metadata')
                }

                const suffix = thread.rollout_path.match(
                    /(?:^|\/)((?:sessions|archived_sessions)\/.+)$/,
                )?.[1]
                if (!suffix) continue
                const relativePath = posix.normalize(suffix)
                if (
                    !relativePath.startsWith('sessions/') &&
                    !relativePath.startsWith('archived_sessions/')
                ) {
                    continue
                }
                const rolloutPath = resolve(nativeHome, relativePath)
                if (rolloutPath === thread.rollout_path) continue
                if (
                    !existsSync(rolloutPath) &&
                    !existsSync(`${rolloutPath}.zst`)
                ) {
                    continue
                }

                // Paginated histories trust this absolute path. Preserve the
                // selected rollout (including reverted histories) in the new
                // home instead of searching for a log by thread ID.
                update.run(rolloutPath, thread.id)
            }
            database.exec('COMMIT')
        } finally {
            database.close()
        }
    }
}
