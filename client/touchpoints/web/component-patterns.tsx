import type { ReactNode } from 'react'
import { InfoIcon } from '@/features/icons'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    AgentChatView,
    AgentChatComposerPreview,
} from '@/features/agent-chat/ui'
import { ResponsiveDialogExamples } from '@/features/core/ui/components/responsive-dialog/examples'
import {
    Alert,
    AlertTitle,
    AlertDescription,
    AlertAction,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardTitle,
    CardDescription,
    CardHeader,
    CardPanel,
} from '@/features/core/ui/coss/card'
import {
    Field,
    FieldLabel,
    FieldDescription,
    FieldError,
} from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import { Spinner } from '@/features/core/ui/coss/spinner'

import {
    Tabs,
    TabsList,
    TabsTab,
    TabsPanel,
} from '@/features/core/ui/coss/tabs'
import { MessagePanel } from '@/features/core/ui/registry/message-panel/message-panel'
import { ComponentPatternsLogic } from './component-patterns-logic'

export function Pattern({
    id,
    title,
    parts,
    children,
}: {
    id: string
    title: string
    parts: string
    children: ReactNode
}) {
    return (
        <section
            id={id}
            aria-label={title}
            data-parts={parts}
            className="flex flex-col gap-3"
        >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-semibold">{title}</h2>
                <span className="text-muted-foreground text-xs font-mono">
                    {parts}
                </span>
            </div>
            {children}
        </section>
    )
}

export function ComponentPatterns() {
    const { logic, state } = useLogic({
        LogicClass: ComponentPatternsLogic,
        deps: {},
    })

    const { composer } = logic
    return (
        <>
            <header
                id="pattern-page"
                aria-label="Page header"
                data-parts="Heading · Subtitle · Button"
                className="flex flex-wrap items-start justify-between gap-4"
            >
                <div className="min-w-0">
                    <h1>Component library</h1>
                    <p className="mt-1 text-muted-foreground">
                        Explore complete Memex layouts and the parts they use.
                    </p>
                </div>
                <Button
                    variant="outline"
                    render={<a href="#controls" aria-label="Browse controls" />}
                >
                    Browse controls
                </Button>
            </header>
            <Pattern
                id="pattern-chat"
                title="Chat"
                parts="AgentChatView · AgentChatComposerPreview"
            >
                <Card>
                    <div className="h-96 min-w-0">
                        <AgentChatView
                            readOnly
                            sharedThreadEntities={state.entities}
                            displayContext="dashboard"
                            requireProviderConnection={false}
                        />
                    </div>
                    <CardPanel>
                        <div className="mx-auto flex max-w-184 flex-col gap-2">
                            <AgentChatComposerPreview
                                ref={composer}
                                editorId="library-chat"
                                editable
                                editMode="edit"
                                focusWhenReady={false}
                                onConfirm={logic.send}
                                onCancel={logic.cancel}
                                placeholder="Ask a follow-up question"
                                hideMentionAction
                                hideModelSelector
                            />
                            <p className="text-sm text-muted-foreground">
                                Preview only. Messages stay on this page.
                            </p>
                        </div>
                    </CardPanel>
                </Card>
            </Pattern>
            <Pattern
                id="pattern-form"
                title="Form"
                parts="Field · Input · Button"
            >
                <Card>
                    <CardHeader>
                        <CardTitle render={<h3 />}>Reading list</CardTitle>
                        <CardDescription>
                            Preview how a collection appears to collaborators.
                            Changes stay on this page.
                        </CardDescription>
                    </CardHeader>
                    <CardPanel>
                        <Form
                            aria-label="Collection preview"
                            className="flex flex-col gap-4"
                            onSubmit={logic.save}
                        >
                            <Field name="collection">
                                <FieldLabel>Collection name</FieldLabel>
                                <Input
                                    required
                                    defaultValue="Design research"
                                />
                                <FieldDescription>
                                    Use a name your team will recognize in
                                    search results.
                                </FieldDescription>
                                <FieldError />
                            </Field>
                            <Field name="contact">
                                <FieldLabel>Contact email</FieldLabel>
                                <Input
                                    type="email"
                                    placeholder="editor@example.org"
                                    required
                                />
                                <FieldError />
                            </Field>
                            <Button type="submit" className="self-start">
                                Save preview
                            </Button>
                        </Form>
                    </CardPanel>
                </Card>
            </Pattern>
            <Pattern
                id="pattern-dialog"
                title="Dialog and sheet"
                parts="ResponsiveDialog"
            >
                <ResponsiveDialogExamples />
            </Pattern>
            <Pattern
                id="pattern-notice"
                title="Notification"
                parts="Alert · AlertAction"
            >
                <Alert variant="info" role="status">
                    <InfoIcon aria-hidden="true" />
                    <AlertTitle>Digest scheduled</AlertTitle>
                    <AlertDescription>
                        You can change your delivery preferences before the next
                        summary goes out.
                    </AlertDescription>
                    <AlertAction>
                        <Button
                            variant="outline"
                            size="sm"
                            render={
                                <a
                                    href="#pattern-settings"
                                    aria-label="Settings"
                                />
                            }
                        >
                            Settings
                        </Button>
                    </AlertAction>
                </Alert>
            </Pattern>
            <Pattern id="pattern-list" title="List" parts="Card · Button">
                <Card>
                    <CardHeader>
                        <CardTitle render={<h3 />}>Saved articles</CardTitle>
                        <CardDescription>
                            Two articles in Design research
                        </CardDescription>
                    </CardHeader>
                    <CardPanel>
                        <ul className="flex flex-col gap-4">
                            <li className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-col gap-1">
                                    <p>
                                        Designing forms for people who use
                                        screen readers
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        Accessibility · 6 highlights
                                    </p>
                                </div>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    render={
                                        <a
                                            href="#pattern-chat"
                                            aria-label="Ask about forms"
                                        />
                                    }
                                >
                                    Ask about forms
                                </Button>
                            </li>
                            <li className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-col gap-1">
                                    <p>Writing useful error messages</p>
                                    <p className="text-sm text-muted-foreground">
                                        Content design · 3 highlights
                                    </p>
                                </div>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    render={
                                        <a
                                            href="#pattern-states"
                                            aria-label="View states"
                                        />
                                    }
                                >
                                    View states
                                </Button>
                            </li>
                        </ul>
                    </CardPanel>
                </Card>
            </Pattern>
            <Pattern
                id="pattern-states"
                title="Content states"
                parts="Tabs · Spinner · MessagePanel"
            >
                <Card>
                    <CardHeader>
                        <CardTitle render={<h3 />}>Collection states</CardTitle>
                        <CardDescription>
                            Keep the collection heading in place as the content
                            changes.
                        </CardDescription>
                    </CardHeader>
                    <CardPanel>
                        <Tabs defaultValue="empty">
                            <TabsList aria-label="Content state">
                                <TabsTab value="empty">Empty</TabsTab>
                                <TabsTab value="loading">Loading</TabsTab>
                                <TabsTab value="error">Error</TabsTab>
                            </TabsList>
                            <TabsPanel value="empty">
                                <MessagePanel
                                    title="No articles yet"
                                    subtitle="Save your first article to see it here."
                                />
                            </TabsPanel>
                            <TabsPanel value="loading">
                                <output className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                                    <Spinner aria-hidden="true" />
                                    Loading articles…
                                </output>
                            </TabsPanel>
                            <TabsPanel value="error">
                                <MessagePanel
                                    title="Couldn’t load articles"
                                    subtitle="Check your connection and reopen this collection."
                                />
                            </TabsPanel>
                        </Tabs>
                    </CardPanel>
                </Card>
            </Pattern>
        </>
    )
}
