import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { presentText } from "../domain/present";
import { session } from "./session.svelte";
import { sharedTv } from "./shared-tv.svelte";
import { wifiDisplay } from "./wifi-display.svelte";

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tauri-apps/api/core")>(),
  invoke: vi.fn(),
}));

vi.mock("../platform/runtime", async (importOriginal) => ({
  ...await importOriginal<typeof import("../platform/runtime")>(),
  isDesktop: () => true,
}));

afterEach(async () => {
  await wifiDisplay.stop();
  sharedTv.leave();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("starts the paired PC's feed with the staged Program before requesting the TV", async () => {
  const address = "http://192.168.1.3:17891/?lan=1";
  const live = { id: "first", name: "PC A", url: "http://192.168.1.2:17891/?lan=1" };
  const pending = { id: "next", name: "PC B", url: address };
  let finishWrite!: () => void;
  const frameWritten = new Promise<void>((resolve) => { finishWrite = resolve; });
  let finishLocal!: () => void;
  const localPublished = new Promise<void>((resolve) => { finishLocal = resolve; });
  let holdLocalOutput = false;
  let stagedFrame = "";
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "publish_program" && holdLocalOutput) await localPublished;
    if (command === "start_remote_lan" || command === "remote_lan_status") return { listening: true, url: address };
    if (command === "lan_screen" && args && "frame" in args && args.frame) {
      stagedFrame = String(args.frame);
      await frameWritten;
    }
  });
  const take = vi.fn(() => Response.json({ id: pending.id, live, pending }));
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (url.endsWith("/status")) return Response.json({ live });
    if (url.endsWith("/take")) return take();
    return Response.json({ error: "Unexpected route" }, { status: 404 });
  }));

  await sharedTv.join(`0000000A-${"A".repeat(32)}`);
  expect(sharedTv.live?.id).toBe(live.id);
  expect(wifiDisplay.on).toBe(false);
  await session.run("take");
  const theme = session.theme();
  session.previewModel(presentText({ theme, layout: "title", heading: "Earlier Program", body: "" }), "earlier");
  await session.take();
  expect(take).not.toHaveBeenCalled();

  session.previewModel(presentText({ theme, layout: "title", heading: "New Program", body: "" }), "new");
  holdLocalOutput = true;
  const goingLive = session.run("take");
  try {
    await vi.waitFor(() => expect(stagedFrame).toContain("New Program"));
    expect(take).not.toHaveBeenCalled();
    finishWrite();
    await vi.waitFor(() => expect(take).toHaveBeenCalledOnce());
  } finally {
    finishWrite();
    finishLocal();
    await goingLive;
  }

  expect(take).toHaveBeenCalledOnce();
  expect(sharedTv.requested).toBe(pending.id);
  expect(sharedTv.live?.id).toBe(live.id);
});

it("refreshes both bookmarks after a Wi-Fi address changes and retries failed registration", async () => {
  vi.useFakeTimers();
  const storage = new Map<string, string>([["cs-tv-link", JSON.stringify({ code: "ABCDEF", secret: "fixture" })]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  let address = "http://192.168.1.44:17891/?lan=1";
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "start_remote_lan" || command === "remote_lan_status") return { listening: true, url: address };
  });
  const registered = () => Response.json({ code: "ABCDEF", secret: "fixture" });
  const register = vi.fn((_body: object) => registered())
    .mockImplementationOnce(registered)
    .mockImplementationOnce(() => Response.json({ error: "Offline" }, { status: 503 }));
  const readdress = vi.fn((body: { invite: string; id: string; url: string }) => Response.json({ live: { id: body.id, name: "Desk", url: body.url } }));
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/v1/tv")) return register(body);
    if (url.endsWith("/address")) return readdress(body);
    if (url.endsWith("/v1/shared-tv")) return Response.json({
      code: "0000000A", invite: "pairing-fixture", url: "https://example.test/shared-tv/0000000A",
      live: { id: "our-source", name: "Desk", url: address },
    });
    return Response.json({ error: "Unexpected route" }, { status: 404 });
  }));

  await sharedTv.create("Desk");
  await vi.advanceTimersByTimeAsync(0);
  expect(register).toHaveBeenCalledWith({ code: "ABCDEF", secret: "fixture", url: address });
  expect(readdress).not.toHaveBeenCalled();
  address = "http://192.168.1.45:17891/?lan=1";
  await vi.advanceTimersByTimeAsync(10_000);
  expect(wifiDisplay.url).toBe(address);
  expect(readdress).toHaveBeenCalledExactlyOnceWith({ invite: "pairing-fixture", id: "our-source", url: address });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(register).toHaveBeenCalledTimes(3);
  expect(register).toHaveBeenLastCalledWith({ code: "ABCDEF", secret: "fixture", url: address });
  expect(readdress).toHaveBeenCalledOnce();
});
