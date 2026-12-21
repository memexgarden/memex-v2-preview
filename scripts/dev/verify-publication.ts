/* oxlint-disable no-console -- This command reports local publication checks. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelResult } from '../agent-review-findings.ts'
import { judgeReview } from '../agent-review-judge.ts'
import type { ReviewEvent } from '../agent-review-types.ts'
import { localCiCommands } from '../pr-ready-checks.ts'

const git = (...args: string[]) =>
    execFileSync('git', args, {
        encoding: 'utf8',
        maxBuffer: 64 << 20,
    }).trimEnd()

function review(base: string, head: string) {
    // The local model runners use the same event format as hosted reviews.
    const event: ReviewEvent = {
        repository: { full_name: 'local/memex' },
        pull_request: {
            number: 0,
            title: git('log', '-1', '--format=%s'),
            body: git('log', '--format=%B', `${base}..${head}`),
            user: { login: '' },
            labels: [],
            base: { sha: base },
            head: { sha: head },
        },
    }
    const directory = mkdtempSync(join(tmpdir(), 'memex-review-'))
    try {
        const input = join(directory, 'event.json')
        writeFileSync(input, JSON.stringify(event))
        const models = (['claude', 'codex'] as const).map((name) => {
            const output = join(directory, name)
            const env = {
                CLAUDE_MODEL: 'opus',
                CLAUDE_EFFORT: 'high',
                CODEX_MODEL: 'gpt-6.1-sol',
                CODEX_EFFORT: 'high',
                ...process.env,
                AGENT_REVIEW_LOCAL: '1',
                EARLIER_REVIEW: '',
                GITHUB_EVENT_PATH: input,
                GITHUB_OUTPUT: output,
            }
            execFileSync(process.execPath, ['scripts/agent-review.ts', name], {
                env,
                stdio: 'inherit',
            })
            const outputs = Object.fromEntries(
                readFileSync(output, 'utf8')
                    .trim()
                    .split('\n')
                    .map((line) => {
                        const at = line.indexOf('=')
                        return [line.slice(0, at), line.slice(at + 1)]
                    }),
            )
            const result = modelResult({
                name: name === 'claude' ? 'Claude' : 'Codex',
                model: name === 'claude' ? env.CLAUDE_MODEL : env.CODEX_MODEL,
                job: JSON.stringify({ result: 'success', outputs }),
            })
            if (result.state !== 'ok')
                throw new Error(`${name} review incomplete`)
            return result
        })
        const { issues, blockers } = judgeReview({
            models,
            range: { base, head },
            earlier: undefined,
            state: { issues: [], reviews: [] },
            accepted: new Map(),
            review: 1,
            head,
            event,
            local: true,
        })
        for (const issue of issues) console.log(JSON.stringify(issue))
        if (blockers) throw new Error('Resolve the local review findings.')
        return models.map(({ name, model, state }) => ({ name, model, state }))
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
}

function verify() {
    const [ref, ...extra] = process.argv.slice(2)
    if (!ref || extra.length)
        throw new Error('Usage: pnpm run publish:verify <base-ref>')
    const resolveBase = () =>
        git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
    const base = resolveBase()
    const head = git('rev-parse', 'HEAD')
    if (head === base || git('merge-base', base, head) !== base) {
        throw new Error(
            'Integrate the destination base and commit the change first.',
        )
    }
    const assertCurrent = () => {
        if (
            git('status', '--porcelain') ||
            git('rev-parse', 'HEAD') !== head ||
            resolveBase() !== base
        ) {
            throw new Error(
                'Verification needs a clean worktree and unchanged base and head.',
            )
        }
    }
    assertCurrent()
    const evidence = git(
        'rev-parse',
        '--git-path',
        `publish-${base}-${head}.json`,
    )
    rmSync(evidence, { force: true })
    const changedFiles = git(
        'diff',
        '--name-only',
        '--no-renames',
        '-z',
        base,
        head,
    )
        .split('\0')
        .filter(Boolean)
    if (!changedFiles.length) throw new Error('No changes to publish.')
    const commands = localCiCommands({ root: process.cwd(), changedFiles })
    commands.unshift(['run', 'check:ui'])
    for (const args of commands) {
        console.log('pnpm', ...args)
        execFileSync('pnpm', args, {
            stdio: 'inherit',
            env: { ...process.env, MEMEX_PUBLISH_BASE: base },
        })
    }
    assertCurrent()
    const models = review(base, head)
    assertCurrent()
    writeFileSync(
        evidence,
        JSON.stringify(
            {
                base,
                head,
                tree: git('rev-parse', 'HEAD^{tree}'),
                commands,
                models,
            },
            null,
            2,
        ) + '\n',
    )
    console.log(`Local verification passed. Evidence: ${evidence}`)
}

try {
    verify()
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
}
