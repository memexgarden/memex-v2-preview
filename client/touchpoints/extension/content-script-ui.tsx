import { mountBundledInPageUi } from './content-script-bundled-ui'
import { main } from './content-script-shared'

// Loaded by the content-script.js loader. An ES module runs once per world, so
// the loader calls this export on every injection instead of relying on
// module evaluation.
export function startContentScript(): Promise<void> {
    return main({
        mountUi: mountBundledInPageUi,
    })
}
