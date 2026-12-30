<script lang="ts">
  import { onMount, tick } from "svelte";
  import { SERVER_URL, SITE_URL } from "../domain/billing";
  import { cleanAspect } from "../display/shape";
  import { emptyModel, defaultTheme } from "../domain/theme";
  import type { PresentationModel } from "../domain/types";
  import Screen from "./Screen.svelte";
  import { screenShows, type ScreenOutput } from "../display/screens";
  import { say } from "../domain/game-screen";
  import { t } from "../i18n/core";

  // A phone, tablet or TV browser used as a display (/d/CODE): it shows what the church's screen
  // shows, as the church's Church Studio shares it over the internet. A tap goes full screen;
  // the device stays awake while it shows. A Wi-Fi TV can also opt in to game sound.
  // `lan`: opened from the church computer itself over the church Wi-Fi (/?lan=1), no internet needed.
  // `screen`: one of the church's screens (Settings › Screens) that is this TV: it shows what that
  // screen's job lets through (only verses, songs between, …) instead of everything.
  let { code, lan = false, screen = "" }: { code: string; lan?: boolean; screen?: string } = $props();
  let kept: PresentationModel | null = null;
  /** The church's TV link this page came by (?via=CODE), and when the computer last answered. */
  const via = typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("via") ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 6);
  let lastSeen = Date.now();

  let model = $state<PresentationModel>(emptyModel(defaultTheme()));
  let aspect = $state(16 / 9);
  let status = $state<"waiting" | "showing" | "ended">("waiting");
  /** The computer has not answered for a while. The picture stays up meanwhile: a dropped beat of
   * Wi-Fi must never blank the church's screen. */
  let offline = $state(false);
  /** The server answers, but the church computer has not sent anything (nor said it is still
   * sharing) for a while: it may have stopped. The picture stays up, with a small word. */
  let silent = $state(false);
  let church = $state("");
  let width = $state(0);
  let height = $state(0);
  let idle = $state(false);
  let frameElement = $state<HTMLDivElement>();
  let roomSendsGameSound = $state(false);
  let gameFeedFresh = $state(false);
  let gameSoundEnabled = $state(false);
  let audioPlayer = $state<{ enable: () => Promise<boolean> }>();
  const gameSound = $derived(lan && roomSendsGameSound && gameFeedFresh && status === "showing" && !silent && model.game?.sounds ? model.game : null);

  /** The largest box of the screen's shape that fits this device. */
  const box = $derived.by(() => {
    if (!width || !height) return { w: 0, h: 0 };
    return width / height > aspect ? { w: height * aspect, h: height } : { w: width, h: width / aspect };
  });

  /** The church computer says it is still sharing every ten seconds: three missed, and the TV says so. */
  const QUIET_MS = 30_000;

  onMount(() => {
    const params = new URLSearchParams(location.search);
    const frameId = params.get("sharedFrame");
    const parentOrigin = params.get("parentOrigin");
    const signalReady = () => {
      if (!frameId || !parentOrigin || window.parent === window || status !== "showing" || offline || silent) return;
      void tick().then(() => {
        if (!frameElement) return;
        const images = Array.from(frameElement.querySelectorAll("img"));
        const videos = Array.from(frameElement.querySelectorAll("video"));
        if (images.some((image) => !image.complete || !image.naturalWidth) || videos.some((video) => video.readyState < 2)) return;
        window.parent.postMessage({ sharedTvReady: frameId }, parentOrigin);
      });
    };
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gameFeedTimer: ReturnType<typeof setTimeout> | undefined;
    let lock: { release(): Promise<void> } | null = null;
    let stopped = false;
    /** Asks in a row that went unanswered: the wait grows after each (to 5 s), so a TV whose
     * computer is off does not hammer the network, and comes back within seconds when it is on. */
    let misses = 0;

    const keepAwake = async () => {
      try {
        lock = (await (navigator as Navigator & { wakeLock?: { request(kind: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen")) ?? null;
      } catch {
        lock = null;
      }
    };

    const ask = async () => {
      if (stopped) return;
      const connection = lan && via ? new AbortController() : null;
      const deadline = connection ? setTimeout(() => connection.abort(), 5000) : undefined;
      try {
        const response = await fetch(lan ? `/display/screen?after=${revision}` : `${SERVER_URL}/v1/rooms/${code}/screen?after=${revision}`, { cache: "no-store", signal: connection?.signal });
        if (response.status === 404) {
          status = "ended";
          offline = false;
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        lastSeen = Date.now();
        misses = 0;
        offline = false;
        if (lan && !document.hidden) {
          gameFeedFresh = true;
          clearTimeout(gameFeedTimer);
          // A disconnected TV goes quiet before the desk falls back to room sound.
          gameFeedTimer = setTimeout(() => (gameFeedFresh = false), 8000);
        }
        // How long since the computer was last heard from: on a "nothing new" answer in a header,
        // on a new screen in the answer itself. Absent from an older server: then nothing is said.
        const quiet = (age: unknown) => (silent = typeof age === "number" && Number.isFinite(age) && age > QUIET_MS);
        if (response.status === 204) quiet(response.headers.get("x-screen-age") === null ? null : Number(response.headers.get("x-screen-age")));
        if (response.status === 200) {
          const data = (await response.json()) as { on: boolean; revision: number; frame?: string; name: string; age?: number };
          quiet(data.on ? data.age : null);
          revision = data.revision;
          church = data.name;
          if (data.on && data.frame) {
            const frame = JSON.parse(data.frame) as { model: PresentationModel; aspect: number; screens?: Array<Pick<ScreenOutput, "id" | "role" | "also" | "between">>; gameSound?: boolean };
            const job = screen ? frame.screens?.find((entry) => entry.id === screen) : undefined;
            if (job) {
              const next = screenShows(job, frame.model, kept);
              kept = next.last;
              model = next.show ?? emptyModel(frame.model.theme);
            } else model = frame.model;
            roomSendsGameSound = frame.gameSound === true;
            aspect = cleanAspect(frame.aspect);
            if (status !== "showing") void keepAwake();
            status = "showing";
          } else status = "waiting";
        }
      } catch {
        if (stopped) return;
        misses += 1;
        // Short drops pass unseen; past ten seconds, say so (a small mark, the picture stays).
        offline = Date.now() - lastSeen > 10_000;
        // Came by the church's TV link and the computer has gone quiet a while (its Wi-Fi address
        // changed): back through the link, which knows where it is now.
        if (lan && via && Date.now() - lastSeen > 20_000) {
          window.location.replace(`${SITE_URL}/tv/${via}${screen ? `?screen=${screen}` : ""}`);
          return;
        }
      } finally {
        clearTimeout(deadline);
      }
      signalReady();
      // Once a second while the page is in view; slower when it is not, or while the computer is quiet.
      const quiet = misses ? Math.min(5000, 1000 * 2 ** (misses - 1)) * (0.8 + Math.random() * 0.4) : 1000;
      timer = setTimeout(ask, document.hidden ? Math.max(5000, quiet) : quiet);
    };
    void ask();

    const visible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        misses = 0;
        void ask();
        if (status === "showing") void keepAwake();
      } else {
        gameFeedFresh = false;
      }
    };
    document.addEventListener("visibilitychange", visible);

    // The pointer hides when still, so a TV shows nothing but the screen.
    let still: ReturnType<typeof setTimeout> | undefined;
    const moved = () => {
      idle = false;
      clearTimeout(still);
      still = setTimeout(() => (idle = true), 2500);
    };
    window.addEventListener("pointermove", moved);
    moved();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(gameFeedTimer);
      clearTimeout(still);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pointermove", moved);
      void lock?.release().catch(() => {});
    };
  });

  function fullScreen() {
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  async function enableGameSound(event: MouseEvent) {
    event.stopPropagation();
    gameSoundEnabled = await audioPlayer?.enable() === true;
  }
</script>

<svelte:head><title>{church ? `${church} · ` : ""}Church Studio</title></svelte:head>

{#if gameSound || gameSoundEnabled}
  {#await import("./game/GameAudio.svelte") then { default: GameAudio }}
    <GameAudio bind:this={audioPlayer} data={gameSoundEnabled ? gameSound : null} />
  {/await}
{/if}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="receiver" role="presentation" class:idle bind:clientWidth={width} bind:clientHeight={height} onclick={fullScreen}>
  {#if status === "showing"}
    <div class="screen" bind:this={frameElement} style:width="{box.w}px" style:height="{box.h}px">
      <Screen {model} {aspect} />
    </div>
    {#if gameSound && !gameSoundEnabled && audioPlayer}
      <button type="button" class="enable-sound" onclick={enableGameSound}>{say(gameSound, "Enable game sound")}</button>
    {/if}
    {#if offline}
      <p class="drop" role="status">Reconnecting…</p>
    {:else if silent}
      <p class="drop" role="status">{t("The church computer is not sending")}</p>
    {/if}

  {:else}
    <div class="wait">
      <svg class="mark" viewBox="0 0 256 256" width="64" height="64" aria-hidden="true"><path d="M52 32H108A8 8 0 0 1 116 40V80A8 8 0 0 1 108 88H40A8 8 0 0 1 32 80V52A20 20 0 0 1 52 32Z" fill="#f5f5f5" /><path d="M148 32H204A20 20 0 0 1 224 52V80A8 8 0 0 1 216 88H148A8 8 0 0 1 140 80V40A8 8 0 0 1 148 32Z" fill="#fa4f00" /><path d="M40 112H108A8 8 0 0 1 116 120V216A8 8 0 0 1 108 224H52A20 20 0 0 1 32 204V120A8 8 0 0 1 40 112Z" fill="#f5f5f5" /><path d="M148 112H216A8 8 0 0 1 224 120V204A20 20 0 0 1 204 224H148A8 8 0 0 1 140 216V120A8 8 0 0 1 148 112Z" fill="#f5f5f5" /></svg>
      {#if status === "ended"}
        <h1>This screen has ended</h1>
        <p>The church is no longer sharing it.</p>
      {:else if offline}
        <h1>Reconnecting…</h1>
        <p>{lan ? "Check that this device is on the church Wi-Fi and Church Studio is open." : "Check this device's internet connection."}</p>
      {:else if lan}
        <h1>Connected to Church Studio</h1>
        <p>The screen appears here when the church computer shows it on Wi-Fi.</p>
      {:else}
        <h1>{church ? `Waiting for ${church}` : "Connecting…"}</h1>
        <p>The screen appears here when the church shares it. Code <b>{code}</b></p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .receiver { position: fixed; inset: 0; display: grid; place-items: center; background: #000; color: #f5f5f5; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .receiver.idle { cursor: none; }
  .screen { position: relative; overflow: hidden; }
  .wait { display: grid; justify-items: center; gap: 10px; padding: 24px; text-align: center; }
  .wait h1 { margin: 6px 0 0; font-size: 22px; font-weight: 700; }
  .wait p { margin: 0; color: #a3a3ad; font-size: 15px; }
  .wait b { color: #f5f5f5; letter-spacing: 0.12em; }
  /* Over the last picture while the computer is out of reach: small, in a corner, out of the words' way. */
  .drop { position: fixed; right: 12px; bottom: 12px; margin: 0; padding: 4px 10px; border-radius: 999px; background: rgb(0 0 0 / 0.6); color: #d4d4d8; font-size: 12px; }
  .enable-sound { position: fixed; left: 16px; bottom: 16px; min-height: 42px; padding: 8px 14px; border: 1px solid #777; border-radius: 8px; background: #202020; color: #fff; font: inherit; font-weight: 650; cursor: pointer; }
</style>
