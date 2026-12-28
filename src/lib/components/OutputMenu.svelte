<script lang="ts">
  import { session } from "../app/session.svelte";
  import { onMount } from "svelte";
  import { screenLetter, type ScreenRole } from "../display/screens";
  import { audienceDeskLine } from "../display/status";
  import { isDesktop } from "../platform/runtime";
  import Icon from "./Icon.svelte";
  import ToolMenu from "./ToolMenu.svelte";
  import { msg, t, tn } from "../i18n/core";

  let { quiet = false }: { quiet?: boolean } = $props();

  // One toolbar control for the audience output: its status on the button, the output actions in the menu.
  // The TV over Wi-Fi: its own chunk, loaded just after the desk starts (it keeps the desk's start-up small).
  let wifiDisplay = $state<(typeof import("../app/wifi-display.svelte"))["wifiDisplay"] | null>(null);
  let sharedTv = $state<(typeof import("../app/shared-tv.svelte"))["sharedTv"] | null>(null);
  onMount(() => {
    if (!isDesktop()) return;
    void import("../app/shared-tv.svelte").then((module) => {
      sharedTv = module.sharedTv;
      void sharedTv.refresh();
    });
    const timer = setInterval(() => void sharedTv?.refresh(), 3000);
    void import("../app/wifi-display.svelte").then((module) => (wifiDisplay = module.wifiDisplay));
    return () => clearInterval(timer);
  });
  const JOB: Record<ScreenRole, string> = { program: msg("Program"), scripture: msg("Scripture"), lyrics: msg("Lyrics"), slides: msg("Slides"), timer: msg("Timer"), stage: msg("Stage"), blank: msg("Dark") };
  const profile = $derived(
    session.workspace.displayProfiles.find((item) => item.id === session.workspace.activeDisplayProfileId) ??
      session.workspace.displayProfiles[0],
  );
  const desk = $derived(audienceDeskLine(session.output, isDesktop()));
  const tvWatching = $derived(wifiDisplay?.on ? wifiDisplay.watching : 0);
  const sharedState = $derived.by(() => {
    if (!sharedTv?.pairing) return "";
    if (sharedTv.requested) return t("Waiting for TV");
    const serving = wifiDisplay?.on && wifiDisplay.url === sharedTv.live?.url;
    if (serving && tvWatching) return t("On screen");
    if (sharedTv.error) return t("Output unavailable");
    return serving ? t("Waiting for TV") : "";
  });
  const showing = $derived(session.output.online || tvWatching > 0);
  const outputState = $derived.by(() => {
    if (sharedState) return sharedState;
    if (session.output.online) return t("On screen");
    if (tvWatching) return tn(tvWatching, "{n} watching", "{n} watching");
    if (wifiDisplay?.on) return t("Waiting for TV");
    return session.output.desired ? t("Output unavailable") : t("Output closed");
  });
  const destination = $derived.by(() => {
    if (sharedState) return t("Shared TV");
    if (session.output.online) return session.output.displays.find((display) => display.audience)?.name;
    return wifiDisplay?.on ? t("TV over Wi-Fi") : "";
  });
  const outputLabel = $derived(destination ? `${destination} · ${outputState}` : outputState);
  const external = $derived(session.output.displays.find((display) => !display.primary));
  const fullscreen = $derived(profile?.outputMode === "fullscreen");
  /** NDI on the network: sending, starting or stopped with an error. */
  const ndiOn = $derived(session.ndi.status === "on" || session.ndi.status === "starting");
  const ndiWatchers = $derived(session.ndi.connections + (session.ndiKey.status === "on" ? session.ndiKey.connections : 0));
  /** Program has content and no detected audience display. */
  const unseen = $derived(!showing && session.live.program.model.layout !== "empty" && session.live.program.model.layout !== "black");
</script>

<ToolMenu
  label={t("Audience output")}
  tip={sharedTv?.error || outputLabel}
  className={`desk-btn output-trigger${quiet ? " ghost quiet" : ""}${unseen ? " unseen" : ""}`}
>
  {#snippet trigger()}
    <span class="lamp" class:on={showing} class:warn={unseen} aria-hidden="true"></span>
    <span class="output-label" role="status" aria-live="polite">{#if destination && !quiet}<span class="destination">{destination} · </span>{/if}{outputState}</span>
    {#if ndiOn || session.ndi.status === "error" || session.ndiKey.status === "on"}
      <span class="ndi" class:live={ndiWatchers > 0} class:bad={session.ndi.status === "error"} title={session.ndi.status === "error" ? session.ndi.message : tn(ndiWatchers, "NDI: {n} receiver watching", "NDI: {n} receivers watching")}>NDI{#if ndiWatchers}<b>{ndiWatchers}</b>{/if}</span>
    {/if}
    <Icon name="chevron-down" size={14} />
  {/snippet}
  {#snippet children(close)}
    <p class="menu-note">{outputLabel}</p>
    {#if session.output.online}<p class="menu-note">{desk.line}</p>{/if}
    {#if session.output.desired}
      <button type="button" role="menuitem" onclick={() => { session.closeAudience(); close(); }}>{t("Close output")}</button>
      {#if !session.output.online}
        <button type="button" role="menuitem" onclick={() => { session.openAudience(); close(); }}>{t("Reopen output")}</button>
      {/if}
    {:else}
      <button type="button" role="menuitem" onclick={() => { session.openAudience(); close(); }}>
        {external ? t("Show on {name}", { name: session.monitorName(external) }) : t("Open output")}
      </button>
    {/if}
    <button type="button" role="menuitemcheckbox" aria-checked={fullscreen} onclick={() => { session.setOutputMode(fullscreen ? "window" : "fullscreen"); close(); }}>
      {t("Fullscreen")}
    </button>
    <button type="button" role="menuitem" onclick={() => { void session.openStage(); close(); }}>{t("Stage display")}</button>
    {#if isDesktop()}
      <div class="menu-sep"></div>
      {#if sharedTv?.pairing}
        {@const tv = sharedTv}
        <p class="menu-note shared-heading">{t("Shared TV")} · {tv.pairing?.code}</p>
        {#if tv.live}<p class="menu-note" aria-live="polite">{t("Presenter · {name}", { name: tv.live.name })}</p>{/if}
        {#if tv.pending || tv.requested}
          <p class="menu-note" role="status">{tv.pending ? t("Waiting for the TV to load {name}", { name: tv.pending.name }) : t("Waiting for TV")}</p>
        {/if}
        <button type="button" role="menuitem" disabled={tv.busy || !!tv.requested} onclick={() => void tv.take()}>
          {t("Take shared TV live")}
        </button>
        {#if tv.error}<p class="menu-note" role="alert">{tv.error}</p>{/if}
      {/if}
      {#if wifiDisplay}
        {@const wifi = wifiDisplay}
        <!-- No HDMI cable (or one that drops): a TV's own browser on the church Wi-Fi shows the screen. -->
        <button type="button" role="menuitemcheckbox" aria-checked={wifi.on} onclick={() => { void wifi.toggle(); close(); }}>
          {t("Show on a TV over Wi-Fi")}{#if wifi.on}<span class="menu-note-inline">{tn(wifi.watching, "{n} watching", "{n} watching")}</span>{/if}
        </button>
        {#if wifi.on}
          <p class="menu-note">{wifi.link ? t("Bookmark on the TV, once: {url}", { url: wifi.link.replace(/^https?:\/\//, "") }) : t("On the TV's browser, open {url}", { url: wifi.url.replace(/^https?:\/\//, "") })}</p>
          {#if wifi.link}<p class="menu-note">{t("Without internet: {url}", { url: wifi.url.replace(/^https?:\/\//, "") })}</p>{/if}
          {#if wifi.network?.name}<p class="menu-note">{t("On the Wi-Fi “{name}”: the TV must join it too.", { name: wifi.network.name })}</p>{/if}
          <button type="button" role="menuitem" onclick={() => { wifi.qrOnPreview(); close(); }}>{t("Its address as a QR code on Preview")}</button>
        {/if}
        {#if wifi.error}<p class="menu-note">{wifi.error}</p>{/if}
      {/if}
      <div class="menu-sep"></div>
      <button type="button" role="menuitemcheckbox" aria-checked={ndiOn} onclick={() => { void (ndiOn ? session.stopNdi() : session.startNdi()); close(); }}>
        {t("Send over NDI")}{#if ndiOn}<span class="menu-note-inline">{tn(session.ndi.connections, "{n} watching", "{n} watching")}{session.ndi.audio ? ` · ${t("with sound")}` : ""}</span>{/if}
      </button>
    {/if}
    {#if isDesktop() && (session.workspace.screens ?? []).length}
      <!-- The extra screens, by name and job, so nobody has to dig into Settings to know what goes where. -->
      <div class="menu-sep"></div>
      {#each session.screensForNow() as screen, index (screen.id)}
        {@const place = session.screenPlaces().get(screen.id)}
        <p class="menu-note">{screen.name || (place?.state === "showing" ? session.monitorName(place.display) : place?.state === "wifi" ? t("TV over Wi-Fi") : t("Screen {name}", { name: screenLetter(index) }))} · {t(JOB[screen.role])}{place?.state !== "showing" && place?.state !== "wifi" ? ` · ${t("not showing")}` : ""}</p>
      {/each}
    {/if}
    <button type="button" role="menuitem" onclick={() => { session.openSettings("screens"); close(); }}>{t("Screens and monitors…")}</button>
    <div class="menu-sep"></div>
    <button type="button" role="menuitem" onclick={() => { session.testOutput(); close(); }}>{t("Test output")}</button>
    <button type="button" role="menuitem" onclick={() => { session.openSettings("audience"); close(); }}>{t("Output settings…")}</button>
  {/snippet}
</ToolMenu>

<style>
  :global(.output-trigger) { max-width: min(260px, 28vw); flex-shrink: 0; }
  :global(.output-trigger.quiet) { max-width: 100%; padding-inline: 8px; letter-spacing: 0; }
  .lamp { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--line); }
  .lamp.on { background: var(--presence);  }
  .lamp.warn { background: #f5a524;  }
  :global(.output-trigger.unseen:not(.quiet)) { border-color: #f5a524 !important; color: var(--warn-text) !important; background: color-mix(in srgb, #f5a524 12%, var(--field)) !important; }
  :global(.output-trigger.quiet.unseen) { color: var(--warn-text); }
  .ndi { flex: none; display: inline-flex; align-items: center; gap: 3px; height: 18px; padding: 0 5px; border: 1px solid var(--line); border-radius: 5px; font-size: 11px; font-weight: 800; letter-spacing: 0.02em; color: var(--muted); }
  .ndi.live { border-color: color-mix(in srgb, var(--presence) 60%, var(--line)); color: var(--presence-text); }
  .ndi.bad { border-color: #e5484d; color: #e5484d; }
  .ndi b { font-weight: 800; }
  .menu-note-inline { margin-left: auto; padding-left: 10px; font-size: 11px; color: var(--muted); }
  .output-label { display: inline-flex; overflow: hidden; white-space: nowrap; min-width: 0; }
  .destination { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
  .shared-heading { font-weight: 700; }
</style>
