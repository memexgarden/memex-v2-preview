import type { ComponentProps } from 'react'
import { InputGroupInput } from '@/features/core/ui/coss/input-group'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { TagPickerLogic } from './tag-picker-logic'

/**
 * The picker's search field. It alone reads the typed text, so a keystroke
 * renders this field and not the tag list, which follows after the paint.
 */
export function TagPickerSearchInput({
    logic,
    ...inputProps
}: Omit<
    ComponentProps<typeof InputGroupInput>,
    'value' | 'onChange' | 'aria-activedescendant'
> & { logic: TagPickerLogic }) {
    const state = useLogicState(logic)
    return (
        <InputGroupInput
            {...inputProps}
            value={state.searchText}
            onChange={(event) => logic.typeSearchText(event.target.value)}
            aria-activedescendant={
                state.focusedRowId != null
                    ? `${logic.rowElementIdPrefix}-${state.focusedRowId}`
                    : undefined
            }
        />
    )
}
