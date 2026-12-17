// Builds a web link to a file in its repository's host (GitHub, GitLab, Bitbucket, Azure DevOps)
// from a git remote URL. Loaded by the Orca worker as well as the extension: no `vscode` import here.

/**
 * Normalize a Git remote URL to a plain HTTPS URL without credentials or .git suffix.
 *
 * Handles:
 * - SCP-style SSH:        git@github.com:user/repo.git
 * - SSH scheme:           ssh://git@github.com/user/repo.git
 * - HTTPS with creds:     https://token@github.com/user/repo.git
 * - Azure DevOps SSH:     git@ssh.dev.azure.com:v3/org/project/repo
 * - Legacy visualstudio:  https://org.visualstudio.com/project/_git/repo
 */
export function normalizeRemoteUrl(raw: string): string {
  let url = raw.trim().replace(/\r?\n$/, "");

  // Azure DevOps special SSH: git@ssh.dev.azure.com:v3/org/project/repo
  const adoSshMatch = url.match(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/);
  if (adoSshMatch) {
    const [, org, project, repo] = adoSshMatch;
    return `https://dev.azure.com/${org}/${project}/_git/${repo.replace(/\.git$/, "")}`;
  }

  // SCP-style SSH: git@host:path
  const scpMatch = url.match(/^git@([^:]+):(.+)$/);
  if (scpMatch) {
    const [, host, repoPath] = scpMatch;
    url = `https://${host}/${repoPath}`;
  }

  // ssh:// scheme → https://
  if (url.startsWith("ssh://")) {
    url = url.replace(/^ssh:\/\/(?:git@)?/, "https://");
  }

  // Strip user@ credentials from HTTPS URL (e.g. https://user@host or https://user:token@host)
  url = url.replace(/^(https?:\/\/)[^@]+@/, "$1");

  // Legacy Azure DevOps: https://org.visualstudio.com/project/_git/repo
  const vstsMatch = url.match(/^https:\/\/([^.]+)\.visualstudio\.com\/(.*)$/);
  if (vstsMatch) {
    const [, org, rest] = vstsMatch;
    url = `https://dev.azure.com/${org}/${rest}`;
  }

  // Strip trailing .git
  url = url.replace(/\.git$/, "");

  // Strip trailing slash
  url = url.replace(/\/$/, "");

  return url;
}

export type HostKind = "github" | "gitlab" | "bitbucket" | "azuredevops" | "unknown";

/** Identify the type of git host from a normalized HTTPS URL. */
export function detectHostKind(normalizedUrl: string): HostKind {
  if (/github\.com/i.test(normalizedUrl)) {
    return "github";
  }
  if (/gitlab\.com|\/\/gitlab\./i.test(normalizedUrl)) {
    return "gitlab";
  }
  if (/bitbucket\.org/i.test(normalizedUrl)) {
    return "bitbucket";
  }
  if (/dev\.azure\.com|visualstudio\.com/i.test(normalizedUrl)) {
    return "azuredevops";
  }
  return "unknown";
}

/**
 * Build a browser URL for a specific file or directory in a remote repository.
 *
 * @param normalizedRemoteUrl  Canonical HTTPS URL (no .git, no credentials)
 * @param branch               Branch name
 * @param filePathInRepo       Forward-slash path relative to repo root (empty string = repo root)
 * @param isDirectory          Whether the path is a directory
 * @returns Browser URL, or undefined if host is unrecognised
 */
export function buildRemoteFileUrl(
  normalizedRemoteUrl: string,
  branch: string,
  filePathInRepo: string,
  isDirectory: boolean,
): string | undefined {
  const kind = detectHostKind(normalizedRemoteUrl);
  const encodedBranch = encodeURIComponent(branch);
  // Keep path segments intact but encode individual components
  const encodedPath = filePathInRepo
    .split("/")
    .map(seg => encodeURIComponent(seg))
    .join("/");

  switch (kind) {
    case "github": {
      if (!filePathInRepo) {
        // Repo root
        return normalizedRemoteUrl;
      }
      const treeOrBlob = isDirectory ? "tree" : "blob";
      return `${normalizedRemoteUrl}/${treeOrBlob}/${encodedBranch}/${encodedPath}`;
    }
    case "gitlab": {
      if (!filePathInRepo) {
        return normalizedRemoteUrl;
      }
      const treeOrBlob = isDirectory ? "tree" : "blob";
      return `${normalizedRemoteUrl}/-/${treeOrBlob}/${encodedBranch}/${encodedPath}`;
    }
    case "bitbucket": {
      if (!filePathInRepo) {
        return `${normalizedRemoteUrl}/src/${encodedBranch}/`;
      }
      const trailingSlash = isDirectory ? "/" : "";
      return `${normalizedRemoteUrl}/src/${encodedBranch}/${encodedPath}${trailingSlash}`;
    }
    case "azuredevops": {
      // Azure DevOps uses query params; no separate tree/blob concept
      const filePath = filePathInRepo ? `/${encodedPath}` : "/";
      return `${normalizedRemoteUrl}?path=${filePath}&version=GB${encodedBranch}`;
    }
    case "unknown":
      return undefined;
  }
}
