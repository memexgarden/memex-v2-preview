import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

export function oldestFileMtimeMs(paths) {
    let oldest = Infinity
    for (const filePath of paths) {
        if (!existsSync(filePath)) return null
        const mtime = statSync(filePath).mtimeMs
        if (mtime < oldest) oldest = mtime
    }
    return oldest
}

export function newestMtimeMs(roots) {
    let newest = 0
    const stack = [...roots]
    while (stack.length > 0) {
        const current = stack.pop()
        if (!current || !existsSync(current)) continue
        let stat
        try {
            stat = statSync(current)
        } catch {
            continue
        }
        if (stat.isDirectory()) {
            let entries
            try {
                entries = readdirSync(current, { withFileTypes: true })
            } catch {
                continue
            }
            for (const entry of entries) {
                if (
                    entry.name === 'node_modules' ||
                    entry.name === '.git' ||
                    entry.name === 'dist'
                ) {
                    continue
                }
                stack.push(path.join(current, entry.name))
            }
        } else if (stat.mtimeMs > newest) {
            newest = stat.mtimeMs
        }
    }
    return newest
}
