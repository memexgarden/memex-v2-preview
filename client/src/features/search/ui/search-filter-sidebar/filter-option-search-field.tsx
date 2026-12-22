import type { KeyboardEvent } from "react";
import {
  InputGroup,
  InputGroupInput,
} from "@/features/core/ui/coss/input-group";

/**
 * The search field above the Domains and Named Entities lists. The arrow
 * keys move through the list while focus stays in the field.
 */
export const FilterOptionSearchField = (props: {
  ariaLabel: string;
  placeholder: string;
  value: string;
  touchMode?: boolean;
  /** The `id` of the row the arrow keys reached. */
  activeDescendantId?: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) => (
  <InputGroup>
    <InputGroupInput
      aria-label={props.ariaLabel}
      placeholder={props.placeholder}
      value={props.value}
      size={props.touchMode ? "default" : "sm"}
      aria-activedescendant={props.activeDescendantId}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={props.onKeyDown}
      onKeyUp={(event) => event.stopPropagation()}
    />
  </InputGroup>
);
