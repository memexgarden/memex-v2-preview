import { Logic } from '@app/common/features/core/logic/logic'

import type { AnimationStep, Reference } from './mcp-simulation'

// `invertInDark` marks a black brand asset that needs inverting on the dark theme.
export const INTEGRATION_SERVICE_PILLS = [
    {
        id: 'chatgpt',
        label: 'ChatGPT',
        icon: 'openAIicon',
        invertIcon: true,
        invertInDark: true,
    },
    {
        id: 'claude',
        label: 'Claude',
        icon: 'claude',
        invertIcon: true,
        invertInDark: false,
    },
    {
        id: 'grok',
        label: 'Grok',
        icon: 'grok',
        invertIcon: true,
        invertInDark: true,
    },
    {
        id: 'openclaw',
        label: 'OpenClaw',
        icon: 'openclaw',
        invertIcon: true,
        invertInDark: true,
    },
    {
        id: 'hermes',
        label: 'Hermes',
        icon: 'hermesagent',
        invertIcon: true,
        invertInDark: true,
    },
] as const

export type IntegrationService = (typeof INTEGRATION_SERVICE_PILLS)[number]

const TYPING_SPEED = 6
const STREAMING_SPEED = 8

export interface McpSimulationLogicDependencies {
    animationSteps: ReadonlyArray<AnimationStep>
}

export interface McpSimulationLogicState {
    currentStepIndex: number
    promptText: string
    isSubmitted: boolean
    responseText: string
    references: Reference[]
    isStreaming: boolean
}

export class McpSimulationLogic extends Logic<
    { initialInputs: McpSimulationLogicDependencies },
    McpSimulationLogicState
> {
    private timeoutId: number | null = null

    constructor(deps: { initialInputs: McpSimulationLogicDependencies }) {
        super({
            deps,

            initialState: {
                currentStepIndex: 0,
                promptText: '',
                isSubmitted: false,
                responseText: '',
                references: [],
                isStreaming: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (const step of this.currentInputs.animationSteps) {
                if (step.type === 'type_prompt')
                    this.setState({ promptText: step.text, isSubmitted: true })
                if (step.type === 'stream_response')
                    this.setState({ responseText: step.text })
                if (step.type === 'add_references')
                    this.setState({ references: step.references })
            }
            return
        }
        this.runStep(0)
    }

    protected async onCleanup(): Promise<void> {
        this.clearTimeout()
    }

    private setTimeout(callback: () => void, delayMs: number): void {
        this.clearTimeout()
        this.timeoutId = window.setTimeout(callback, delayMs)
    }

    private clearTimeout(): void {
        if (this.timeoutId != null) {
            window.clearTimeout(this.timeoutId)
            this.timeoutId = null
        }
    }

    sendPrompt = (): void => {
        const steps = this.currentInputs.animationSteps
        const prompt = steps.find((step) => step.type === 'type_prompt')
        const submit = steps.findIndex((step) => step.type === 'submit')
        if (!prompt || submit < 0 || this.state.isSubmitted) return
        this.clearTimeout()
        this.setState({ promptText: prompt.text })
        this.runStep(submit)
    }

    private advance = (currentStepIndex: number): void => {
        const nextStepIndex = currentStepIndex + 1
        this.setState({ currentStepIndex: nextStepIndex })
        this.runStep(nextStepIndex)
    }

    private typeText({
        text,
        update,
        delayMs,
        stride = 1,
        completed,
    }: {
        text: string
        update: (value: string) => void
        delayMs: number
        stride?: number
        completed: () => void
    }): void {
        const typeCharacter = (index: number) => {
            if (index >= text.length) {
                completed()
                return
            }

            update(text.slice(0, index + stride))
            this.setTimeout(
                () => typeCharacter(index + stride),
                delayMs + Math.random() * delayMs,
            )
        }

        typeCharacter(0)
    }

    private runStep = (currentStepIndex: number): void => {
        const animationSteps = this.currentInputs.animationSteps
        if (currentStepIndex >= animationSteps.length) {
            return
        }

        const step = animationSteps[currentStepIndex]
        if (step.type === 'wait') {
            this.setTimeout(() => this.advance(currentStepIndex), step.duration)
            return
        }

        if (step.type === 'type_prompt') {
            this.typeText({
                text: step.text,
                update: (promptText) => this.setState({ promptText }),
                delayMs: TYPING_SPEED,
                completed: () => this.advance(currentStepIndex),
            })
            return
        }

        if (step.type === 'submit') {
            this.setState({ isSubmitted: true })
            this.advance(currentStepIndex)
            return
        }

        if (step.type === 'stream_response') {
            this.setState({ isStreaming: true })
            this.typeText({
                text: step.text,
                update: (responseText) => this.setState({ responseText }),
                delayMs: STREAMING_SPEED,
                stride: 3,
                completed: () => {
                    this.setState({ isStreaming: false })
                    this.advance(currentStepIndex)
                },
            })
            return
        }

        this.setState({ references: step.references })
        this.setTimeout(() => this.advance(currentStepIndex), 1000)
    }
}
