import {
    clearImmediate,
    clearTimeout,
    setImmediate,
    setTimeout,
} from 'node:timers'
import ts from 'typescript'

// Type information for the lint rules that need it. oxlint gives a JS plugin
// its syntax tree without types, so this opens the file in TypeScript's own
// project service, which keeps one program for each tsconfig, and finds the
// TypeScript node of an oxlint node by its range. It runs only for a file where
// a rule asks for types.
const typescriptFile = /\.[cm]?tsx?$/
const doNothing = () => {}
const watcher = () => ({ close: doNothing })
let service
let latest

function projectService() {
    if (service) return service
    service = new ts.server.ProjectService({
        host: {
            ...ts.sys,
            clearImmediate,
            clearTimeout,
            setImmediate,
            setTimeout,
            // Lint is one short run, so it watches no file.
            watchDirectory: watcher,
            watchFile: watcher,
            // An editor plugin of a tsconfig has no use in lint.
            require: () => ({
                module: undefined,
                error: { message: 'Lint loads no TypeScript plugins.' },
            }),
        },
        logger: {
            close: doNothing,
            endGroup: doNothing,
            getLogFileName: () => undefined,
            hasLevel: () => false,
            info: doNothing,
            loggingEnabled: () => false,
            msg: doNothing,
            perftrc: doNothing,
            startGroup: doNothing,
        },
        cancellationToken: ts.server.nullCancellationToken,
        session: undefined,
        useInferredProjectPerProjectRoot: false,
        useSingleInferredProject: false,
    })
    // A JavaScript file is in no tsconfig.
    service.setCompilerOptionsForInferredProjects({
        allowJs: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
    })
    return service
}

function openProgram(filename, text) {
    const projects = projectService()
    const { configFileName } = projects.openClientFile(filename, text)
    if (!configFileName && typescriptFile.test(filename)) {
        throw new Error(
            `${filename} is in no tsconfig.json, so lint has no types for it. Add it to one.`,
        )
    }
    return projects
        .getDefaultProjectForFile(ts.server.toNormalizedPath(filename), true)
        .getLanguageService(true)
        .getProgram()
}

export const isTypescript = ({ filename }) => typescriptFile.test(filename)

/** The type checker, and the TypeScript node of an oxlint node. */
export function typeServices({ filename, sourceCode }) {
    const { text } = sourceCode
    if (latest?.filename === filename && latest.text === text) {
        return latest.services
    }
    const program = openProgram(filename, text)
    const sourceFile = program.getSourceFile(filename)
    const nodes = new Map()
    // A deeper node replaces its parent with the same range: the expression
    // of a statement without a semicolon, or the name in `{ name }`.
    const collect = (node) => {
        nodes.set(`${node.getStart(sourceFile)}:${node.end}`, node)
        ts.forEachChild(node, collect)
    }
    collect(sourceFile)
    latest = {
        filename,
        text,
        services: {
            checker: program.getTypeChecker(),
            tsNode: (node) => nodes.get(`${node.range[0]}:${node.range[1]}`),
        },
    }
    return latest.services
}
