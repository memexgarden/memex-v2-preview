import { onTestFinished } from 'vitest'
import type { OwnedLogic } from '../logic/use-logic.js'

export interface LogicTestParams {
    /** Leave the Logic uninitialized, for tests of initialization itself. */
    skipInitialization?: boolean
}

/**
 * Minimal UI Logic test harness for template-owned Logic unit tests that do not
 * boot the boilerplate Hono/PGlite application. Registers cleanup with Vitest
 * and initializes the Logic unless `skipInitialization` is set.
 */
export async function setupLogicTest<Instance extends OwnedLogic<object>>(
    { skipInitialization = false }: LogicTestParams,
    createLogic: () => Instance | Promise<Instance>,
) {
    const logic = await createLogic()
    onTestFinished(() => logic.cleanup())
    if (!skipInitialization) {
        await logic.initialize()
    }
    return { logic }
}
