<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { session } from "../../app/session.svelte";
  import { librarySongForMatch, songSelectUrl, type SongMatch } from "../../ai/songs";
  import { searchSongHits } from "../../domain/song-search";
  import type { Song } from "../../domain/types";
  import { t, tn } from "../../i18n/core";
  import { openExternal } from "../../platform/runtime";
  import DeskDialog from "../sources/DeskDialog.svelte";
  import Icon from "../Icon.svelte";
  import AddToService from "./AddToService.svelte";

  let {
    query: initial = "", onclose, onopen, onprepare, onweb, returnTo,
  }: {
    query?: string;
    onclose: () => void;
    onopen: (song: Song) => boolean;
    onprepare: (match: SongMatch) => boolean;
    onweb: (query: string) => void;
    returnTo: () => HTMLElement | undefined;
  } = $props();

  let query = $state(untrack(() => initial.trim().slice(0, 500)));
  let searched = $state("");
  let busy = $state(false);
  let error = $state("");
  let draftWarning = $state(false);
  let linkFailed = $state(false);
  let matches = $state<SongMatch[]>([]);
  const enabled = $derived(session.aiOn("songLookup"));
  const ready = $derived(session.aiReady && enabled);

  const results = $derived.by(() => {
    const saved = new Map<string, { song: Song; line?: string; overview?: string }>();
    const suggestions: SongMatch[] = [];
    const songs = session.songs;
    if (searched) {
      const exact = songs.find((song) => song.ccli && song.ccli === searched);
      if (exact) saved.set(exact.id, { song: exact });
      const byId = new Map(songs.map((song) => [song.id, song]));
      for (const hit of searchSongHits(songs, searched, 40)) {
        const song = byId.get(hit.songId);
        if (song && !saved.has(song.id)) saved.set(song.id, { song, line: hit.snippet });
        if (saved.size >= 4) break;
      }
    }
    for (const match of matches) {
      const song = librarySongForMatch(songs, match);
      if (!song) suggestions.push(match);
      else saved.set(song.id, { song, line: saved.get(song.id)?.line, overview: match.overview });
    }
    return { saved: [...saved.values()], suggestions };
  });

  async function find() {
    const terms = query.trim();
    if (!terms || busy) return;
    searched = terms;
    matches = [];
    error = "";
    draftWarning = false;
    linkFailed = false;
    if (!ready) return;
    busy = true;
    try {
      matches = await session.findSongsWithAi(terms);
    } catch (problem) {
      error = problem instanceof Error ? problem.message : String(problem);
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    if (query) void find();
  });

  function openResult(open: () => boolean) {
    draftWarning = !open();
    if (!draftWarning) onclose();
  }

  async function openSongSelect(match: SongMatch) {
    linkFailed = false;
    try {
      await openExternal(songSelectUrl(match));
    } catch {
      linkFailed = true;
    }
  }
</script>

<DeskDialog title={t("AI song search")} wide {onclose} {returnTo}>
  <form class="ask" onsubmit={(event) => { event.preventDefault(); void find(); }}>
    <!-- svelte-ignore a11y_autofocus -->
    <input type="search" autofocus aria-label={t("Song to look up")} placeholder={t("A title, a line you remember, or what the song is about")} maxlength="500" bind:value={query} />
    <button type="submit" class="desk-btn primary" disabled={busy || !query.trim()}><Icon name="search" size={15} /> {t("Search")}</button>
  </form>

  {#if searched}
    <p class="search-status" role="status">{busy ? t("Searching for “{query}”…", { query: searched }) : t("Results for “{query}”", { query: searched })}</p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if draftWarning}<p class="error" role="alert">{t("Your current song has unsaved edits. Choose a result again to discard them.")}</p>{/if}
  {#if linkFailed}<p class="error" role="alert">{t("Could not open the browser.")}</p>{/if}

  {#if results.saved.length}
    <section class="group" aria-label={t("In your library")}>
      <h3>{t("In your library")}</h3>
      <ul class="matches">
        {#each results.saved as { song, line, overview } (song.id)}
          <li>
            <div class="what">
              <h4>{song.title || t("Untitled song")}</h4>
              <p class="by">{[song.author, tn(song.sections.length, "{n} part", "{n} parts"), song.folder, song.ccli && t("CCLI {number}", { number: song.ccli })].filter(Boolean).join(" · ")}</p>
              {#if overview || line}<p class="overview">{overview || `“${line}”`}</p>{/if}
            </div>
            <div class="acts">
              <button type="button" class="desk-btn" onclick={() => openResult(() => onopen(song))}>{t("Open")}</button>
              <AddToService item={song.title} className="desk-btn primary" onadd={(sectionId) => { session.addSongToService(song, sectionId); onclose(); }} />
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if results.suggestions.length}
    <section class="group" aria-label={t("AI matches")}>
      <h3>{t("AI matches")}</h3>
      <ul class="matches">
        {#each results.suggestions as match (match)}
          {@const credit = [match.authors, match.year || "", match.ccli && t("CCLI {number}", { number: match.ccli })].filter(Boolean).join(" · ")}
          <li>
            <div class="what">
              <h4>{match.title}</h4>
              {#if credit}<p class="by">{credit}</p>{/if}
              {#if match.overview}<p class="overview">{match.overview}</p>{/if}
              {#if match.copyright}<p class="by">{match.copyright}</p>{/if}
            </div>
            <div class="acts">
              <button type="button" class="desk-btn" onclick={() => void openSongSelect(match)}><Icon name="globe" size={14} /> {t("SongSelect")}</button>
              <button type="button" class="desk-btn primary" onclick={() => openResult(() => onprepare(match))}><Icon name="plus" size={14} /> {t("Add lyrics")}</button>
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {:else if searched && !busy && !error && !results.saved.length}
    <p class="empty">{t("No songs found. Try a different line, title or CCLI number.")}</p>
  {/if}

  {#if !ready}
    <div class="setup">
      <p>{enabled ? t("Connect an AI assistant to look beyond your song library.") : t("This AI feature is switched off in Settings › AI assistant.")}</p>
      <button type="button" class="desk-btn" onclick={() => { session.openSettings("ai"); onclose(); }}>{enabled ? t("Set up the AI assistant") : t("Open AI settings")}</button>
    </div>
  {/if}

  {#snippet footer()}
    <button type="button" class="desk-btn web" onclick={() => onweb(query.trim())}><Icon name="globe" size={14} /> {t("Find lyrics online")}</button>
    <button type="button" class="desk-btn" onclick={onclose}>{t("Close")}</button>
  {/snippet}
</DeskDialog>

<style>
  .ask { display: flex; flex-wrap: wrap; gap: 8px; }
  .ask input { flex: 1 1 235px; min-width: 0; padding: 7px 10px; border: 1px solid var(--line); border-radius: var(--radius-control, 8px); background: var(--field); color: var(--ink); font: inherit; font-size: 14px; }
  .ask button { min-height: 36px; }
  .search-status, .empty, .setup p { margin: 0; color: var(--muted); line-height: 1.5; overflow-wrap: anywhere; }
  .setup { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 0; }
  .group { display: grid; gap: 7px; }
  h3 { margin: 0; font-size: 13px; font-weight: 700; }
  h4 { margin: 0; font-size: 15px; font-weight: 730; }
  .matches { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; }
  .matches li { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-panel, 10px); background: var(--field); }
  .what { display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
  .by, .overview { margin: 0; font-size: 12px; line-height: 1.4; }
  .by { color: var(--muted); }
  .overview { font-size: 13px; }
  .acts { display: flex; flex-wrap: wrap; flex: none; gap: 6px; }
  .error { margin: 0; color: var(--danger-text, var(--danger)); overflow-wrap: anywhere; }
  .web { margin-right: auto; }
  @media (max-width: 620px) {
    .matches li { flex-direction: column; align-items: stretch; }
    .acts { justify-content: flex-start; }
  }
</style>
