import { NormalizedRepoPath } from "../pathTypes";

/** Names the git read a repo's error came from; each is cleared by its own next success. */
export type RepoLoadStage = "pending" | "history";

/**
 * Holds the git errors of each repo's last load, per stage, so one failing repo doesn't hide the
 * others and a failure shows on its repo node instead of reading as "no changes".
 */
export class RepoLoadErrors {
  private readonly errors = new Map<NormalizedRepoPath, Map<RepoLoadStage, string>>();

  /** Returns the repo's errors as one message, or undefined when its last reads succeeded. */
  get(repo: NormalizedRepoPath): string | undefined {
    const stages = this.errors.get(repo);
    return stages && stages.size > 0 ? [...stages.values()].join("\n") : undefined;
  }

  set(repo: NormalizedRepoPath, stage: RepoLoadStage, message: string): void {
    const stages = this.errors.get(repo) ?? new Map<RepoLoadStage, string>();
    stages.set(stage, stage === "pending" ? `Pending changes didn't load: ${message}` : message);
    this.errors.set(repo, stages);
  }

  delete(repo: NormalizedRepoPath, stage: RepoLoadStage): void {
    this.errors.get(repo)?.delete(stage);
  }

  /** Records a `git status` pass: clears the repos that read, sets git's message on the ones that failed. */
  notePending(succeeded: readonly NormalizedRepoPath[], failed: readonly { normalizedPath: NormalizedRepoPath; error: string }[]): void {
    for (const repo of succeeded) { this.delete(repo, "pending"); }
    for (const { normalizedPath, error } of failed) { this.set(normalizedPath, "pending", error); }
  }
}
