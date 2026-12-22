import { InstagramContentDataLogic } from "~/features/instagram/logic/instagram-content-data-logic";
import { getSocialAvatarAssetPath } from "@app/common/features/social-media/utils/profile-assets";
import type { FunctionHandlerDeps } from "../handlers/types";

export const getInstagramAvatarAssetPath = (handle: string) =>
  getSocialAvatarAssetPath({ network: "instagram", handle });

export function createInstagramContentDataLogic({
  instagram,
}: Pick<
  FunctionHandlerDeps["services"],
  "instagram"
>): InstagramContentDataLogic {
  return new InstagramContentDataLogic({
    services: { instagram },
    getAvatarAssetPath: getInstagramAvatarAssetPath,
  });
}
