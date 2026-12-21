import { Badge } from '@/features/core/ui/coss/badge'
import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { DropZone } from '@/features/core/ui/project-registry/drop-zone/drop-zone'
import { FileTextIcon, SmartphoneIcon } from '@/features/icons'

export function DropZoneExamples() {
    return (
        <section aria-label="Drop zone">
            <Card>
                <CardHeader>
                    <CardTitle render={<h3 />}>Drop zone</CardTitle>
                    <CardDescription>
                        A real button surface for file pickers and drag-and-drop
                        targets. Supports default and square sizes, drag-active
                        highlighting, and a busy loading state that keeps its
                        content readable.
                    </CardDescription>
                </CardHeader>
                <CardPanel className="flex flex-col gap-6">
                    <div className="grid gap-4 md:grid-cols-3">
                        <DropZone onClick={() => undefined}>
                            <span className="font-semibold">
                                Drop files here
                            </span>
                            <span className="text-sm text-muted-foreground">
                                Click to browse or drag files into this area.
                            </span>
                        </DropZone>
                        <DropZone dragActive onClick={() => undefined}>
                            <span className="font-semibold">
                                Release to upload
                            </span>
                            <span className="text-sm text-muted-foreground">
                                Active state while dragging files over the zone.
                            </span>
                        </DropZone>
                        <DropZone loading onClick={() => undefined}>
                            <span className="font-semibold">
                                Opening PDF...
                            </span>
                            <span className="text-sm text-muted-foreground">
                                Busy state disables clicks and shows a spinner.
                            </span>
                        </DropZone>
                    </div>
                    <div className="w-full max-w-105">
                        <DropZone size="square" onClick={() => undefined}>
                            <span className="inline-flex size-19 items-center justify-center rounded-lg border bg-background">
                                <FileTextIcon
                                    size={44}
                                    aria-hidden="true"
                                    className="shrink-0"
                                />
                            </span>
                            <span className="font-heading text-2xl font-semibold">
                                Drop your PDF here
                            </span>
                            <span className="max-w-65 text-muted-foreground">
                                Click to upload, highlight, annotate, discuss,
                                and share.
                            </span>
                            <Badge variant="outline" size="lg">
                                <SmartphoneIcon
                                    size={16}
                                    aria-hidden="true"
                                    className="shrink-0"
                                />
                                Works on mobile
                            </Badge>
                        </DropZone>
                    </div>
                </CardPanel>
            </Card>
        </section>
    )
}
