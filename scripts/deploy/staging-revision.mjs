import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

export async function stagingRevision() {
    const git = (...args) =>
        execFileSync('git', args, {
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        })
    const head = git('rev-parse', 'HEAD').trim()
    const hash = createHash('sha256')
    const files = git(
        'ls-files',
        '--modified',
        '--others',
        '--exclude-standard',
        '-z',
    )
        .split('\0')
        .filter(Boolean)
    const staged = git('diff', '--cached', '--name-only', '-z')
        .split('\0')
        .filter(Boolean)
    if (!files.length && !staged.length) return head
    for (const file of [...new Set([...files, ...staged])].sort()) {
        hash.update(file + '\0')
        const content = createHash('sha256')
        try {
            for await (const chunk of createReadStream(file))
                content.update(chunk)
            hash.update(content.digest())
        } catch (error) {
            if (error.code !== 'ENOENT') throw error
            hash.update('deleted')
        }
    }
    return head + '-' + hash.digest('hex')
}
