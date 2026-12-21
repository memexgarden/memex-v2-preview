import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
    checkCoreInstructions,
    coreMessage,
    isCoreInstruction,
} from '../memex-sync/instructions.ts'

const scopes = ['development', 'testing', 'review', 'publishing', 'deployment']
const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).trimEnd()
const root = git('rev-parse', '--show-toplevel')
const marker = 'memex-version.json'

function fail(message) {
    process.stderr.write(`${message}\n`)
    process.exit(1)
}

function checkIndex(external, verify) {
    const paths = git(
        'ls-files',
        '--cached',
        '-z',
        '--',
        marker,
        ':(icase).agents/project',
        ':(icase).agents/personal',
    ).split('\0')
    const instance = paths.includes(marker)
    for (const file of paths) {
        if (
            file &&
            file !== marker &&
            (external || !instance || !file.startsWith('.agents/project/'))
        ) {
            fail(`Keep ${file} out of this repository. See EXTENDING.md.`)
        }
    }

    const changed = git(
        'diff',
        '--cached',
        '--name-only',
        '--no-renames',
        '-z',
    ).split('\0')
    if (!instance) {
        if (changed.includes(marker))
            fail('Keep the upstream record on this fork.')
        return
    }
    const target = git(
        'rev-parse',
        '--path-format=absolute',
        '--git-path',
        'memex-sync-target.json',
    )
    const sync = existsSync(target) && JSON.parse(readFileSync(target, 'utf8'))
    const core = changed.find(isCoreInstruction)
    if (!core && !verify) return
    const version = JSON.parse(git('show', ':' + marker))
    // A fork can restore an old local edit to the recorded upstream content.
    // Moving the pin in the same commit is reserved for sync.
    if (core && changed.includes(marker) && !sync?.before)
        fail(coreMessage(core))
    checkCoreInstructions(
        root,
        sync?.before ? sync.commit : version.commit,
        verify ? undefined : changed,
    )
}

function projectDirectory() {
    const setting = spawnSync(
        'git',
        [
            'config',
            '--local',
            '--null',
            '--get-all',
            'memex.projectInstructions',
        ],
        { encoding: 'utf8' },
    )
    if (setting.status !== 0 && setting.status !== 1)
        fail('Cannot read local Git configuration.')
    const configured = setting.stdout.split('\0').slice(0, -1)
    if (configured.length > 1)
        fail('Configure only one memex.projectInstructions directory.')
    return configured[0]
}

// Check existing parents too. A new guide must never be routed through a
// symlink into core or into another checkout.
function guide(directory, name, required = false) {
    const file = path.join(directory, name)
    let current = file
    let stat = lstatSync(current, { throwIfNoEntry: false })
    const present = Boolean(stat)
    while (!stat) {
        current = path.dirname(current)
        stat = lstatSync(current, { throwIfNoEntry: false })
    }
    if (
        realpathSync(current) !== current ||
        (present
            ? !stat.isFile() || stat.nlink !== 1
            : required || !stat.isDirectory())
    ) {
        fail(
            `Expected a regular instruction file at ${file}. Check the configured path.`,
        )
    }
    return { file, present }
}

function resolveGuides(directory, args) {
    const trees = git('worktree', 'list', '--porcelain', '-z')
        .split('\0')
        .filter((field) => field.startsWith('worktree '))
        .map((field) => field.slice('worktree '.length))
    const local = path.join(root, '.agents/project')
    const core = path.join(root, '.agents/core')
    const personal = path.join(trees[0], '.agents/personal')
    const external = directory !== undefined
    const project = external ? path.normalize(directory) : local
    if (external) {
        if (
            !path.isAbsolute(project) ||
            trees.some(
                (tree) =>
                    project === tree || project.startsWith(tree + path.sep),
            )
        )
            fail(
                'memex.projectInstructions must be an absolute directory outside all product worktrees.',
            )
        if (lstatSync(local, { throwIfNoEntry: false }))
            fail(
                'Choose either external or in-repository project instructions.',
            )
    }
    const entry = guide(project, 'AGENTS.md', external)
    const preferences = guide(personal, 'preferences.md')
    if (args[0] === '--target') {
        const area = args[1]
        if (
            args.length !== 2 ||
            ![...scopes, 'project', 'personal'].includes(area)
        )
            fail(
                'Choose a project area, project or personal. Core is never an extension target.',
            )
        if (area === 'personal') return [preferences.file]
        if (!external && !existsSync(path.join(root, marker)))
            fail(
                'Initialize the fork with the Memex change guide or connect a separate project repository first.',
            )
        return [
            area === 'project'
                ? entry.file
                : guide(project, area + '/AGENTS.md').file,
        ]
    }
    if (args.some((area) => !scopes.includes(area)))
        fail(`Unknown instruction area. Choose from ${scopes.join(', ')}.`)
    const selected = scopes.filter(
        (area) => !args.length || args.includes(area),
    )
    const matching = (layer) =>
        selected.map((area) => guide(layer, area + '/AGENTS.md'))
    return [
        guide(core, 'AGENTS.md', true),
        ...matching(core),
        entry,
        ...matching(project),
        preferences,
    ]
        .filter((item) => item.present)
        .map((item) => item.file)
}

const directory = projectDirectory()
const args = process.argv.slice(2)
if (args[0] === '--check-index' || args[0] === '--verify') {
    checkIndex(directory !== undefined, args[0] === '--verify')
} else {
    for (const file of resolveGuides(directory, args))
        process.stdout.write(file + '\n')
}
