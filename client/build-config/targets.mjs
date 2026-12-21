// Which touchpoint builds each BUILD_TARGET. Node scripts (run-*.mjs, the
// throttled watcher) and the Vite configs read this one list, so a target has
// one config file everywhere.
export const TOUCHPOINT_TARGETS = {
    extension: [
        'content-script',
        'content-script-ui',
        'pdf-probe',
        'content-script-dev-shell',
        'content-script-ui-dev',
        'twitter-main-world',
        'background',
        'options',
        'offscreen-latex',
    ],
    web: [
        'web',
        'marketing',
        'comparison',
        'web-app',
        'mobile-saved-page',
        'mobile-sidebar',
        'landingpage',
        'website',
        'auth',
    ],
    'in-page-runtimes': [
        'sidebar-runtime',
        'viewer-content-runtime',
        'save-url-runtime',
    ],
    obsidian: ['obsidian'],
}

// An unset BUILD_TARGET selects the extension config. Extension builds still
// need a specific target.
export function getTouchpointForTarget(target) {
    if (!target) {
        return 'extension'
    }

    const touchpoint = Object.keys(TOUCHPOINT_TARGETS).find((name) =>
        TOUCHPOINT_TARGETS[name].includes(target),
    )
    if (!touchpoint) {
        throw new Error(
            `Unknown BUILD_TARGET "${target}". Known targets: ${Object.values(
                TOUCHPOINT_TARGETS,
            )
                .flat()
                .join(', ')}.`,
        )
    }

    return touchpoint
}

// Relative to `client/`, where every Vite process runs.
export function getViteConfigPath(target) {
    return `touchpoints/${getTouchpointForTarget(target)}/vite.config.ts`
}

export function getViteConfigArgs(target) {
    return ['--config', getViteConfigPath(target)]
}
