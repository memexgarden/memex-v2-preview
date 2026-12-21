import { useEffect, useRef } from 'react'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Card } from '@/features/core/ui/coss/card'
import { Input as TextField } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { useThemeContext } from '@/features/ui-theme/provider'
import { TemplateComponentLogic } from './template-component-logic'

export interface Props {
    title: string
}

export const TemplateComponent = (props: Props) => {
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: TemplateComponentLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
        },
    })

    const { toggleTheme } = useThemeContext()
    const inputRef = useRef<HTMLInputElement>(null)
    const previousTitleRef = useRef(props.title)
    const propUpdateStatusRef = useRef<HTMLParagraphElement>(null)

    // Effect: input focus and selection in the DOM, moved to the input when the title prop changes.
    useEffect(() => {
        if (previousTitleRef.current === props.title) {
            return
        }

        if (propUpdateStatusRef.current != null) {
            propUpdateStatusRef.current.textContent = `Handled title prop update: "${previousTitleRef.current}" -> "${props.title}"`
        }

        inputRef.current?.focus()
        inputRef.current?.select()
        previousTitleRef.current = props.title
    }, [props.title])

    return (
        <Card className={cn('grid', undefined)}>
            <h2>Memex Extension Sidebar: {props.title}</h2>
            <p>
                This example keeps render state in `TemplateComponentLogic`. The
                hook example is limited to `useRef` and a prop-driven
                `useEffect`.
            </p>
            <ButtonComponent
                variant="outline"
                type="button"
                onClick={toggleTheme}
            >
                {<>Toggle Theme</>}
            </ButtonComponent>

            <h3>Hook examples</h3>
            <div className={'grid gap-2.5 my-3'}>
                <Card className={cn('grid', undefined)}>
                    <h4>useRef</h4>
                    <p>
                        Hold DOM handles for imperative work without introducing
                        local component state.
                    </p>
                    <p>
                        `inputRef` points at the input. `previousTitleRef`
                        stores the last `title` prop handled by the effect.
                    </p>
                </Card>

                <Card className={cn('grid', undefined)}>
                    <h4>useEffect</h4>
                    <p>
                        React only to `props.title` changes. The effect focuses
                        and selects the input, then updates a DOM node through a
                        ref.
                    </p>
                    <p ref={propUpdateStatusRef}>
                        Waiting for a `title` prop change.
                    </p>
                </Card>

                <Card className={cn('grid', undefined)}>
                    <h4>useRef + useEffect</h4>
                    <p>
                        Change the `title` prop from a parent to see the input
                        get focused and selected automatically.
                    </p>
                    <ButtonComponent
                        variant="outline"
                        type="button"
                        onClick={() => inputRef.current?.focus()}
                    >
                        {<>Focus Input</>}
                    </ButtonComponent>
                </Card>
            </div>

            <h3>Effect driven input example</h3>
            <p>
                The input still reads and writes `TemplateComponentLogic` state.
                The effect does not update logic or internal React state, it
                only handles prop-driven DOM side effects.
            </p>
            <TextField
                aria-label={'Message'}
                ref={inputRef}
                type="text"
                value={state.message}
                placeholder="Change the title prop to trigger the effect"
                onChange={(event) => logic.setMessage(event.target.value)}
            />
            <div className={'grid gap-2 mt-2'}>
                <Card className={cn('grid', undefined)}>
                    <span>Current title prop</span>
                    <span>{props.title}</span>
                </Card>
                <Card className={cn('grid', undefined)}>
                    <span>Logic-backed input value</span>
                    <span>{state.message || 'Empty'}</span>
                </Card>
                <Card className={cn('grid', undefined)}>
                    <span>Effect scope</span>
                    <span>
                        `useEffect(..., [props.title])` handles prop updates
                        only.
                    </span>
                </Card>
            </div>
        </Card>
    )
}
