import { type ReferenceNodeViewProps } from "../utils/reference-node-view";

export interface MentionPillProps extends ReferenceNodeViewProps {
  // oxlint-disable-next-line typescript/no-explicit-any
  resolvedData?: any;
  isLoading?: boolean;
  isError?: boolean;
  resolvedType?: string | null;
}
