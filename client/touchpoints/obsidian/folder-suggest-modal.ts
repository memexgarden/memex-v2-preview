import { FuzzySuggestModal, normalizePath, type App } from 'obsidian'

type FolderSuggestion = {
    path: string
    label: string
}

export class FolderSuggestModal extends FuzzySuggestModal<FolderSuggestion> {
    constructor(
        app: App,
        private readonly options: {
            currentPath: string
            getFolderPaths: () => string[]
            onChoose: (path: string) => void
        },
    ) {
        super(app)
        this.setPlaceholder('Search vault folders')
    }

    getItems(): FolderSuggestion[] {
        const folders = this.options
            .getFolderPaths()
            .map((path) => ({
                path: normalizePath(path),
                label: normalizePath(path),
            }))
            .filter((folder) => folder.path.length > 0)
            .sort((first, second) => first.path.localeCompare(second.path))

        const currentPath = normalizePath(this.options.currentPath)
        const folderPaths = new Set(folders.map((folder) => folder.path))
        if (currentPath.length > 0 && !folderPaths.has(currentPath)) {
            folders.unshift({
                path: currentPath,
                label: `${currentPath} (current)`,
            })
        }

        return [{ path: '', label: 'Vault root' }, ...folders]
    }

    getItemText(item: FolderSuggestion): string {
        return item.label
    }

    onChooseItem(
        item: FolderSuggestion,
        _event: MouseEvent | KeyboardEvent,
    ): void {
        this.options.onChoose(item.path)
    }
}
