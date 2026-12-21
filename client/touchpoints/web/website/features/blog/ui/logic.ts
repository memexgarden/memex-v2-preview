import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { BlogBackgroundRemoteInterface } from '../background'
import type { BlogPost } from '../storage'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'

type BlogPostPageLogicProps = {
    background: BlogBackgroundRemoteInterface
    slug?: string
    post?: BlogPost
}

export class BlogPostPageLogic extends Logic<
    {
        errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
        initialInputs: BlogPostPageLogicProps
    },
    { post: BlogPost | null; loadState: TaskState; loadError: string | null }
> {
    protected onInputsChange(previous: BlogPostPageLogicProps): void {
        if (
            this.ready &&
            (previous.background !== this.currentInputs.background ||
                previous.slug !== this.currentInputs.slug ||
                previous.post !== this.currentInputs.post)
        ) {
            void this.refreshBlogPostPage()
        }
    }

    private requestId = 0
    constructor(deps: {
        errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
        initialInputs: BlogPostPageLogicProps
    }) {
        const props = deps.initialInputs
        super({
            deps,

            initialState: {
                post: props.post ?? null,
                loadState: props.post ? 'success' : 'pristine',
                loadError: null,
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        this.ready = true
        await this.refreshBlogPostPage()
    }

    private async refreshBlogPostPage(): Promise<void> {
        void this.loadPost()
    }
    private ready = false

    private async loadPost(): Promise<void> {
        const requestId = ++this.requestId
        if (this.currentInputs.post) {
            this.setState({
                post: this.currentInputs.post,
                loadState: 'success',
                loadError: null,
            })
            return
        }
        const signal = this.signal
        this.setState({ post: null, loadState: 'running', loadError: null })
        try {
            const post = await this.currentInputs.background.getPost(
                this.currentInputs.slug!,
            )
            if (!signal.aborted && requestId === this.requestId)
                this.setState({ post, loadState: 'success' })
        } catch (error) {
            this.deps.errorHandling.captureError(error, {
                context: 'Load blog post',
                errorClass: 'red',
            })
            if (!signal.aborted && requestId === this.requestId)
                this.setState({
                    loadState: 'error',
                    loadError: 'Could not load the blog post.',
                })
        }
    }
}
