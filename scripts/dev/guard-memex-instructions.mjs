import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parsePatchFiles } from '../../.agents/hooks/format-edited-files.ts'
import { coreMessage, isCoreInstruction } from '../memex-sync/instructions.ts'

function protectedFile(file) {
    // A hook can receive absolute paths in a different linked worktree.
    let parent = file
    while (!existsSync(parent)) {
        if (parent === path.dirname(parent)) return
        parent = path.dirname(parent)
    }
    const real = path.join(realpathSync(parent), path.relative(parent, file))
    let directory = path.dirname(real)
    while (!existsSync(path.join(directory, '.git'))) {
        if (directory === path.dirname(directory)) return
        directory = path.dirname(directory)
    }
    const relative = path.relative(directory, real).split(path.sep).join('/')
    if (
        existsSync(path.join(directory, 'memex-version.json')) &&
        isCoreInstruction(relative)
    ) {
        return relative
    }
}

const event = JSON.parse(readFileSync(0, 'utf8'))
const input = event.tool_input
const files =
    event.tool_name === 'apply_patch'
        ? parsePatchFiles(input.command).flatMap(({ path, moveTo }) =>
              moveTo ? [path, moveTo] : [path],
          )
        : [input.file_path]

for (const name of files) {
    const file = protectedFile(path.resolve(event.cwd ?? process.cwd(), name))
    if (file) {
        process.stdout.write(
            JSON.stringify({
                hookSpecificOutput: {
                    hookEventName: 'PreToolUse',
                    permissionDecision: 'deny',
                    permissionDecisionReason: coreMessage(file),
                },
            }),
        )
        break
    }
}
