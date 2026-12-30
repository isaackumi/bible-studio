import { afterEach, expect, it, vi } from "vitest";
import { memoryRooms, type RoomNamespace } from "./rooms.ts";
import { handleSharedTv } from "./shared-tv.ts";

const origin = "https://example.test";
const source = (name: string, host: number) => ({ name, url: `http://192.168.1.${host}:17891/?lan=1` });

afterEach(() => vi.useRealTimers());

it("keeps the original presenter until the TV confirms the current takeover", async () => {
  const backing = memoryRooms();
  const rooms: RoomNamespace = {
    idFromName: backing.idFromName,
    get(id) {
      const room = backing.get(id);
      return {
        async fetch(input, init) {
          const request = new Request(input, init);
          const response = await room.fetch(request);
          const location = response.headers.get("location");
          // A Cloudflare stub can follow a redirect into another request on the same object.
          return location && request.redirect === "follow" ? room.fetch(location) : response;
        },
      };
    },
  };
  const request = async (path: string, body?: object) => {
    const result = await handleSharedTv(new Request(origin + path, body ? { method: "POST", body: JSON.stringify(body) } : undefined), rooms, origin);
    if (!result) throw new Error("Unmatched route");
    return result;
  };
  const setup = await (await request("/v1/shared-tv", source("PC A", 2))).json();
  const path = `/v1/shared-tv/${setup.code}`;
  const pair = { invite: setup.invite };
  const opened = await request(`/shared-tv/${setup.code}`);
  expect(opened.status).toBe(302);
  const viewer = { viewer: new URL(opened.headers.get("location")!).hash.slice(1) };
  const status = async () => (await request(`${path}/status`, pair)).json();
  const take = async (name: string, host: number) => (await request(`${path}/take`, { ...pair, ...source(name, host) })).json();
  expect(opened.headers.get("location")).toContain("192.168.1.2");
  expect((await status()).live.name).toBe("PC A");
  expect((await request(`${path}/take`, source("Unpaired PC", 3))).status).toBe(403);

  const b = await take("PC B", 3);
  const c = await take("PC C", 4);
  expect((await take("PC C", 4)).id).toBe(c.id);
  expect(await status()).toMatchObject({ live: { name: "PC A" }, pending: { name: "PC C" } });
  expect((await request(`${path}/ready`, { ...viewer, id: b.id })).status).toBe(409);
  expect((await request(`${path}/ready`, { ...pair, id: c.id })).status).toBe(403);
  expect((await request(`${path}/ready`, { ...viewer, id: c.id })).status).toBe(200);
  expect(await status()).toMatchObject({ live: { name: "PC C" } });
  expect((await request(`/shared-tv/${setup.code}`)).headers.get("location")).toContain("192.168.1.4");
  expect((await take("PC C", 4)).id).toBe(c.id);
  expect((await status()).pending).toBeUndefined();

  const next = await take("PC B", 3);
  expect((await take("PC C", 4)).id).toBe(c.id);
  expect((await status()).pending).toBeUndefined();
  expect((await request(`${path}/ready`, { ...viewer, id: next.id })).status).toBe(409);

  vi.useFakeTimers();
  const d = await take("PC D", 5);
  vi.advanceTimersByTime(21_000);
  expect((await request(`${path}/ready`, { ...viewer, id: d.id })).status).toBe(409);
  expect(await status()).toMatchObject({ live: { name: "PC C" } });
});

it("updates the bookmarked address and an open receiver without canceling a handoff", async () => {
  const rooms = memoryRooms();
  const request = async (path: string, body?: object) => (await handleSharedTv(
    new Request(origin + path, body ? { method: "POST", body: JSON.stringify(body) } : undefined), rooms, origin,
  ))!;
  const setup = await (await request("/v1/shared-tv", source("Desk", 44))).json();
  const path = `/v1/shared-tv/${setup.code}`;
  const bookmark = `/shared-tv/${setup.code}`;
  const viewer = new URL((await request(bookmark)).headers.get("location")!).hash.slice(1);
  const address = (id: string, host: number, invite = setup.invite) => request(`${path}/address`, { invite, id, url: source("Desk", host).url });

  expect((await address(setup.live.id, 45, "wrong")).status).toBe(403);
  expect((await address("previous-presenter", 45)).status).toBe(409);
  expect((await address(setup.live.id, 45)).status).toBe(200);
  expect((await request(bookmark)).headers.get("location")).toContain("192.168.1.45");
  expect(await (await request(`${path}/receiver`, { viewer })).json()).toMatchObject({
    live: { id: setup.live.id, name: "Desk", url: source("Desk", 45).url },
  });

  const next = await (await request(`${path}/take`, { invite: setup.invite, ...source("Second desk", 22) })).json();
  expect(await (await address(setup.live.id, 46)).json()).toMatchObject({ pending: { id: next.id } });
  expect(await (await address(next.id, 23)).json()).toMatchObject({ pending: { id: next.id, url: source("Second desk", 23).url } });
  expect((await request(`${path}/ready`, { viewer, id: next.id })).status).toBe(200);
  expect((await address(setup.live.id, 47)).status).toBe(409);
});
