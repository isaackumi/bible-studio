import type { RoomNamespace } from "./rooms.ts";
import { localDeskUrl } from "./tv.ts";

type Source = { id: string; name: string; url: string };
type Pending = Source & { expires: number };
type SharedTv = { invite: string; viewer: string; live: Source; pending?: Pending };
type Storage = { get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void> };

const HOLD_MS = 20_000;

function token(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  } });
}

function deskUrl(value: unknown): string | null {
  const address = localDeskUrl(value);
  if (!address || new URL(address).port !== "17891") return null;
  const url = new URL("/", address);
  url.searchParams.set("lan", "1");
  return url.href;
}

function source(input: Record<string, unknown>): Source | null {
  const url = deskUrl(input.url);
  if (!url) return null;
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  return { id: token(16), name: name || "Church Studio", url };
}

/** This runs in a separate named room object for each TV. */
export async function sharedTvAction(storage: Storage, action: string, input: Record<string, unknown>) {
  const state = await storage.get<SharedTv>("shared-tv");
  if (action === "create") {
    if (state) return json(409, { error: "This TV code is already in use." });
    const live = source(input);
    if (!live) return json(400, { error: "Start Wi-Fi output on this computer first." });
    const room: SharedTv = { invite: token(16), viewer: token(16), live };
    await storage.put("shared-tv", room);
    return json(200, { invite: room.invite, live });
  }
  if (!state) return json(404, { error: "Shared TV not found." });
  const pending = state.pending && state.pending.expires > Date.now() ? state.pending : undefined;
  if (action === "open") {
    const url = new URL((pending ?? state.live).url);
    url.searchParams.set("sharedTv", String(input.code));
    url.hash = state.viewer;
    return new Response(null, { status: 302, headers: { location: url.href, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
  const viewing = action === "receiver" || action === "ready";
  if (viewing ? input.viewer !== state.viewer : input.invite !== state.invite) {
    return json(403, { error: "The pairing code is incorrect." });
  }
  if (action === "address") {
    const liveMatch = input.id === state.live.id;
    const pendingMatch = pending && input.id === pending.id;
    if (!liveMatch && !pendingMatch) return json(409, { error: "This computer is no longer presenting." });
    const url = deskUrl(input.url);
    if (!url) return json(400, { error: "Start Wi-Fi output on this computer first." });
    const live = liveMatch ? { ...state.live, url } : state.live;
    const updated = pendingMatch ? { ...pending, url } : pending;
    if (live.url !== state.live.url || updated?.url !== pending?.url) {
      await storage.put("shared-tv", { ...state, live, pending: updated });
    }
    return json(200, { live, pending: updated });
  }
  if (action === "take") {
    const next = source(input);
    if (!next) return json(400, { error: "Start Wi-Fi output on this computer first." });
    if (next.url === state.live.url) {
      // The existing feed already gets Program. A new take from it supersedes a pending switch.
      const live = { ...state.live, name: next.name };
      if (pending || live.name !== state.live.name) await storage.put("shared-tv", { ...state, live, pending: undefined });
      return json(200, { id: live.id, live });
    }
    if (next.url === pending?.url) return json(200, { id: pending.id, live: state.live, pending });
    const handoff = { ...next, expires: Date.now() + HOLD_MS };
    await storage.put("shared-tv", { ...state, pending: handoff });
    return json(200, { id: next.id, live: state.live, pending: handoff });
  }
  if (action === "ready") {
    if (!pending || input.id !== pending.id) return json(409, { error: "This handoff expired or was replaced." });
    const { id, name, url } = pending;
    const live = { id, name, url };
    await storage.put("shared-tv", { ...state, live, pending: undefined });
    return json(200, { live });
  }
  if (action === "status" || action === "receiver") return json(200, { live: state.live, pending });
  return json(404, { error: "Not found." });
}

export async function handleSharedTv(
  request: Request,
  rooms: RoomNamespace | undefined,
  origin: string,
  limit?: (key: string) => Promise<boolean>,
) {
  const path = new URL(request.url).pathname;
  const api = path.match(/^\/v1\/shared-tv(?:\/([0-9A-F]{8})\/(status|take|receiver|ready|address))?$/i);
  const page = path.match(/^\/shared-tv\/([0-9A-F]{8})$/i);
  if (!api && !page) return null;
  if (api && request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  } });
  if (!rooms) return json(503, { error: "Shared TVs are unavailable." });
  // Pass the bookmark's redirect back to the TV so it can reach the desk on its own network.
  const run = (code: string, action: string, input: unknown) => rooms.get(rooms.idFromName(`shared-tv:${code}`)).fetch(
    `https://room/shared-tv/${action}`, { method: "POST", body: JSON.stringify(input), redirect: "manual" },
  );
  if (page && request.method === "GET") {
    const code = page[1]!.toUpperCase();
    return run(code, "open", { code });
  }
  if (!api || request.method !== "POST") return json(405, { error: "Method not allowed." });
  const raw = await request.text();
  if (raw.length > 2048) return json(413, { error: "Request is too large." });
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error();
  } catch {
    return json(400, { error: "Send JSON." });
  }
  if (api[1]) {
    const code = api[1].toUpperCase();
    return run(code, api[2]!.toLowerCase(), input);
  }
  const address = request.headers.get("cf-connecting-ip");
  if (address && limit && !(await limit(`shared-tv-create:${address}`))) return json(429, { error: "Wait a minute before setting up another TV." });
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = token(4);
    const response = await run(code, "create", input);
    if (response.status === 409) continue;
    if (!response.ok) return response;
    const result = await response.json() as { invite: string; live: Source };
    return json(200, { ...result, code, url: `${origin}/shared-tv/${code}` });
  }
  return json(503, { error: "Could not set up the TV. Try again." });
}
