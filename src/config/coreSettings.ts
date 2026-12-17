// Loaded by the Orca worker as well as the extension: no `vscode` import here.

/** Holds the settings the git and data core reads, whichever host runs it. */
export interface CoreSettings {
  gitTimeoutMs(): number;
  aiCoAuthorEmails(): ReadonlySet<string>;
  /** Counts added and removed lines for pending changes (one extra `git diff --numstat`). */
  showLineChanges(): boolean;
}

const DEFAULT_CORE_SETTINGS: CoreSettings = {
  gitTimeoutMs: () => 30_000,
  aiCoAuthorEmails: () => new Set(),
  showLineChanges: () => false,
};

let current: CoreSettings = DEFAULT_CORE_SETTINGS;

/** Replaces where the core reads its settings: ConfigService in VS Code, the plugin's settings in Orca. */
export function setCoreSettings(settings: CoreSettings): void {
  current = settings;
}

/** Returns the settings source the host registered, or the defaults before it did. */
export function coreSettings(): CoreSettings {
  return current;
}
