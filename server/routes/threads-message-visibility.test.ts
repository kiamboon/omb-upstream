// GET /api/threads/:threadId/messages checks the viewer may see the conversation before it answers, the same check
// /goals already makes. The route gate answers 404 first on every live path; this is the handler's own check.
import { rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SEES_EVERYTHING, VisibleSet } from "../bot-visibility.ts";
import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { json, readBody } from "../harness/http.ts";
import { messagePages, pageSize } from "../host/message-pages.ts";
import { insertMessage } from "../message-db.ts";
import type { RequestAuth } from "../request-auth.ts";
import { Store, type Message } from "../store.ts";
import { dispatchRoutes } from "./table.ts";
import { createThreadRoutes, type ThreadRouteDeps } from "./threads.ts";

const selection: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };
const servers: Server[] = [];

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
});

async function serve(store: Store, visible: VisibleSet) {
  const deps = { store, defaultPage: 50, pageSize, ...messagePages(store), viewerFor: () => ({}), visibleTo: () => visible, workspaceAccess: () => null,
    desktopMutationToken: () => undefined, companionMutationToken: () => undefined, cliOwnerToken: () => undefined } as unknown as ThreadRouteDeps;
  const routes = [createThreadRoutes(deps)];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const auth = { kind: "loopback", scopes: ["admin"] } as RequestAuth;
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
    if (!handled) json(res, 404, { from: "inline routes" });
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (path: string) => {
    const res = await fetch(`${base}${path}`);
    return { status: res.status, body: await res.json() as { messages?: Message[]; error?: string } };
  };
}

describe("GET /api/threads/:threadId/messages", () => {
  it("hides a private conversation from another member and a team admin", async () => {
    const store = new Store(() => selection);
    const { threadId } = store.createBot({ name: "Alice's own" }, { seedMessages: false });
    const line: Message = { id: "m1", at: 1_700_000_000_000, role: "user", kind: "text", text: "Private note", parentId: null } as Message;
    insertMessage(threadId, line);
    const audience = { of: (id: string) => id === threadId ? "member:alice" as const : undefined, person: "alice" };

    const alice = new VisibleSet(store.bots, store.groups, { kind: "member", email: "alice@example.invalid" }, undefined, audience);
    const aliceGet = await serve(store, alice);
    expect((await aliceGet(`/api/threads/${threadId}/messages`)).body.messages).toEqual([line]);

    for (const kind of ["member", "all"] as const) {
      const bob = new VisibleSet(store.bots, store.groups, { kind, email: "bob@example.invalid" }, undefined, { ...audience, person: "bob" });
      const get = await serve(store, bob);
      const expected = { status: 404, body: { error: "no such conversation" } };
      expect(await get(`/api/threads/${threadId}/messages?limit=0`), kind).toEqual(expected);
      expect(await get(`/api/threads/${threadId}/messages?limit=1&before=m1`), kind).toEqual(expected);
      expect(await get(`/api/threads/${threadId}/messages?around=m1&limit=1`), kind).toEqual(expected);
      expect(await get("/api/threads/missing-thread/messages"), kind).toEqual(expected);
    }
  });

  it("still answers a viewer who sees everything", async () => {
    const store = new Store(() => selection);
    const { threadId } = store.createBot({ name: "Open" }, { seedMessages: false });
    const get = await serve(store, new VisibleSet(store.bots, store.groups, SEES_EVERYTHING));
    expect((await get(`/api/threads/${threadId}/messages`)).status).toBe(200);
  });
});
