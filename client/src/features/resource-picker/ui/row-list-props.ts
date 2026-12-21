import type { ResourcePickerListProps } from './index'

/** What a row reads from its list; the same object while these stay equal. */
export type ResourcePickerRowListProps = Pick<
    ResourcePickerListProps,
    | 'mode'
    | 'variant'
    | 'reserveIconSlot'
    | 'touchMode'
    | 'imageResolverBgModules'
    | 'internalReorderEnabled'
    | 'folderMemberDragEnabled'
    | 'searchResultDropEnabled'
    | 'folderMemberDropEnabled'
    | 'onSelectRow'
    | 'onMenuAction'
    | 'onMenuOpen'
    | 'openMenuRowId'
    | 'onAddFolderChild'
    | 'onReorderHandlePointerDown'
    | 'onRowMouseEnter'
    | 'onRowMouseLeave'
    | 'onRowDragStart'
    | 'onRowDragOver'
    | 'onRowDragLeave'
    | 'onRowDrop'
    | 'onRowDragEnd'
>
