declare namespace chrome.runtime {
    export interface LastError {
        message?: string
    }
    export var lastError: LastError | undefined
}
