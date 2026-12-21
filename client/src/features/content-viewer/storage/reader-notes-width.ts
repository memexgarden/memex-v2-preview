const STORAGE_KEY = 'memex:reader-notes-width'

/**
 * The width of the reader's notes column, on the root element. The loading
 * skeleton and the reader page lay out the column with it before the sidebar
 * loads, so the column keeps one width for every document type.
 */
export const READER_NOTES_WIDTH_CSS_VAR = '--memex-reader-notes-width'
export const READER_NOTES_MIN_WIDTH = 410
export const READER_NOTES_DEFAULT_WIDTH = 410
export const READER_NOTES_MAX_WIDTH = 720

export function getReaderNotesMaxWidth(viewportWidth: number): number {
    return Math.max(
        READER_NOTES_MIN_WIDTH,
        Math.min(READER_NOTES_MAX_WIDTH, Math.round(viewportWidth * 0.7)),
    )
}

export function clampReaderNotesWidth(
    width: number,
    viewportWidth: number,
): number {
    if (!Number.isFinite(width)) {
        return READER_NOTES_DEFAULT_WIDTH
    }

    return Math.min(
        getReaderNotesMaxWidth(viewportWidth),
        Math.max(READER_NOTES_MIN_WIDTH, Math.round(width)),
    )
}

export class ReaderNotesWidthStorage {
    constructor(private readonly localStorage: Storage) {}

    read(): number | null {
        const width = Number.parseFloat(
            this.localStorage.getItem(STORAGE_KEY) ?? '',
        )
        return Number.isFinite(width) ? width : null
    }

    write(width: number): void {
        this.localStorage.setItem(STORAGE_KEY, `${Math.round(width)}`)
    }
}

/** The remembered width for this viewport; the default when none is stored. */
export function readReaderNotesWidth(windowObject: Window): number {
    let storedWidth: number | null = null
    try {
        storedWidth = new ReaderNotesWidthStorage(
            windowObject.localStorage,
        ).read()
    } catch {
        // Storage that cannot be read (blocked site data) has no width.
    }
    return clampReaderNotesWidth(
        storedWidth ?? READER_NOTES_DEFAULT_WIDTH,
        windowObject.innerWidth,
    )
}

function applyReaderNotesWidth(windowObject: Window, width: number): void {
    windowObject.document.documentElement.style.setProperty(
        READER_NOTES_WIDTH_CSS_VAR,
        `${width}px`,
    )
}

/** Sets the column width variable from storage, before the first render. */
export function applyStoredReaderNotesWidth(windowObject: Window): void {
    applyReaderNotesWidth(windowObject, readReaderNotesWidth(windowObject))
}

export function rememberReaderNotesWidth(
    windowObject: Window,
    width: number,
): number {
    const nextWidth = clampReaderNotesWidth(width, windowObject.innerWidth)
    applyReaderNotesWidth(windowObject, nextWidth)
    new ReaderNotesWidthStorage(windowObject.localStorage).write(nextWidth)
    return nextWidth
}
