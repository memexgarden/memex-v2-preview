import {
    Composer,
    ComposerActions,
    ComposerActionGroup,
} from '@/features/core/ui/coss/composer'
import { ArrowUpIcon } from '@/features/icons'
import { Button } from '@/features/core/ui/coss/button'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import {
    McpSimulationLogic,
    type IntegrationService,
} from './mcp-simulation-logic'

export interface Reference {
    type: 'video' | 'article'
    title: string
    text?: string
}
export type AnimationStep =
    | {
          type: 'wait'
          duration: number
      }
    | {
          type: 'type_prompt'
          text: string
      }
    | {
          type: 'submit'
      }
    | {
          type: 'stream_response'
          text: string
      }
    | {
          type: 'add_references'
          references: Reference[]
      }

export function McpSimulation({
    provider,
    steps,
}: {
    provider: IntegrationService
    steps: AnimationStep[]
}) {
    const { logic, state } = useLogic({
        LogicClass: McpSimulationLogic,
        deps: {},
        inputs: { animationSteps: steps },
    })
    return (
        <div className="flex size-full flex-col text-left">
            <div className="flex h-16 shrink-0 items-center justify-center">
                <div
                    key={provider.id}
                    className="flex items-center gap-2 text-lg font-semibold motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 duration-300"
                >
                    <Icon
                        icon={provider.icon}
                        originalImage
                        size="24px"
                        className={cn(provider.invertInDark && 'dark:invert')}
                    />
                    {provider.label}
                </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto scrollbar-gutter-stable">
                <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-2 text-base leading-relaxed md:text-lg">
                    {state.isSubmitted && (
                        <p className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 duration-500 self-end rounded-2xl bg-muted px-4 py-2">
                            {state.promptText}
                        </p>
                    )}
                    {state.responseText && (
                        <p className="whitespace-pre-wrap">
                            {state.responseText}
                        </p>
                    )}
                    {state.references.length > 0 && (
                        <Card>
                            <CardPanel>
                                <div className="flex flex-col gap-2">
                                    <h4 className="font-semibold">
                                        Sources from Memex
                                    </h4>
                                    {state.references.map((ref) => (
                                        <div
                                            key={ref.title}
                                            className="flex flex-col gap-1"
                                        >
                                            <div className="flex items-center gap-2">
                                                {ref.type === 'video' && (
                                                    <Icon
                                                        icon="youtubeLogo"
                                                        originalImage
                                                        size="16px"
                                                    />
                                                )}
                                                {ref.title}
                                            </div>
                                            {ref.text && (
                                                <blockquote className="border-s-2 ps-3 text-muted-foreground">
                                                    {ref.text}
                                                </blockquote>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </CardPanel>
                        </Card>
                    )}
                </div>
            </div>
            <div className="mx-auto w-full max-w-3xl shrink-0 px-4 py-4 text-base md:text-lg">
                <Composer readOnly>
                    <p className="min-h-16 px-3 pt-3 leading-relaxed">
                        {state.isSubmitted ? (
                            <span className="text-muted-foreground">
                                Ask a follow-up…
                            </span>
                        ) : (
                            <>
                                {state.promptText}
                                <span
                                    aria-hidden="true"
                                    className="ms-0.5 inline-block h-lh w-0.5 animate-pulse bg-foreground align-bottom"
                                />
                            </>
                        )}
                    </p>
                    <ComposerActions>
                        <ComposerActionGroup align="end">
                            <div className="overflow-hidden rounded-full">
                                <Button
                                    type="button"
                                    size="icon"
                                    aria-label="Send example message"
                                    disabled={state.isSubmitted}
                                    onClick={logic.sendPrompt}
                                >
                                    <ArrowUpIcon />
                                </Button>
                            </div>
                        </ComposerActionGroup>
                    </ComposerActions>
                </Composer>
            </div>
            <div
                aria-hidden="true"
                className={
                    state.isSubmitted
                        ? 'basis-0 grow-0 transition-all duration-500 motion-reduce:transition-none'
                        : 'grow basis-0'
                }
            />
        </div>
    )
}
