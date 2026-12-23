/** The Memex deployment that the native shell uses. */
export interface NativeHostInstance {
  /** The deployment the shell ships with; `origin: null` in a select request returns here. */
  defaultOrigin: string;
  /** The self-hosted origin the person chose, or null while on the default deployment. */
  selectedOrigin: string | null;
}
