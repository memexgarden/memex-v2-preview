declare module 'obsidian' {
    type Extension = unknown

    export class Plugin {
        app: App
        manifest: PluginManifest
        addCommand(command: {
            id: string
            name: string
            callback: () => void
        }): void
        addRibbonIcon(icon: string, title: string, callback: () => void): void
        addSettingTab(tab: PluginSettingTab): void
        register(cb: () => void | (() => void | Promise<void>)): void
        registerEvent(eventRef: EventRef): void
        registerView(
            type: string,
            viewCreator: (leaf: WorkspaceLeaf) => ItemView,
        ): void
        registerObsidianProtocolHandler(
            action: string,
            handler: (params: Record<string, string>) => void,
        ): void
        registerMarkdownCodeBlockProcessor(
            language: string,
            handler: (
                source: string,
                el: HTMLElement,
                ctx: MarkdownPostProcessorContext,
            ) => Promise<any> | void,
        ): void
        registerEditorExtension(extension: Extension): void
        registerInterval(id: number): number
        loadData(): Promise<any>
        saveData(data: any): Promise<void>
    }

    export class App {
        workspace: Workspace
        vault: Vault
        secretStorage: SecretStorage
    }

    export interface PluginManifest {
        id: string
        dir: string
        name: string
        version: string
    }

    export class Notice {
        constructor(message: string, timeout?: number)
    }

    export class Modal {
        app: App
        contentEl: HTMLElement
        constructor(app: App)
        open(): void
        close(): void
        onOpen(): void
        onClose(): void
    }

    export class PluginSettingTab {
        app: App
        containerEl: HTMLElement
        constructor(app: App, plugin: Plugin)
        display(): void
    }

    export class Setting {
        constructor(containerEl: HTMLElement)
        setName(name: string): this
        setDesc(desc: string): this
        addButton(cb: (button: ButtonComponent) => unknown): this
        addDropdown(cb: (dropdown: DropdownComponent) => unknown): this
        addTextArea(cb: (text: TextAreaComponent) => unknown): this
        addComponent(cb: (el: HTMLElement) => unknown): this
    }

    export class TextAreaComponent {
        inputEl: HTMLTextAreaElement
        setPlaceholder(value: string): this
        onChange(cb: (value: string) => unknown): this
    }

    export class ButtonComponent {
        setButtonText(text: string): this
        setCta(): this
        onClick(cb: () => unknown): this
    }

    export class DropdownComponent {
        addOption(value: string, display: string): this
        setValue(value: string): this
        onChange(cb: (value: string) => unknown): this
    }

    export abstract class FuzzySuggestModal<T> extends Modal {
        constructor(app: App)
        setPlaceholder(placeholder: string): this
        abstract getItems(): T[]
        abstract getItemText(item: T): string
        abstract onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): void
    }

    export class SecretComponent {
        constructor(app: App, containerEl: HTMLElement)
        setValue(value: string): this
        onChange(cb: (value: string) => unknown): this
    }

    export class SecretStorage {
        setSecret(id: string, secret: string): void
        getSecret(id: string): string | null
        listSecrets(): string[]
    }

    export class Workspace {
        getLeavesOfType(type: string): WorkspaceLeaf[]
        getRightLeaf(split: boolean): WorkspaceLeaf | null
        getLeaf(newLeaf?: boolean): WorkspaceLeaf | null
        revealLeaf(leaf: WorkspaceLeaf): Promise<void>
        openUrl?(url: string): void
        on(
            name: 'editor-drop',
            callback: (
                evt: DragEvent,
                editor: Editor,
                info: MarkdownView | MarkdownFileInfo,
            ) => any,
            ctx?: any,
        ): EventRef
        on(name: 'css-change', callback: () => any, ctx?: any): EventRef
        onLayoutReady?(callback: () => void): void
    }

    export class WorkspaceLeaf {
        view: View
        setViewState(state: { type: string; active?: boolean }): Promise<void>
        detach(): void
    }

    export class View {
        contentEl: HTMLElement
        getViewType(): string
    }

    export interface MarkdownView {}

    export interface MarkdownFileInfo {}

    export interface EditorPosition {
        line: number
        ch: number
    }

    export interface Editor {
        getCursor(): EditorPosition
        setCursor(pos: EditorPosition | number, ch?: number): void
        replaceRange(
            replacement: string,
            from: EditorPosition,
            to?: EditorPosition,
            origin?: string,
        ): void
    }

    export interface EventRef {}

    export class TAbstractFile {
        path: string
        name: string
    }

    export abstract class ItemView extends View {
        constructor(leaf: WorkspaceLeaf)
        abstract getDisplayText(): string
        abstract onOpen(): Promise<void>
        abstract onClose(): Promise<void>
    }

    export class Component {
        register(cb: () => void): void
        unload(): void
    }

    export class MarkdownRenderChild extends Component {
        containerEl: HTMLElement
        constructor(containerEl: HTMLElement)
        onload(): Promise<void> | void
        onunload(): void
    }

    export interface MarkdownPostProcessorContext {
        sourcePath: string
        getSectionInfo(el: HTMLElement): MarkdownSectionInformation | null
        addChild(child: MarkdownRenderChild): void
    }

    export interface MarkdownSectionInformation {
        lineStart: number
        lineEnd: number
        text: string
    }

    export class TFile extends TAbstractFile {}

    export class TFolder extends TAbstractFile {}

    export interface Vault {
        adapter: {
            getResourcePath(path: string): string
        }
        getAbstractFileByPath(path: string): TAbstractFile | null
        getAllLoadedFiles(): TAbstractFile[]
        getMarkdownFiles(): TFile[]
        create(path: string, data: string): Promise<TFile>
        createFolder(path: string): Promise<void>
        read(file: TFile): Promise<string>
        process(file: TFile, fn: (data: string) => string): Promise<void>
        on(
            name: 'rename',
            callback: (file: TAbstractFile, oldPath: string) => any,
            ctx?: any,
        ): EventRef
    }

    export function normalizePath(path: string): string
    export function setIcon(parent: HTMLElement, iconId: string): void
}
