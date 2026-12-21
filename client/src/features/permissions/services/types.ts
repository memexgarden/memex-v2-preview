export interface PermissionsServiceInterface {
    hasFullPageAccess(): Promise<boolean>
    hasScriptingAccess(): Promise<boolean>
}
