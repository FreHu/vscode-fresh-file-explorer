import * as assert from "assert";

import { AgentMediaHub } from "../agent-sessions/agentMediaHub";
import { AgentMediaService } from "../agent-sessions/agentMediaService";

/** Records each scan; resolves only when the test lets it, so requests can pile up meanwhile. */
function fakeMedia() {
  const calls: { roots: string[]; changed: string[] | undefined }[] = [];
  let release: () => void = () => {};
  const media = {
    sources: [],
    refresh: (roots: readonly string[], changed?: ReadonlySet<string>) => {
      calls.push({ roots: [...roots].sort(), changed: changed ? [...changed].sort() : undefined });
      return new Promise<boolean>(resolve => { release = () => resolve(true); });
    },
  } as unknown as AgentMediaService;
  return { media, calls, release: () => release() };
}

suite("AgentMediaHub: one scan for every view", () => {
  test("scans the union of both views' checkouts once, and merges requests made during a scan", async () => {
    const { media, calls, release } = fakeMedia();
    const hub = new AgentMediaHub(media);
    let freshChanges = 0;
    let compareChanges = 0;
    hub.register({ roots: () => ["D:/ws/api", "D:/ws/ui"], onMediaChanged: () => freshChanges++ });
    hub.register({ roots: () => ["D:/ws/ui"], onMediaChanged: () => compareChanges++ });

    const first = hub.refresh();
    const second = hub.refresh(new Set(["a.jsonl"]));
    const third = hub.refresh(new Set(["b.jsonl"]));
    assert.strictEqual(second, third, "requests made during a scan share one follow-up scan");
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0], { roots: ["D:/ws/api", "D:/ws/ui"], changed: undefined });

    release();
    await first;
    await new Promise(r => setTimeout(r, 0));
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[1].changed, ["a.jsonl", "b.jsonl"]);
    release();
    await second;

    assert.strictEqual(calls.length, 2, "no third scan");
    assert.strictEqual(freshChanges, 2);
    assert.strictEqual(compareChanges, 2);
    hub.dispose();
  });

  test("a full-scan request during a scan makes the follow-up a full scan", async () => {
    const { media, calls, release } = fakeMedia();
    const hub = new AgentMediaHub(media);
    hub.register({ roots: () => ["D:/ws/api"], onMediaChanged: () => {} });
    const first = hub.refresh();
    const next = hub.refresh(new Set(["a.jsonl"]));
    void hub.refresh();
    release();
    await first;
    await new Promise(r => setTimeout(r, 0));
    assert.strictEqual(calls[1].changed, undefined);
    release();
    await next;
    hub.dispose();
  });
});
