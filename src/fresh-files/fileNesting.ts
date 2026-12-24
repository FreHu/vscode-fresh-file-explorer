/**
 * Nests related files under one parent row (`file.spec.ts` under `file.ts`), following VS Code's
 * `explorer.fileNesting.patterns`. Matches as `ExplorerFileNestingTrie` in VS Code's
 * explorerFileNestingTrie.ts does, except that a file with several parents goes under one:
 * a tree row's id is its path, so it can't appear twice.
 */
import { findOwningFolder, FolderPath } from "./filesExcludeFilter";

/** Holds VS Code's `explorer.fileNesting` settings at one folder's scope. */
export interface FileNestingSettings {
  enabled: boolean;
  /** Parent pattern → comma-separated child patterns. */
  patterns: Record<string, unknown>;
}

/** Holds a file and the files nested under it, both in their input order. */
export interface Nest<T> {
  file: T;
  nested: T[];
}

/** Splits a pattern at its one `*`; `suffix` is undefined for a pattern without one. */
interface StarPattern {
  prefix: string;
  suffix: string | undefined;
}

interface NestingRule {
  parent: StarPattern;
  children: string[];
}

function parseStar(pattern: string): StarPattern {
  const star = pattern.indexOf("*");
  return star < 0
    ? { prefix: pattern, suffix: undefined }
    : { prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1) };
}

/** Returns what the `*` matched ("" for a pattern without one), or undefined when `name` doesn't match. */
function capture({ prefix, suffix }: StarPattern, name: string): string | undefined {
  if (suffix === undefined) { return name === prefix ? "" : undefined; }
  return name.length >= prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix)
    ? name.slice(prefix.length, name.length - suffix.length)
    : undefined;
}

export function compileNestingRules(patterns: Record<string, unknown>, ignoreCase: boolean): NestingRule[] {
  const fold = (s: string) => (ignoreCase ? s.toLowerCase() : s);
  return Object.entries(patterns).flatMap(([parent, children]) =>
    parent && typeof children === "string"
      ? [{
          parent: parseStar(fold(parent.trim())),
          children: children.split(",").map(c => fold(c.trim())).filter(c => c !== ""),
        }]
      : []);
}

/** Fills in a child pattern's `${capture}`, `${basename}`, `${extname}` and `${dirname}` for one parent file. */
function substitute(pattern: string, parentName: string, dirName: string, captured: string): StarPattern {
  const dot = parentName.lastIndexOf(".");
  const values: Record<string, string> = {
    capture: captured,
    basename: dot < 1 ? parentName : parentName.slice(0, dot),
    extname: dot < 1 ? "" : parentName.slice(dot + 1),
    dirname: dirName,
  };
  return parseStar(pattern.replace(/\$[({](capture|basename|dirname|extname)[)}]/g, (_, token: string) => values[token]));
}

/**
 * Maps each nested name to the name it goes under. Nesting is one level deep: a child of a child
 * goes under the outermost parent. Names that only nest under each other stay unnested. Among
 * several outermost parents, the longest name wins, then the alphabetically first.
 */
export function findNestParents(names: readonly string[], dirName: string, rules: readonly NestingRule[]): Map<string, string> {
  const known = new Set(names);
  const directParents = new Map<string, Set<string>>();
  const addParent = (child: string, parent: string) => {
    if (child === parent) { return; }
    const parents = directParents.get(child);
    if (parents) { parents.add(parent); } else { directParents.set(child, new Set([parent])); }
  };

  for (const parent of names) {
    for (const rule of rules) {
      const captured = capture(rule.parent, parent);
      if (captured === undefined) { continue; }
      for (const childPattern of rule.children) {
        const child = substitute(childPattern, parent, dirName, captured);
        if (child.suffix === undefined) {
          if (known.has(child.prefix)) { addParent(child.prefix, parent); }
          continue;
        }
        for (const name of names) {
          if (capture(child, name) !== undefined) { addParent(name, parent); }
        }
      }
    }
  }

  const outermost = (name: string, seen: Set<string>): string[] => {
    if (seen.has(name)) { return []; }
    seen.add(name);
    const parents = directParents.get(name);
    return parents ? [...parents].flatMap(p => outermost(p, seen)) : [name];
  };

  const result = new Map<string, string>();
  for (const name of directParents.keys()) {
    const [parent] = outermost(name, new Set()).sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
    if (parent !== undefined) { result.set(name, parent); }
  }
  return result;
}

/** Applies each workspace folder's nesting settings, keeping the compiled patterns until `invalidate()`. */
export class FileNesting {
  /** Compiled rules per workspace folder path ("" outside every folder); undefined where nesting is off. */
  private readonly rules = new Map<string, NestingRule[] | undefined>();

  constructor(
    private readonly isEnabled: () => boolean,
    private readonly settingsFor: (folderPath: string | undefined) => FileNestingSettings,
    private readonly ignoreCase: boolean,
  ) {}

  /** Drops compiled patterns so the next render re-reads the settings. */
  invalidate(): void {
    this.rules.clear();
  }

  /** Nests the files shown in the folder `dirPath` (normalized); every file alone when nesting is off. */
  nest<T>(files: readonly T[], nameOf: (file: T) => string, dirPath: string, folders: readonly FolderPath[]): Nest<T>[] {
    const rules = files.length > 1 && this.isEnabled() ? this.rulesFor(findOwningFolder(dirPath, folders)?.path) : undefined;
    if (!rules) { return files.map(file => ({ file, nested: [] })); }

    const fold = (s: string) => (this.ignoreCase ? s.toLowerCase() : s);
    const parents = findNestParents(
      files.map(f => fold(nameOf(f))),
      fold(dirPath.slice(dirPath.lastIndexOf("/") + 1)),
      rules,
    );
    const nests = new Map<string, Nest<T>>();
    const roots: Nest<T>[] = [];
    for (const file of files) {
      const name = fold(nameOf(file));
      if (parents.has(name)) { continue; }
      const nest: Nest<T> = { file, nested: [] };
      roots.push(nest);
      nests.set(name, nest);
    }
    for (const file of files) {
      const parent = parents.get(fold(nameOf(file)));
      if (parent !== undefined) { nests.get(parent)?.nested.push(file); }
    }
    return roots;
  }

  /**
   * Nests a sorted list of files from several folders, each folder on its own. Nested files keep the
   * list's order. A nest sits where its parent was or, with `newestFirst`, where its newest file was.
   */
  nestAcrossFolders<T>(sorted: readonly T[], pathOf: (file: T) => string, folders: readonly FolderPath[], newestFirst: boolean): Nest<T>[] {
    const byFolder = new Map<string, T[]>();
    const position = new Map<T, number>();
    sorted.forEach((file, i) => {
      position.set(file, i);
      const filePath = pathOf(file);
      const dir = filePath.slice(0, Math.max(0, filePath.lastIndexOf("/")));
      const siblings = byFolder.get(dir);
      if (siblings) { siblings.push(file); } else { byFolder.set(dir, [file]); }
    });
    const placeOf = ({ file, nested }: Nest<T>) =>
      Math.min(...[file, ...(newestFirst ? nested.slice(0, 1) : [])].map(f => position.get(f)!));
    return [...byFolder]
      .flatMap(([dir, files]) => this.nest(files, f => pathOf(f).slice(pathOf(f).lastIndexOf("/") + 1), dir, folders))
      .sort((a, b) => placeOf(a) - placeOf(b));
  }

  private rulesFor(folderPath: string | undefined): NestingRule[] | undefined {
    const key = folderPath ?? "";
    if (!this.rules.has(key)) {
      const { enabled, patterns } = this.settingsFor(folderPath);
      this.rules.set(key, enabled ? compileNestingRules(patterns, this.ignoreCase) : undefined);
    }
    return this.rules.get(key);
  }
}
