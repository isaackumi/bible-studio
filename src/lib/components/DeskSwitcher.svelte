<script lang="ts">
  import { session } from "../app/session.svelte";
  import { audienceRoom } from "../app/rooms.svelte";
  import { pictures } from "../app/pictures.svelte";
  import { isDesktop } from "../platform/runtime";
  import Icon from "./Icon.svelte";
  import ToolMenu from "./ToolMenu.svelte";
  import { t, tn } from "../i18n/core";
  import { keys } from "../platform/os";

  let { compact = false, collapsed = false }: { compact?: boolean; collapsed?: boolean } = $props();

  const production = $derived(session.workspace.appearance.desk === "obs" && session.entitled("production"));
  const conductor = $derived(session.workspace.appearance.desk === "conductor");
  const desks = $derived([
    {
      name: t("Presenter"), label: t("Presenter Desk"), icon: "pew", active: !production && !conductor,
      tip: t("Presenter Desk: scripture, songs and sermons"),
      select: () => session.setAppearance({ desk: "pewbeam" }),
    },
    {
      name: t("Conductor"), label: t("Conductor Desk"), icon: "transition", active: conductor,
      tip: t("Conductor Desk: Next and Live side by side, a lever to go live"),
      select: () => session.setAppearance({ desk: "conductor" }),
    },
    {
      name: t("Production"), label: t("Production Desk"), icon: "obs", active: production,
      tip: t("Production Desk: scenes, cameras and video"),
      select: () => { if (session.requireFeature("production")) session.setAppearance({ desk: "obs" }); },
    },
  ]);
  const current = $derived(desks.find((desk) => desk.active) ?? desks[0]!);
  // The cloud copy at a glance, on computers that sync: synced, syncing, offline, or needing a look.
  const cloud = $derived(session.cloud && !["off", "free", "signedOut"].includes(session.cloud.status) ? session.cloud : null);
  const cloudTip = $derived(
    !cloud
      ? ""
      : cloud.status === "syncing"
        ? t("Syncing…")
        : cloud.status === "idle"
          ? cloud.held
            ? tn(cloud.held, "{n} change waiting to sync", "{n} changes waiting to sync")
            : cloud.lastSyncAt
            ? t("Library synced, last at {time}", { time: new Date(cloud.lastSyncAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })
            : t("Library synced")
          : cloud.status === "offline"
            ? t("Offline: changes stay on this computer and sync when the internet is back.")
            : t("Sync needs a look: {reason}", { reason: cloud.message || t("open Cloud space for details.") }),
  );
  // Questions waiting for approval and prayer requests not read yet, counted while the panel is
  // closed too (the room is looked at now and then). Premium, as the panel is.
  const waiting = $derived(session.entitled("audience") ? audienceRoom.waiting : 0);
  $effect(() => {
    if (session.entitled("audience")) audienceRoom.resume();
  });
  const deskLabel = $derived(waiting ? `${current.label} · ${t("Audience: {n} waiting", { n: waiting })}` : current.label);
</script>

{#snippet deskChoices(close: (() => void) | null)}
  {#each desks as desk (desk.icon)}
    <button
      type="button"
      role={close ? "menuitemradio" : undefined}
      class:on={!close && desk.active}
      aria-label={desk.label}
      aria-checked={close ? desk.active : undefined}
      aria-pressed={close ? undefined : desk.active}
      data-tip={desk.tip}
      onclick={() => { desk.select(); close?.(); }}
    >
      <Icon name={desk.icon} size={16} />
      <span class:name={!close}>{desk.name}</span>
    </button>
  {/each}
{/snippet}

{#snippet drawers(close: (() => void) | null)}
  <button
    type="button"
    role={close ? "menuitem" : undefined}
    class:on={!close && !!session.studio}
    aria-label={t("Design studio")}
    data-tip={keys(t("Design studio: slides, templates, lower thirds, gradients and icons (⌘K, then type “design”)"))}
    onclick={() => { session.openStudio(); close?.(); }}
  >
    <Icon name="stage" size={16} />
    <span class:name={!close}>{close ? t("Design studio") : t("Studio")}</span>
  </button>
  <button
    type="button"
    role={close ? "menuitemcheckbox" : undefined}
    class:on={!close && audienceRoom.open}
    aria-label={waiting ? t("Audience: {n} waiting", { n: waiting }) : t("Audience")}
    aria-checked={close ? audienceRoom.open : undefined}
    aria-pressed={close ? undefined : audienceRoom.open}
    data-tip={t("Audience: live Q&A, quizzes, Bible games and polls on people's phones")}
    onclick={() => {
      if (audienceRoom.open) audienceRoom.hide();
      else audienceRoom.show();
      close?.();
    }}
  >
    <Icon name="users" size={16} />
    <span class:name={!close}>{t("Audience")}</span>
    {#if waiting}<span class="count" aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span>{/if}
  </button>
  {#if isDesktop()}
    <button
      type="button"
      role={close ? "menuitemcheckbox" : undefined}
      class:on={!close && pictures.open}
      aria-label={t("Pictures")}
      aria-checked={close ? pictures.open : undefined}
      aria-pressed={close ? undefined : pictures.open}
      data-tip={t("Pictures: show a folder of pictures, or run it as a slideshow")}
      onclick={() => {
        if (pictures.open) pictures.hide();
        else pictures.show();
        close?.();
      }}
    >
      <Icon name="media" size={16} />
      <span class:name={!close}>{t("Pictures")}</span>
      {#if pictures.slideshow.running}<span class="dot" class:paused={pictures.slideshow.paused} aria-hidden="true"></span>{/if}
    </button>
  {/if}
{/snippet}

{#snippet cloudButton(close: (() => void) | null)}
  {#if cloud}
    <button type="button" role={close ? "menuitem" : undefined} class="cloud" aria-label={cloudTip} data-tip={cloudTip} onclick={() => { session.openSettings("account"); close?.(); }}>
      <Icon name="cloud" size={16} />
      {#if close}{t("Cloud sync")}{/if}
      {#if cloud.status !== "idle"}<span class="dot" class:busy={cloud.status === "syncing"} class:paused={cloud.status === "offline"} class:bad={cloud.status !== "syncing" && cloud.status !== "offline"} aria-hidden="true"></span>{/if}
    </button>
  {/if}
{/snippet}

<nav class="desk-switch" class:compact aria-label={t("Desk")}>
  {#if collapsed}
    <ToolMenu label={deskLabel} tip={t("Desk")} className="desk-btn ghost desk-picker" align="left">
      {#snippet trigger()}
        {current.name}
        {#if waiting}<span class="dot" aria-hidden="true"></span>{/if}
        <Icon name="chevron-down" size={13} />
      {/snippet}
      {#snippet children(close)}
        {@render deskChoices(close)}
        <div class="menu-sep"></div>
        {@render drawers(close)}
        {#if cloud}
          <div class="menu-sep"></div>
          {@render cloudButton(close)}
        {/if}
      {/snippet}
    </ToolMenu>
  {:else}
    <div class="group" role="group" aria-label={t("Desk")}>
      {@render deskChoices(null)}
    </div>
    <div class="group" role="group" aria-label={t("Open beside the desk")}>
      {@render drawers(null)}
    </div>
    {#if cloud}
      <div class="group" role="group" aria-label={t("Cloud sync")}>
        {@render cloudButton(null)}
      </div>
    {/if}
  {/if}
</nav>

<style>
  .desk-switch { gap: 6px; }
  .desk-switch :global(.desk-picker) { border-color: transparent; background: transparent; color: var(--ink); font-size: 13px; }
  .desk-switch :global(.desk-picker:is(:hover, [aria-expanded="true"])) { background: var(--field); }
  /* Each group is one pill, like the page tabs beside it. */
  .group { display: flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--line); border-radius: calc(var(--radius-control) + 2px); background: var(--field); }
  .desk-switch .group button { height: calc(var(--tool-size) - 6px); min-width: calc(var(--tool-size) - 6px); padding: 0 8px; border: 1px solid transparent; background: transparent; justify-content: center; }
  .desk-switch .group button:hover { color: var(--ink); }
  .desk-switch .group button.on { border-color: var(--accent); background: var(--panel); color: var(--ink); }
  .name { display: none; white-space: nowrap; font-size: 12px; font-weight: 650; }
  .on .name { display: inline; }
  /* Questions or prayer requests are waiting for the operator: how many. */
  .count { min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; background: var(--accent); color: var(--on-accent, #fff); font-size: 11px; font-weight: 750; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }

  /* A slideshow is on the screen (amber while paused). */
  .dot.paused { background: #f5a524; }
  /* Sync: under way (pulsing), or needing a look (red). */
  .dot.busy { animation: pulse 1.2s ease-in-out infinite; }
  .dot.bad { background: #ff6b4a; }
  @keyframes pulse { 50% { opacity: 0.3; } }
  @media (prefers-reduced-motion: reduce) { .dot.busy { animation: none; } }
  /* Plenty of room: every name. */
  @container desk (min-width: 1720px) {
    .name { display: inline; }
  }
</style>
