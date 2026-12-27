// Stands in for Orca's frame shell in a plain browser: window.orca answers each request from saved
// data, and the --orca-* colours approximate Orca's default dark theme. Shared by preview.mjs and
// listing.mjs; passed to Playwright's addInitScript, so it runs in every frame of the page.

/**
 * Installs window.orca in this frame. `data.answers` maps request names to answers (or
 * `name {input as JSON}` to the answer for that input alone); a File History
 * frame also gets `data.historyRequest` as its document. Runs inside the page, so it must be
 * self-contained.
 */
export function installStubOrca(data) {
  for (const [key, value] of Object.entries(data.storage ?? {})) localStorage.setItem(`ffe.${key}`, value);
  document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.classList.add("dark");
    const style = document.createElement("style");
    style.textContent = `:root {
      --orca-background: #0a0a0a; --orca-foreground: #e5e5e5; --orca-card: #171717;
      --orca-muted: #262626; --orca-muted-foreground: #a3a3a3; --orca-accent: #262626;
      --orca-border: #262626; --orca-input: #333333; --orca-ring: #737373;
      --orca-secondary: #262626; --orca-secondary-foreground: #e5e5e5;
      --orca-primary: #e5e5e5; --orca-primary-foreground: #171717;
      --orca-font-sans: "Segoe UI", system-ui, sans-serif; --orca-font-mono: Consolas, monospace;
    }`;
    document.head.prepend(style);
  });
  const disposable = { dispose() {} };
  window.orca = {
    plugin: {
      // An answer keyed `name input-as-JSON` answers that input only; a bare `name` answers any.
      // Answers the paged requests (paging.ts) as the worker does: JSON text, here in one part.
      request: async (name, input) => {
        if (name === "commit.lines" && data.commitLines) return { lines: input.files.map(f => data.commitLines[[input.repo, f.commit, f.path].join("\0")] ?? null) };
        const exact = `${name} ${JSON.stringify(input ?? null)}`;
        const answer = data.answers[exact] !== undefined ? data.answers[exact] : data.answers[name];
        if (answer === undefined) throw new Error(`stub has no answer for ${name}`);
        return ["compare.load", "fresh.load", "history.load", "diff.load"].includes(name) ? { text: JSON.stringify(answer) } : answer;
      },
      on: () => disposable,
    },
    // Orca sends the current context to each new subscriber right away.
    on: (event, handler) => { if (event === "workspace.changed") setTimeout(() => handler({ context: {} }), 0); return disposable; },
    settings: { get: async () => data.settings ?? {}, onDidChange: () => disposable },
    host: {
      call: async method => {
        if (method === "editor.readTypography") return { cssFontFamily: "Consolas, 'Courier New', monospace", fontSize: 13, lineHeight: 20 };
        throw new Error(`stub has no host method ${method}`);
      },
    },
    // The diff page and File History each read their request file as the document.
    document: (() => {
      const request = location.pathname.endsWith("diff.html") ? data.diffRequest : data.historyRequest;
      if (!request) return undefined;
      const doc = { version: 1, readOnly: true, content: { kind: "text", text: JSON.stringify(request) } };
      return { get: async () => doc, onDidChange: handler => { setTimeout(() => handler(doc), 0); return disposable; } };
    })(),
  };
}
