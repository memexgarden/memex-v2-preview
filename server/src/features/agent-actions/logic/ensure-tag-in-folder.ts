import type { TagFolder } from '@app/common/features/tag-picker/types'
import { DEFAULT_SPACE_BETWEEN } from '@app/common/utils/item-ordering'
import { ActionInputError } from './action-input-error'
import type { FunctionHandlerDeps } from '../../../functions/types'

function normalizeName(value: string): string {
    return value.trim().toLowerCase()
}

function getNextPosition(folder: TagFolder): number {
    return folder.members.length > 0
        ? Math.max(...folder.members.map((member) => member.position)) +
              DEFAULT_SPACE_BETWEEN
        : DEFAULT_SPACE_BETWEEN
}

export async function ensureTagInFolder(params: {
    tagName: string
    folderName: string
    deps: FunctionHandlerDeps
}) {
    const { deps } = params
    const userId = deps.userId
    const tagName = params.tagName.trim()
    const folderName = params.folderName.trim()
    if (!userId) {
        throw new Error('Authentication required')
    }
    if (!tagName) {
        throw new ActionInputError('Tag name is required')
    }
    if (!folderName) {
        throw new ActionInputError('Folder name is required')
    }
    const tagPicker = deps.storage.tagPicker
    if (!tagPicker) {
        throw new Error('Tag picker storage is not configured')
    }

    const existingTags =
        await deps.storage.pageInteractions.findOrdinaryTagsByNames(userId, [
            tagName,
        ])
    const tag = existingTags.get(normalizeName(tagName))
    if (!tag) {
        throw new ActionInputError(`Ordinary tag "${tagName}" was not found`)
    }

    const initialFolders = await tagPicker.getAll(userId)
    const rootFolder =
        initialFolders.find(
            (folder) => normalizeName(folder.name) === 'root',
        ) ?? initialFolders.find((folder) => !folder.parent_id)
    if (!rootFolder) {
        throw new Error('Root tag folder was not found')
    }

    let targetFolder = initialFolders.find(
        (folder) =>
            folder.parent_id === rootFolder.id &&
            normalizeName(folder.name) === normalizeName(folderName),
    )
    const folderCreated = targetFolder == null
    const now = Date.now()
    if (!targetFolder) {
        targetFolder = {
            id: crypto.randomUUID(),
            name: folderName,
            parent_id: rootFolder.id,
            members: [],
            created_at: now,
            updated_at: now,
        }
        await tagPicker.createFolder(userId, targetFolder)
    }

    const folderAlreadyLinkedUnderRoot = rootFolder.members.some(
        (member) => member.id === targetFolder.id && member.type === 'folder',
    )
    if (!folderAlreadyLinkedUnderRoot) {
        await tagPicker.addFolderMember(userId, rootFolder.id, {
            id: targetFolder.id,
            type: 'folder',
            position: getNextPosition(rootFolder),
        })
    }

    const alreadyInTargetFolder = targetFolder.members.some(
        (member) => member.id === tag.id && member.type === 'tag',
    )
    const sourceFolders = initialFolders.filter(
        (folder) =>
            folder.id !== targetFolder.id &&
            folder.members.some(
                (member) => member.id === tag.id && member.type === 'tag',
            ),
    )
    for (const sourceFolder of sourceFolders) {
        await tagPicker.deleteFolderMember(userId, sourceFolder.id, tag.id)
    }
    if (!alreadyInTargetFolder) {
        await tagPicker.addFolderMember(userId, targetFolder.id, {
            id: tag.id,
            type: 'tag',
            position: getNextPosition(targetFolder),
        })
    }

    const [verifiedRootFolder, verifiedTargetFolder, ...verifiedSourceFolders] =
        await Promise.all([
            tagPicker.getFolder(userId, rootFolder.id),
            tagPicker.getFolder(userId, targetFolder.id),
            ...sourceFolders.map((folder) =>
                tagPicker.getFolder(userId, folder.id),
            ),
        ])
    const folderLinkedUnderRoot =
        verifiedRootFolder?.members.some(
            (member) =>
                member.id === targetFolder.id && member.type === 'folder',
        ) === true
    const tagInTargetFolder =
        verifiedTargetFolder?.members.some(
            (member) => member.id === tag.id && member.type === 'tag',
        ) === true
    const removedFromSourceFolders = verifiedSourceFolders.every(
        (folder) =>
            folder != null &&
            !folder.members.some(
                (member) => member.id === tag.id && member.type === 'tag',
            ),
    )
    if (
        !verifiedTargetFolder ||
        verifiedTargetFolder.parent_id !== rootFolder.id ||
        !folderLinkedUnderRoot ||
        !tagInTargetFolder ||
        !removedFromSourceFolders
    ) {
        throw new Error(
            `Failed to verify that tag "${tag.name}" is nested in folder "${targetFolder.name}"`,
        )
    }

    const changed =
        folderCreated ||
        !folderAlreadyLinkedUnderRoot ||
        !alreadyInTargetFolder ||
        sourceFolders.length > 0
    const outcome = !changed
        ? 'already_satisfied'
        : folderCreated
          ? sourceFolders.length > 0
              ? 'folder_created_and_tag_moved'
              : 'folder_created_and_tag_attached'
          : sourceFolders.length > 0
            ? 'tag_moved_to_existing_folder'
            : 'tag_attached_to_existing_folder'

    return {
        operation: 'ensure_tag_folder_membership' as const,
        status: 'completed' as const,
        outcome,
        changed,
        tag: { id: tag.id, name: tag.name },
        folder: {
            id: verifiedTargetFolder.id,
            name: verifiedTargetFolder.name,
            parentId: verifiedTargetFolder.parent_id,
            created: folderCreated,
        },
        membership: {
            alreadyInTargetFolder,
            removedFromFolderIds: sourceFolders.map((folder) => folder.id),
        },
        verifiedPostcondition: {
            type: 'tag_nested_in_folder' as const,
            verified: true,
            folderLinkedUnderRoot,
            tagInTargetFolder,
            removedFromSourceFolders,
        },
        steps: [
            folderCreated ? 'created_folder' : 'resolved_folder',
            ...(!folderAlreadyLinkedUnderRoot
                ? ['linked_folder_under_root']
                : []),
            ...(sourceFolders.length > 0
                ? ['removed_tag_from_previous_folders']
                : []),
            ...(!alreadyInTargetFolder ? ['attached_tag_to_folder'] : []),
            'verified_folder_membership',
        ],
    }
}
