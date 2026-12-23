import { type FC } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { UserProfileIdentity } from "@/features/core/ui/components/user-profile-identity";
import { useMemexEditorRuntime } from "./reference-pill-entities";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { getSafeInlineUserAvatarSrc } from "./inline-user-avatar-src";

export const InlineUserLabel: FC<Pick<NodeViewProps, "node">> = ({ node }) => {
  const runtime = useMemexEditorRuntime();
  const userId =
    typeof node.attrs.userId === "string" ? node.attrs.userId.trim() : "";
  const fallbackName =
    typeof node.attrs.fallbackName === "string"
      ? node.attrs.fallbackName
      : null;
  const globalState = useLogicState(runtime.globalLogic);
  const publicUserProfilesById = globalState.publicUserProfilesById ?? {};
  const profile = publicUserProfilesById[userId];
  if (!userId) {
    return null;
  }
  return (
    <NodeViewWrapper
      as="span"
      data-user-id={userId}
      style={{
        display: "inline-flex",
        verticalAlign: "middle",
      }}
    >
      <UserProfileIdentity
        userId={userId}
        cache={publicUserProfilesById}
        fallbackName={fallbackName}
        avatarSrc={getSafeInlineUserAvatarSrc(profile, node.attrs.avatarSrc)}
        useDefaultAvatarSrc={false}
      />
    </NodeViewWrapper>
  );
};
