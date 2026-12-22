import { type ReferenceNodeViewProps } from "../reference-node-view";

export interface MentionPillProps extends ReferenceNodeViewProps {
  // oxlint-disable-next-line typescript/no-explicit-any
  resolvedData?: any;
  isLoading?: boolean;
  isError?: boolean;
  resolvedType?: string | null;
}
