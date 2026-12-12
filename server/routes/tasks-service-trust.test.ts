// F6-F9 fix 4a: POST /api/bots/:botId/tasks refuses a session-less caller under service trust (a shared server, where
// every bot's own shell is a loopback caller too) and creates nothing. The machine's owner over owner-trust loopback,
// which is the desktop app and a headless server's own operator, is unchanged.
import { mkdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { Store } from "../store.ts";
import { dispatchRoutes } from "./table.ts";
import { createTaskRoutes, type TaskRouteDeps } from "./tasks.ts";

const selection: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };
const servers: Server[] = [];

const SERVICE = { kind: "loopback", scopes: ["client"], trust: "service" } as RequestAuth;
const OWNER = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;

beforeEach(() => {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
});

async function serve(store: Store, auth: RequestAuth): Promise<(path: string, body: unknown) => Promise<{ status: number; body: any }>> {
  const deps = {
    store,
    cloudHome: false,
    desktopManaged: true,
    hostedWorkspace: false,
    hostedFullAccessRefusal: "Forbidden",
    hostedModels: null,
    cloudThreadRefusal: () => null,
    cloudOwnerSession: () => true,
    newThreadStart: () => ({}),
    threadStarters: { set: () => {} },
    phoneSecretSubmissions: { hasBot: () => false },
    actorKey: () => "actor",
    threadBusy: () => false,
    sharedWorkspaceFullAccessEnabled: () => false,
    wireTask: (task: unknown) => task,
    publicBot: (bot: unknown) => bot,
  } as unknown as TaskRouteDeps;
  const routes = [createTaskRoutes(deps)];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { error: "no such route" });
    } catch (error) {
      json(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (path: string, body: unknown) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
}

describe("POST /api/bots/:botId/tasks under loopback trust", () => {
  it("refuses a session-less service-trust caller and creates no conversation", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Serviced" }, { seedMessages: false });
    const before = store.tasks(bot.id).length;

    const post = await serve(store, SERVICE);
    const refused = await post(`/api/bots/${bot.id}/tasks`, { title: "Slack job" });

    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(store.tasks(bot.id)).toHaveLength(before);
  });

  it("still lets the machine's owner over loopback open one", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Owned" }, { seedMessages: false });
    const before = store.tasks(bot.id).length;

    const post = await serve(store, OWNER);
    const made = await post(`/api/bots/${bot.id}/tasks`, { title: "Owner's own" });

    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(store.tasks(bot.id)).toHaveLength(before + 1);
  });
});
