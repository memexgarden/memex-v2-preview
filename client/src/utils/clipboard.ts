import type {
    ClipboardServiceInterface,
    ClipboardTextCopyOptions,
} from '@/services/clipboard'

export async function copyTextToClipboard(
    clipboardService: ClipboardServiceInterface,
    text: string,
    options?: Pick<ClipboardTextCopyOptions, 'allowPermissionPrompt'>,
): Promise<void> {
    await clipboardService.copyText(text, {
        ...options,
        selectionFallback: 'before-api',
    })
}
