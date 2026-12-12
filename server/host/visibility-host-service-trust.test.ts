// F6-F9 fix 1: a session-less loopback caller under service trust (a shared server, where every bot's shell is a
// loopback caller too) reads as a member, not as the machine's owner. Owner trust is unchanged.
import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import type { RequestAuth } from "../request-auth.ts";
import { Store } from "../store.ts";
import { createVisibilityHost } from "./visibility-host.ts";

const selection: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };

const serviceAuth = { kind: "loopback", scopes: ["client"], trust: "service" } as RequestAuth;
const ownerAuth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;

let store: Store;
let host: ReturnType<typeof createVisibilityHost>;

const hostFor = (team: boolean) => createVisibilityHost({
  store: () => store,
  routines: () => null,
  team,
  audiencesFor: () => undefined,
  threadsReferencing: () => [],
});

beforeEach(() => {
  rmSync(DATA_DIR, { recursive: true, force: true });
  store = new Store(() => selection);
  host = hostFor(false);
});

afterEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));

describe("service-trust loopback visibility", () => {
  it("reads as a member, so an admins-only bot is out of its reach", () => {
    const open = store.createBot({ name: "Open", visibility: "everyone" }, { seedMessages: false });
    const restricted = store.createBot({ name: "Restricted", visibility: "admins" }, { seedMessages: false });

    expect(host.viewerFor(serviceAuth)).toEqual({ kind: "member" });
    const service = host.visibleTo(host.viewerFor(serviceAuth));
    expect(service.member).toBe(true);
    expect(service.everything).toBe(false);
    expect(service.bot(open.id)).toBe(true);
    expect(service.bot(restricted.id)).toBe(false);
    expect(service.thread(restricted.threadId)).toBe(false);
  });

  it("stays the service it is on a Team Cloud, where it relays for a named person", () => {
    const restricted = store.createBot({ name: "Restricted", visibility: "admins" }, { seedMessages: false });
    const team = hostFor(true);

    expect(team.viewerFor(serviceAuth)).toEqual({ kind: "all" });
    expect(team.visibleTo(team.viewerFor(serviceAuth)).thread(restricted.threadId)).toBe(true);
  });

  it("leaves owner trust seeing everything, as before", () => {
    const restricted = store.createBot({ name: "Restricted", visibility: "admins" }, { seedMessages: false });

    expect(host.viewerFor(ownerAuth)).toEqual({ kind: "all" });
    const owner = host.visibleTo(host.viewerFor(ownerAuth));
    expect(owner.everything).toBe(true);
    expect(owner.bot(restricted.id)).toBe(true);
    expect(owner.thread(restricted.threadId)).toBe(true);
  });
});
