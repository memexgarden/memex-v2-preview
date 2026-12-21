// Updates a changed copy of Memex (an instance) with the later commits of
// Memex. The sync-memex skill runs these commands in order:
//
//   plan → apply (stops, weaves, halts) → verify install → verify check →
//   verify black-box → finish
//
// `decide` and `skip` are the owner's answers, and only a person at a
// terminal can run them.
import { USAGE, fail } from './common.ts'
import { apply } from './apply.ts'
import { decide, halt, skip } from './decisions.ts'
import {
    align,
    checkChange,
    checkLog,
    checkPublication,
    finish,
    init,
    verify,
} from './finish.ts'
import { showPlan } from './plan.ts'

/** The values of a repeatable `--name value` option. */
const optionValues = (args: string[], name: string): string[] =>
    args.flatMap((arg, index) =>
        arg === name && args[index + 1] !== undefined
            ? [args[index + 1] ?? '']
            : [],
    )
const option = (args: string[], name: string): string | undefined =>
    optionValues(args, name)[0]
/** The words after `--`, as one text. */
const afterSeparator = (args: string[]): string =>
    args.includes('--')
        ? args
              .slice(args.indexOf('--') + 1)
              .join(' ')
              .trim()
        : ''

const [command, ...rest] = process.argv.slice(2)
if (command === 'init') {
    await init({
        upstream: option(rest, '--upstream'),
        commit: option(rest, '--commit'),
        branch: option(rest, '--branch') ?? 'main',
    })
} else if (command === 'check-change') {
    checkChange(rest)
} else if (command === 'check-publish') {
    checkPublication()
} else if (command === 'check-log') {
    checkLog()
} else if (command === 'plan') {
    showPlan(option(rest, '--target'))
} else if (command === 'apply') {
    const note = option(rest, '--woven')
    await apply(
        note === undefined
            ? undefined
            : { note, customizations: optionValues(rest, '--customization') },
    )
} else if (command === 'halt') {
    await halt({
        customizations: optionValues(rest, '--customization'),
        question: option(rest, '--question') ?? '',
    })
} else if (command === 'decide') {
    await decide({ choice: rest[0], note: afterSeparator(rest) })
} else if (command === 'skip') {
    await skip({ commitArgument: rest[0], reason: afterSeparator(rest) })
} else if (command === 'verify') {
    verify(rest[0])
} else if (command === 'align') {
    align(rest)
} else if (command === 'finish') {
    await finish()
} else {
    fail(USAGE)
}
