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
    if (command === "start_remote_lan") return { listening: true, url: address };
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
