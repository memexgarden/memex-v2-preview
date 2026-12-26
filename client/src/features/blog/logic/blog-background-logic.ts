import type { BlogPost } from "@app/common/features/blog/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BlogStorage } from "@app/common/features/blog/storage/blog-storage";
import type { BlogBackgroundRemoteInterface } from "./types";

export class BlogBackgroundLogic
  extends Logic<{ storage: BlogStorage }, Record<string, never>>
  implements BlogBackgroundRemoteInterface
{
  constructor(deps: { storage: BlogStorage }) {
    super({ deps, initialState: {} });
  }

  getPost(slug: string): Promise<BlogPost | null> {
    return this.deps.storage.getPost(slug);
  }
}
