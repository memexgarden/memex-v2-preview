import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { BlogBackgroundRemoteInterface } from "../logic/types";
import type { BlogPost } from "@app/common/features/blog/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";

type BlogPostPageLogicProps = {
  background: BlogBackgroundRemoteInterface;
  slug?: string;
  post?: BlogPost;
};

export class BlogPostPageLogic extends Logic<
  {
    errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
    initialInputs: BlogPostPageLogicProps;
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
      void this.refreshBlogPostPage();
    }
  }

  private readonly postRequest = new LatestRequest(() => this.signal);
  constructor(deps: {
    errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
    initialInputs: BlogPostPageLogicProps;
  }) {
    const props = deps.initialInputs;
    super({
      deps,

      initialState: {
        post: props.post ?? null,
        loadState: props.post ? "success" : "pristine",
        loadError: null,
      },
    });
  }
  protected async onInitialize(): Promise<void> {
    this.ready = true;
    await this.refreshBlogPostPage();
  }

  private async refreshBlogPostPage(): Promise<void> {
    this.loadPost();
  }
  private ready = false;

  private loadPost(): void {
    const signal = this.postRequest.start();
    const { background, post, slug } = this.currentInputs;
    if (post) {
      this.setState({ post, loadState: "success", loadError: null });
      return;
    }
    this.setState({ post: null, loadState: "running", loadError: null });
    void runTask({
      name: "load",
      deps: this.deps,
      signal,
      task: () =>
        Effect.tryPromise({
          try: () => background.getPost(slug!),
          catch: (error) => error,
        }).pipe(
          Effect.map((loaded) => {
            if (signal.aborted) return;
            this.setState({ post: loaded, loadState: "success" });
          }),
        ),
    }).then((outcome) => {
      if (signal.aborted) return;
      if (outcome.kind !== "error" && outcome.kind !== "defect") return;
      this.deps.errorHandling.captureError(outcome.error, {
        context: "Load blog post",
        errorClass: "red",
      });
      this.setState({
        loadState: "error",
        loadError: "Could not load the blog post.",
      });
    });
  }
}
