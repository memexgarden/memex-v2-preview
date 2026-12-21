export function isSameBuildRequest(left, right) {
    return (
        left?.id === right?.id &&
        left?.target === right?.target &&
        left?.reason === right?.reason
    )
}

export function getLatestRequestForTarget(state, requestTarget) {
    if (
        state.latestRequestsByTarget &&
        typeof state.latestRequestsByTarget === 'object' &&
        state.latestRequestsByTarget[requestTarget]
    ) {
        return state.latestRequestsByTarget[requestTarget]
    }

    if (state.latestRequest?.target === requestTarget) {
        return state.latestRequest
    }

    return null
}

export function setLatestRequestForTarget(state, requestTarget, request) {
    const latestRequestsByTarget = {
        ...(state.latestRequestsByTarget ?? {}),
    }

    if (request == null) {
        delete latestRequestsByTarget[requestTarget]
    } else {
        latestRequestsByTarget[requestTarget] = request
    }

    return {
        ...state,
        latestRequest: null,
        latestRequestsByTarget,
    }
}
