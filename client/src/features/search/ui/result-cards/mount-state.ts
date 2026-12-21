import { resultCardShrinkMeasurementCache } from './card-measurement'
import type { ShrinkMeasurementResult } from './card-measurement'
import { getKnownChatGptAvailability } from './chatgpt-availability'
import {
    createResultCardInitialState,
    getQuotedTweetExpansionState,
    type ResultCardLogicDependencies,
    type ResultCardLogicState,
} from './logic-state'

/**
 * The shrink measurement a card can know before its first render: the one
 * that the data and the card width decide, the measurement of the same
 * content from an earlier mount, or the shrinkable state of a card with a
 * quoted post. Other fixed-height and annotation preview cards measure their
 * DOM.
 */
const getMountShrinkMeasurement = (
    inputs: ResultCardLogicDependencies,
): ShrinkMeasurementResult | null => {
    if (inputs.precalculatedShrinkable != null) {
        return {
            isShrinkable: inputs.precalculatedShrinkable,
            shrunkTextHeight: null,
        }
    }
    const input = inputs.initialShrinkMeasurement
    if (
        input == null ||
        input.shrinkMode === 'fixed-card' ||
        input.shrinkMode === 'annotation-preview'
    ) {
        return null
    }
    const cachedMeasurement = resultCardShrinkMeasurementCache.get(
        input.measurementKey,
    )
    if (cachedMeasurement != null) {
        return cachedMeasurement
    }
    if (input.shrinkMode === 'text-body' && input.hasNestedMediaExpansion) {
        return { isShrinkable: true, shrunkTextHeight: null }
    }
    return null
}

export const createResultCardMountState = (
    inputs: ResultCardLogicDependencies,
): ResultCardLogicState => {
    const initialState = createResultCardInitialState()
    Object.assign(
        initialState,
        getQuotedTweetExpansionState({
            gateQuotedTweetExpansion: inputs.gateQuotedTweetExpansion,
            forceExpanded: inputs.forceExpanded,
            isCardExpanded: initialState.isCardExpanded,
        }),
    )
    initialState.canAddToChatGpt =
        getKnownChatGptAvailability(inputs.chatgptComposer) ?? false
    const measurement = getMountShrinkMeasurement(inputs)
    if (measurement == null) {
        return initialState
    }
    return {
        ...initialState,
        isShrinkMeasurementPending: false,
        isShrinkable: measurement.isShrinkable,
        shrunkTextHeight: measurement.shrunkTextHeight,
        naturalCardHeight: measurement.naturalCardHeight ?? null,
    }
}
