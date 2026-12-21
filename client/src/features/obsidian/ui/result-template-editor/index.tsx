import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useSyncExternalStore } from 'react'
import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import { Radio, RadioGroup } from '@/features/core/ui/coss/radio-group'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Card } from '@/features/core/ui/coss/card'
import { Empty as EmptyState } from '@/features/core/ui/coss/empty'
import { Input as TextField } from '@/features/core/ui/coss/input'
import { Textarea as TextArea } from '@/features/core/ui/coss/textarea'

import { useLogic } from '@/features/core/logic/use-logic'

import {
    OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS,
    OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE,
    type ObsidianImportContentType,
} from '../../../../../touchpoints/obsidian/pull-import-definitions'
import type {
    ResultTemplateMetadata,
    ResultTemplateSettings,
} from '@app/common/features/result-templates'
import {
    getMetadataPlaceholderDefinitions,
    mergePlaceholderDefinitions,
} from './placeholder-definitions'
import { ResultTemplateEditorLogic } from './result-template-editor-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { InfoIcon } from '@/features/icons'

const RESULT_TEMPLATE_PLACEHOLDER_MIME_TYPE =
    'application/x-memex-result-template-placeholder'

export interface ResultTemplateEditorProps {
    initialContentType: ObsidianImportContentType
    currentContentTypeMetadata: ResultTemplateMetadata
    settings: ResultTemplateSettings
    showEmbedOption: boolean
    onSave: (settings: ResultTemplateSettings) => Promise<void>
    onClose: () => void
}

export const ResultTemplateEditor = ({
    initialContentType,
    currentContentTypeMetadata,
    settings,
    showEmbedOption,
    onSave,
    onClose,
}: ResultTemplateEditorProps) => {
    const { subscribe, getSnapshot, getServerSnapshot } =
        useUICapabilities().browserDeviceInfo
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribe,
        getSnapshot,
        getServerSnapshot,
    )

    const { logic, state } = useLogic({
        LogicClass: ResultTemplateEditorLogic,
        deps: { window },
        inputs: {
            initialContentType,
            settings,
            showEmbedOption,
            onSave,
            onClose,
        },
    })
    const selectedDefinition =
        OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE.get(
            state.selectedContentType,
        )
    const placeholders = mergePlaceholderDefinitions(
        selectedDefinition?.placeholders ?? [],
        state.selectedContentType === initialContentType
            ? getMetadataPlaceholderDefinitions(currentContentTypeMetadata)
            : [],
    )
    const normalizedPlaceholderQuery = state.placeholderQuery
        .trim()
        .toLowerCase()
    const filteredPlaceholders =
        normalizedPlaceholderQuery.length === 0
            ? placeholders
            : placeholders.filter(
                  (placeholder) =>
                      placeholder.path
                          .toLowerCase()
                          .includes(normalizedPlaceholderQuery) ||
                      placeholder.label
                          .toLowerCase()
                          .includes(normalizedPlaceholderQuery),
              )
    const isSaveDisabled =
        state.saveState === 'running' ||
        (state.mode === 'custom' && state.template.trim().length === 0)
    return (
        <div
            data-result-card-interactive="true"
            className={cn(
                'w-180 max-w-full h-170 max-h-screen flex flex-col overflow-hidden bg-background text-foreground',
                undefined,
            )}
        >
            <div
                className={cn(
                    'flex items-start justify-between gap-3 p-4 border-b',
                    undefined,
                )}
            >
                <div className={cn('min-w-0', undefined)}>
                    <h2>Result template</h2>
                    <span>
                        Choose how copied and dragged results are formatted.
                    </span>
                </div>
                <div
                    className={cn(
                        'flex flex-none items-center gap-2',
                        undefined,
                    )}
                >
                    <ButtonComponent
                        variant="outline"
                        size={'sm'}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </ButtonComponent>
                    <ButtonComponent
                        variant="default"
                        size={'sm'}
                        disabled={isSaveDisabled}
                        onClick={logic.save}
                    >
                        {'Save template'}
                    </ButtonComponent>
                </div>
            </div>
            <div
                className={cn(
                    'flex-1 min-h-0 flex max-sm:flex-col overflow-hidden max-sm:overflow-auto',
                    undefined,
                )}
            >
                <div
                    aria-label="Content types"
                    className={
                        'flex min-h-0 w-48 shrink-0 flex-col border-r max-sm:w-full max-sm:max-h-40 max-sm:border-r-0 max-sm:border-b'
                    }
                >
                    <ScrollArea className={'flex flex-col'}>
                        <div className={'p-2'}>
                            {OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITIONS.map(
                                (definition) => (
                                    <ButtonComponent
                                        key={definition.type}
                                        variant="secondary"
                                        size={'sm'}
                                        aria-pressed={
                                            definition.type ===
                                            state.selectedContentType
                                        }
                                        onClick={() =>
                                            logic.selectContentType(
                                                definition.type,
                                            )
                                        }
                                        className={cn(
                                            'w-full justify-start',
                                            undefined,
                                        )}
                                    >
                                        {<>{definition.label}</>}
                                    </ButtonComponent>
                                ),
                            )}
                        </div>
                    </ScrollArea>
                </div>
                <div className={'flex flex-1 min-w-0 min-h-0 flex-col'}>
                    <ScrollArea className={'flex flex-col'}>
                        <div className={'p-4'}>
                            <h2>
                                {selectedDefinition?.label ??
                                    state.selectedContentType}
                            </h2>
                            <RadioGroup
                                value={state.mode}
                                onValueChange={(value) =>
                                    logic.setMode(value as 'embed' | 'custom')
                                }
                                name="result-template-mode"
                                className={cn(
                                    'grid grid-cols-1 sm:grid-cols-2',
                                    undefined,
                                )}
                            >
                                {showEmbedOption && (
                                    <Card
                                        className={cn(
                                            'relative min-w-0',
                                            undefined,
                                        )}
                                    >
                                        <Radio
                                            value="embed"
                                            aria-label="Embed card"
                                        />
                                        <span>Embed card</span>
                                        <span>
                                            Insert the interactive Memex card.
                                            This is the default in Obsidian.
                                        </span>
                                    </Card>
                                )}
                                <Card
                                    className={cn(
                                        'relative min-w-0',
                                        undefined,
                                    )}
                                >
                                    <Radio
                                        value="custom"
                                        aria-label="Custom Markdown"
                                    />
                                    <span>Custom Markdown</span>
                                    <span>
                                        Render your own Markdown with result
                                        fields.
                                    </span>
                                </Card>
                            </RadioGroup>
                            {state.mode === 'custom' && (
                                <div className={cn('mt-4', undefined)}>
                                    <label htmlFor="result-template">
                                        Markdown template
                                    </label>
                                    <TextArea
                                        id="result-template"
                                        value={state.template}
                                        onChange={(event) =>
                                            logic.setTemplate(
                                                event.target.value,
                                            )
                                        }
                                        onDragOver={(event) =>
                                            logic.handlePlaceholderDragOver(
                                                event,
                                                RESULT_TEMPLATE_PLACEHOLDER_MIME_TYPE,
                                            )
                                        }
                                        onDrop={(event) =>
                                            logic.handlePlaceholderDrop(
                                                event,
                                                RESULT_TEMPLATE_PLACEHOLDER_MIME_TYPE,
                                            )
                                        }
                                        rows={9}
                                        spellCheck={false}
                                        aria-label={'Markdown result template'}
                                        className={'min-h-44'}
                                    />
                                    <div
                                        className={cn(
                                            'flex items-center justify-between gap-3 mt-4 max-sm:items-stretch max-sm:flex-col',
                                            undefined,
                                        )}
                                    >
                                        <div
                                            className={cn(
                                                'flex items-center gap-1 min-w-max',
                                                undefined,
                                            )}
                                        >
                                            <h2>Available placeholders</h2>
                                            <LazyTooltip
                                                delay={0}
                                                closeDelay={0}
                                                render={
                                                    <ButtonComponent
                                                        variant="ghost"
                                                        size={'xs'}
                                                        aria-label={
                                                            'About template placeholders'
                                                        }
                                                    >
                                                        {
                                                            <InfoIcon
                                                                size="16px"
                                                                className="shrink-0"
                                                            />
                                                        }
                                                    </ButtonComponent>
                                                }
                                                disabled={
                                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                                }
                                                disableHoverablePopup
                                                placement={'top'}
                                                offset={4}
                                                side={'top'}
                                                content={
                                                    'Click a placeholder to append it to the template, or drag it into the Markdown field.'
                                                }
                                            />
                                        </div>
                                        <TextField
                                            value={state.placeholderQuery}
                                            onChange={(event) =>
                                                logic.setPlaceholderQuery(
                                                    event.target.value,
                                                )
                                            }
                                            placeholder="Search placeholders"
                                            aria-label={
                                                'Search available placeholders'
                                            }
                                            size="sm"
                                            className={cn(
                                                'w-60 max-w-full max-sm:w-full',
                                                undefined,
                                            )}
                                        />
                                    </div>
                                    <div
                                        className={cn(
                                            'flex flex-col gap-1.5 mt-2',
                                            undefined,
                                        )}
                                    >
                                        {filteredPlaceholders.length > 0 ? (
                                            filteredPlaceholders.map(
                                                (placeholder) => (
                                                    <ButtonComponent
                                                        key={placeholder.path}
                                                        variant="outline"
                                                        size={'sm'}
                                                        title={
                                                            placeholder.label
                                                        }
                                                        draggable
                                                        aria-label={`Insert {{${placeholder.path}}}`}
                                                        onDragStart={(event) =>
                                                            logic.handlePlaceholderDragStart(
                                                                event,
                                                                placeholder.path,
                                                                RESULT_TEMPLATE_PLACEHOLDER_MIME_TYPE,
                                                            )
                                                        }
                                                        onDragEnd={(event) => {
                                                            event.stopPropagation()
                                                            logic.setDraggingPlaceholder(
                                                                false,
                                                            )
                                                        }}
                                                        onClick={() =>
                                                            logic.insertPlaceholder(
                                                                placeholder.path,
                                                            )
                                                        }
                                                        className={cn(
                                                            'w-full justify-between cursor-grab active:cursor-grabbing',
                                                            undefined,
                                                        )}
                                                    >
                                                        {
                                                            <>
                                                                <code
                                                                    className={cn(
                                                                        'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                                                                        undefined,
                                                                    )}
                                                                >
                                                                    {`{{${placeholder.path}}}`}
                                                                </code>
                                                                <span>
                                                                    {
                                                                        placeholder.label
                                                                    }
                                                                </span>
                                                            </>
                                                        }
                                                    </ButtonComponent>
                                                ),
                                            )
                                        ) : (
                                            <EmptyState>
                                                No placeholders found
                                            </EmptyState>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </ScrollArea>
                </div>
            </div>
        </div>
    )
}
