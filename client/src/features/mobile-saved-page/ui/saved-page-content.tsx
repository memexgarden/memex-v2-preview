import { useEffect, useRef } from 'react'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Empty, EmptyHeader, EmptyTitle } from '@/features/core/ui/coss/empty'
import { Textarea } from '@/features/core/ui/coss/textarea'
import { Input } from '@/features/core/ui/coss/input'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import { MobileSheetButton } from '@/features/mobile-bottom-sheet/ui/sheet-button'
import type { MobileSavedPageNativeState } from '../bridge-protocol'
import type { MobileSavedPageNativeBridgeServiceInterface } from '../services/native-bridge'
import { SavedPageLogic } from './logic'
import {
    CheckIcon,
    ChevronLeftIcon,
    CircleAlertIcon,
    ExternalLinkIcon,
    HashIcon,
} from '@/features/icons'

export function SavedPageContent({
    native,
    bridge,
}: {
    native: MobileSavedPageNativeState
    bridge: MobileSavedPageNativeBridgeServiceInterface
}) {
    const { logic, state } = useLogic({
        LogicClass: SavedPageLogic,
        deps: { bridge },
        inputs: { processingRequestId: native.processingRequestId },
    })
    const searchRef = useRef<HTMLInputElement>(null)
    const isTags = state.view === 'tags'
    // Effect: DOM focus of the tag search input, retried on a timer while the WebView settles.
    useEffect(() => {
        if (!isTags) return
        const timer: { id?: ReturnType<typeof setTimeout> } = {}
        const focus = (attempt: number) => {
            const input = searchRef.current
            input?.focus()
            if (input && input.ownerDocument.activeElement === input) return
            if (attempt < 2)
                timer.id = setTimeout(() => focus(attempt + 1), 200)
        }
        focus(0)
        return () => clearTimeout(timer.id)
    }, [isTags])
    const isFailed = state.view === 'failed'
    const failedItems = native.saveQueue.items.filter(
        (item) => item.error != null,
    )
    const hasFailures = failedItems.length > 0 || !!native.saveQueue.error
    const busy =
        state.saveNoteState === 'running' || state.saveTagsState === 'running'
    const confirmDisabled =
        busy || !state.contentId || (!isTags && !logic.hasNoteChanges(state))
    const annotateDisabled =
        !native.readerReady ||
        !native.processingRequestId ||
        !native.canAnnotate ||
        busy ||
        !!native.saveError
    const readerLoading =
        (!native.readerReady ||
            !native.processingRequestId ||
            state.loadPageState === 'running') &&
        native.canAnnotate &&
        !native.readerError &&
        !native.saveError &&
        !state.loadPageError
    const status = native.saveError ? 'Saving failed' : 'Saved!'

    return (
        <main className="flex h-full min-h-0 w-full flex-col">
            <header className="flex min-h-18 flex-none items-center justify-between gap-1 border-b bg-background px-3 py-2">
                <div
                    className={cn(
                        'flex shrink-0 justify-start',
                        !isTags && !isFailed && hasFailures ? 'w-26' : 'w-16',
                    )}
                >
                    <Button
                        size="lg"
                        variant="ghost"
                        aria-label={
                            isTags || isFailed
                                ? 'Back to saved page'
                                : 'Back to dashboard'
                        }
                        disabled={busy}
                        onClick={() => void logic.back()}
                    >
                        <ChevronLeftIcon className="shrink-0" />
                    </Button>
                </div>
                <h1
                    className="m-0 min-w-0 flex-1 text-center font-semibold text-lg wrap-anywhere"
                    aria-live="polite"
                >
                    {isFailed ? 'Failed saves' : isTags ? 'Add tags' : status}
                </h1>
                <div
                    className={cn(
                        'flex shrink-0 items-center justify-end gap-1',
                        !isTags && !isFailed && hasFailures ? 'w-26' : 'w-16',
                    )}
                >
                    {!isTags && !isFailed && hasFailures ? (
                        <Button
                            size="lg"
                            variant="ghost"
                            aria-label={`Failed saves${failedItems.length ? `: ${failedItems.length}` : ''}`}
                            onClick={logic.openFailedSaves}
                        >
                            <CircleAlertIcon className="shrink-0" />
                        </Button>
                    ) : null}
                    {!isFailed ? (
                        <Button
                            aria-label={isTags ? 'Save tags' : 'Save note'}
                            size="lg"
                            variant={confirmDisabled ? 'ghost' : 'default'}
                            disabled={confirmDisabled}
                            loading={busy}
                            onClick={() => void logic.saveCurrentView()}
                        >
                            {!isTags ? (
                                <CheckIcon className="shrink-0" />
                            ) : null}
                            {isTags ? 'Save' : undefined}
                        </Button>
                    ) : null}
                </div>
            </header>
            <div className="mx-auto min-h-0 w-full max-w-160 flex-1 overflow-auto overscroll-contain px-4 py-6">
                {isFailed ? (
                    <section className="flex flex-col gap-4">
                        <p className="m-0 text-muted-foreground text-sm">
                            These links are saved on this device but could not
                            be sent. Retry to send them to your library.
                        </p>
                        {native.saveQueue.error || state.retryError ? (
                            <Alert variant="error" className="mt-4">
                                <AlertDescription className="wrap-anywhere">
                                    {native.saveQueue.error || state.retryError}
                                </AlertDescription>
                                <AlertAction>
                                    <Button
                                        variant="outline"
                                        size="lg"
                                        onClick={() => void logic.resumeQueue()}
                                    >
                                        {'Try again'}
                                    </Button>
                                </AlertAction>
                            </Alert>
                        ) : null}
                        {!failedItems.length && !native.saveQueue.error ? (
                            <Empty>
                                <EmptyHeader>
                                    <EmptyTitle>No failed saves</EmptyTitle>
                                </EmptyHeader>
                            </Empty>
                        ) : null}
                        <div className="flex flex-col">
                            {failedItems.map((item) => (
                                <article
                                    className="flex flex-col items-start gap-3 border-b py-4"
                                    key={item.id}
                                >
                                    <p className="m-0 font-medium wrap-anywhere">
                                        {item.url}
                                    </p>
                                    <p className="m-0 text-destructive-foreground text-sm wrap-anywhere">
                                        {item.error}
                                    </p>
                                    <Button
                                        aria-label={`Retry saving ${item.url}`}
                                        variant="outline"
                                        size="lg"
                                        disabled={item.status !== 'failed'}
                                        loading={item.status !== 'failed'}
                                        onClick={() =>
                                            void logic.retryQueuedSave(item.id)
                                        }
                                    >
                                        {item.status === 'failed'
                                            ? 'Retry'
                                            : 'Retrying…'}
                                    </Button>
                                </article>
                            ))}
                        </div>
                    </section>
                ) : isTags ? (
                    <section className="flex flex-col gap-4">
                        <Input
                            ref={searchRef}
                            type="search"
                            aria-label="Search"
                            value={state.search}
                            onChange={(event) =>
                                logic.setSearch(event.currentTarget.value)
                            }
                            onKeyDown={(event) => {
                                event.stopPropagation()
                                event.nativeEvent.stopImmediatePropagation()
                            }}
                            onKeyUp={(event) => {
                                event.stopPropagation()
                                event.nativeEvent.stopImmediatePropagation()
                            }}
                            onKeyPress={(event) => {
                                event.stopPropagation()
                                event.nativeEvent.stopImmediatePropagation()
                            }}
                            placeholder="Search tags"
                        />
                        {state.tagsError ? (
                            <Alert variant="error" className="mt-4">
                                <AlertDescription className="wrap-anywhere">
                                    {state.tagsError}
                                </AlertDescription>
                                <AlertAction>
                                    <Button
                                        variant="outline"
                                        size="lg"
                                        onClick={() => void logic.loadTags()}
                                    >
                                        {'Try again'}
                                    </Button>
                                </AlertAction>
                            </Alert>
                        ) : null}
                        {state.loadTagsState === 'running' ? (
                            <div
                                className="flex w-full flex-col items-center justify-center gap-3 py-8 text-center text-muted-foreground"
                                role="status"
                            >
                                <Spinner className="size-7" />
                                Loading tags…
                            </div>
                        ) : (
                            <>
                                <div
                                    className="flex flex-col"
                                    aria-label="Tags"
                                >
                                    {logic.filteredTags(state).map((tag) => (
                                        <MobileSheetButton
                                            key={tag.id}
                                            aria-label={`${tag.name}, ${state.selectedTagIds.includes(tag.id) ? 'selected' : 'not selected'}`}
                                            aria-pressed={state.selectedTagIds.includes(
                                                tag.id,
                                            )}
                                            disabled={!state.contentId || busy}
                                            onClick={() =>
                                                logic.toggleTag(tag.id)
                                            }
                                        >
                                            {tag.name}
                                            {state.selectedTagIds.includes(
                                                tag.id,
                                            ) ? (
                                                <CheckIcon
                                                    size={20}
                                                    className="shrink-0 ml-auto"
                                                />
                                            ) : null}
                                        </MobileSheetButton>
                                    ))}
                                </div>
                                {!logic.filteredTags(state).length &&
                                !state.tagsError ? (
                                    <Empty>
                                        <EmptyHeader>
                                            <EmptyTitle>
                                                {state.search
                                                    ? 'No matching tags'
                                                    : 'No tags yet'}
                                            </EmptyTitle>
                                        </EmptyHeader>
                                    </Empty>
                                ) : null}
                            </>
                        )}
                    </section>
                ) : (
                    <section className="flex flex-col gap-4">
                        <Textarea
                            aria-label="Add note"
                            placeholder="Add note"
                            value={state.note}
                            onChange={(event) =>
                                logic.setNote(event.currentTarget.value)
                            }
                            disabled={state.saveNoteState === 'running'}
                            rows={5}
                            size="lg"
                            className="**:resize-none"
                            aria-invalid={!!state.saveNoteError}
                        />
                        {state.saveNoteError ? (
                            <p
                                className="m-0 text-destructive-foreground text-sm wrap-anywhere"
                                role="alert"
                            >
                                {state.saveNoteError}
                            </p>
                        ) : null}
                        <div className="flex flex-col">
                            <MobileSheetButton
                                aria-label="Add tags"
                                disabled={busy}
                                onClick={logic.openTags}
                            >
                                <HashIcon size={20} className="shrink-0" />
                                {state.savedTagIds.length
                                    ? `Add tags (${state.savedTagIds.length})`
                                    : 'Add tags'}
                            </MobileSheetButton>
                            {state.savedTagIds.length ? (
                                <TagPickerPillList
                                    tags={state.tags.filter((tag) =>
                                        state.savedTagIds.includes(tag.id),
                                    )}
                                    showTrigger={false}
                                    isDisabled
                                />
                            ) : null}
                            <MobileSheetButton
                                disabled={annotateDisabled}
                                loading={readerLoading}
                                onClick={() => void logic.annotate()}
                            >
                                <ExternalLinkIcon
                                    size={20}
                                    className="shrink-0"
                                />
                                {readerLoading
                                    ? 'Loading annotator'
                                    : 'Annotate page'}
                            </MobileSheetButton>
                            {native.readerError ? (
                                <p
                                    className="m-0 text-destructive-foreground text-sm wrap-anywhere"
                                    role="alert"
                                >
                                    {native.readerError}
                                </p>
                            ) : !native.canAnnotate ? (
                                <p className="m-0 text-muted-foreground text-sm">
                                    Annotations are not available for this link.
                                </p>
                            ) : null}
                        </div>
                    </section>
                )}
                {!isFailed && native.saveError ? (
                    <Alert variant="error" className="mt-4">
                        <AlertDescription className="wrap-anywhere">
                            {state.retrySaveError ?? native.saveError}
                        </AlertDescription>
                        <AlertAction>
                            <Button
                                variant="outline"
                                size="lg"
                                onClick={() => void logic.retrySave()}
                            >
                                {'Retry save'}
                            </Button>
                        </AlertAction>
                    </Alert>
                ) : null}
                {!isFailed && state.loadPageError ? (
                    <Alert variant="error" className="mt-4">
                        <AlertDescription className="wrap-anywhere">
                            {state.loadPageError}
                        </AlertDescription>
                        <AlertAction>
                            <Button
                                variant="outline"
                                size="lg"
                                onClick={logic.retryPage}
                            >
                                {'Try again'}
                            </Button>
                        </AlertAction>
                    </Alert>
                ) : null}
            </div>
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </main>
    )
}
