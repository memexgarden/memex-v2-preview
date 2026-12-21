import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type {
    NamedEntityAssociation,
    NamedEntityFeedbackType,
} from '@app/common/features/named-entities/types'

const NAMED_ENTITY_FEEDBACK_SUCCESS_DURATION_MS = 3_000

export type NamedEntityAssociationsPanelLogicDependencies = Record<never, never>

export interface NamedEntityAssociationsPanelLogicProps {
    contentEntityId: string
    onSubmitFeedback?: (params: {
        contentEntityId: string
        namedEntityId: string
        feedbackType: NamedEntityFeedbackType
        details?: string
    }) => Promise<void>
    getErrorMessage(error: unknown, fallback: string): string
    successMessage: string
    browserWindow: Window | null
}

export interface NamedEntityAssociationsPanelLogicState {
    reportingAssociation: NamedEntityAssociation | null
    expandedNamedEntityId: string | null
    feedbackType: NamedEntityFeedbackType
    feedbackDetails: string
    submitReportState: TaskState
    submitReportError: string | null
    successMessage: string | null
}

export class NamedEntityAssociationsPanelLogic extends Logic<
    NamedEntityAssociationsPanelLogicDependencies & {
        initialInputs: NamedEntityAssociationsPanelLogicProps
    },
    NamedEntityAssociationsPanelLogicState
> {
    readonly feedbackDetailsTextAreaRef = {
        current: null as HTMLTextAreaElement | null,
    }
    private successTimeoutId: number | null = null

    constructor(
        deps: NamedEntityAssociationsPanelLogicDependencies & {
            initialInputs: NamedEntityAssociationsPanelLogicProps
        },
    ) {
        super({
            deps,

            initialState: {
                reportingAssociation: null,
                expandedNamedEntityId: null,
                feedbackType: 'wrong_entity',
                feedbackDetails: '',
                submitReportState: 'pristine',
                submitReportError: null,
                successMessage: null,
            },
        })
    }

    protected async onCleanup(): Promise<void> {
        this.clearSuccessTimeout()
    }

    openReportDialog = (
        association: NamedEntityAssociation,
        event: { stopPropagation: () => void },
    ): void => {
        event.stopPropagation()
        this.clearSuccessTimeout()
        this.setState({
            reportingAssociation: association,
            feedbackType: 'wrong_entity',
            feedbackDetails: '',
            submitReportError: null,
            successMessage: null,
        })
    }

    closeReportDialog = (): void => {
        if (this.state.submitReportState !== 'running') {
            this.setState({
                reportingAssociation: null,
                submitReportError: null,
            })
        }
    }

    toggleExpandedAssociation = (association: NamedEntityAssociation): void => {
        this.setState({
            expandedNamedEntityId:
                this.state.expandedNamedEntityId === association.namedEntity.id
                    ? null
                    : association.namedEntity.id,
        })
    }

    setFeedbackType = (feedbackType: NamedEntityFeedbackType): void => {
        this.setState({ feedbackType })
    }

    setFeedbackDetails = (feedbackDetails: string): void => {
        this.setState({ feedbackDetails })
    }

    submitReport = async (): Promise<void> => {
        const { reportingAssociation, feedbackDetails, feedbackType } =
            this.state
        const onSubmitFeedback = this.currentInputs.onSubmitFeedback
        if (!reportingAssociation || !onSubmitFeedback) {
            return
        }

        const trimmedDetails = (
            this.feedbackDetailsTextAreaRef.current?.value ?? feedbackDetails
        ).trim()
        if (feedbackType === 'other' && trimmedDetails.length === 0) {
            this.setState({
                submitReportError: 'Add details for Other feedback.',
            })
            return
        }

        const signal = this.signal
        await this.executeTask('submitReport', async () => {
            try {
                await onSubmitFeedback({
                    contentEntityId: this.currentInputs.contentEntityId,
                    namedEntityId: reportingAssociation.namedEntity.id,
                    feedbackType,
                    ...(trimmedDetails.length > 0
                        ? { details: trimmedDetails }
                        : {}),
                })
                if (signal.aborted) return
                this.showSuccessMessage()
                this.setState({ reportingAssociation: null })
            } catch (error) {
                throw new Error(
                    this.currentInputs.getErrorMessage(
                        error,
                        'Could not report entity association',
                    ),
                )
            }
        })
    }

    private showSuccessMessage(): void {
        this.clearSuccessTimeout()
        this.setState({ successMessage: this.currentInputs.successMessage })
        if (this.currentInputs.browserWindow) {
            this.successTimeoutId = this.currentInputs.browserWindow.setTimeout(
                () => {
                    this.successTimeoutId = null
                    this.setState({ successMessage: null })
                },
                NAMED_ENTITY_FEEDBACK_SUCCESS_DURATION_MS,
            )
        }
    }

    private clearSuccessTimeout(): void {
        if (this.successTimeoutId != null && this.currentInputs.browserWindow) {
            this.currentInputs.browserWindow.clearTimeout(this.successTimeoutId)
        }
        this.successTimeoutId = null
    }
}
