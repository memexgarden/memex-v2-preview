export function TimedActionLabel({
    label,
    timestamp,
}: {
    label: string
    timestamp: string
}) {
    return (
        <span className="inline-flex min-w-0 items-center">
            <span className="truncate">{label}</span>
            <span
                aria-hidden="true"
                className="inline-flex max-w-0 shrink-0 overflow-hidden whitespace-nowrap opacity-0 tabular-nums group-hover/timed-action:max-w-20 group-hover/timed-action:opacity-100 group-focus-visible/timed-action:max-w-20 group-focus-visible/timed-action:opacity-100 motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-out"
            >
                <span className="ms-2 text-muted-foreground">{timestamp}</span>
            </span>
        </span>
    )
}
