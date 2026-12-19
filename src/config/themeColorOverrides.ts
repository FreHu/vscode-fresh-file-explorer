/** Holds `workbench.colorCustomizations`: flat color ids, and `"[Theme Name]"` sections of them. */
export type ColorCustomizations = Record<string, string | Record<string, string> | undefined>;

const THEME_SCOPE_REGEX = /\[(.+?)\]/g;

/**
 * Tells whether a theme name in a `[...]` key matches the active theme, with `*` wildcards at
 * either end. Ported from VS Code's `ColorThemeData.isThemeScopeMatch`.
 */
function isThemeScopeMatch(scope: string, themeName: string): boolean {
  const first = scope.charAt(0);
  const last = scope.charAt(scope.length - 1);
  return scope === themeName
    || (first === "*" && last === "*" && themeName.includes(scope.slice(1, -1)))
    || (last === "*" && themeName.startsWith(scope.slice(0, -1)))
    || (first === "*" && themeName.endsWith(scope.slice(1)));
}

/**
 * Finds the user's override for color `id`: the section for the active theme first, then the
 * flat key. A key can name several themes (`"[A][B]"`); a later matching section wins, as in VS Code.
 * Returns undefined when neither sets it.
 */
export function resolveColorOverride(
  customizations: ColorCustomizations,
  themeName: string | undefined,
  id: string,
): string | undefined {
  let scoped: string | undefined;
  if (themeName) {
    for (const [key, value] of Object.entries(customizations)) {
      if (!key.startsWith("[") || !key.endsWith("]") || typeof value !== "object" || value === null) { continue; }
      const scopes = key.match(THEME_SCOPE_REGEX) ?? [];
      if (scopes.some(s => isThemeScopeMatch(s.slice(1, -1), themeName)) && value[id]) {
        scoped = value[id];
      }
    }
  }
  const flat = customizations[id];
  return scoped ?? (typeof flat === "string" && flat ? flat : undefined);
}
