<script lang="ts">
  import { untrack } from "svelte";
  import { songSelectUrl } from "../../ai/songs";
  import { t } from "../../i18n/core";
  import { openExternal } from "../../platform/runtime";
  import Icon from "../Icon.svelte";
  import DeskDialog from "../sources/DeskDialog.svelte";

  let { initial, onclose, onpaste, onimport, onai, returnTo }: {
    initial: string;
    onclose: () => void;
    onpaste: () => void;
    onimport: () => void;
    onai?: (query: string) => void;
    returnTo: () => HTMLElement | undefined;
  } = $props();

  let query = $state(untrack(() => Array.from(initial.trim()).slice(0, 500).join("")));
  let error = $state(false);

  async function search(source: "web" | "songselect") {
    const terms = query.trim().replace(/\s+/g, " ");
    if (!terms) return;
    error = false;
    try {
      const url = source === "songselect"
        ? songSelectUrl({ title: terms, ccli: "" })
        : `https://www.google.com/search?${new URLSearchParams({ q: `${terms} lyrics` })}`;
      await openExternal(url);
    } catch {
      error = true;
    }
  }

  function searchKey(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void search("web");
  }
</script>

<DeskDialog title={t("Find lyrics online")} {onclose} {returnTo}>
  <form onsubmit={(event) => { event.preventDefault(); void search("web"); }}>
    <label for="lyric-query">{t("Song title or lyric line")}</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input id="lyric-query" type="search" maxlength="500" bind:value={query} onkeydown={searchKey} autofocus />
    <div class="actions">
      <button type="submit" class="desk-btn primary" disabled={!query.trim()}><Icon name="globe" size={15} /> {t("Search the web")}</button>
      <button type="button" class="desk-btn" disabled={!query.trim()} onclick={() => void search("songselect")}>{t("Search SongSelect")}</button>
      {#if onai}<button type="button" class="desk-btn" disabled={!query.trim()} onclick={() => onai?.(query.trim())}>{t("Look up a song with AI")}</button>{/if}
    </div>
  </form>
  {#if error}<p class="error" role="alert">{t("Could not open the browser.")}</p>{/if}
  <div class="bring-lyrics">
    <p>{t("Bring lyrics you have permission to use into the song editor.")}</p>
    <div class="actions">
      <button type="button" class="desk-btn" onclick={onpaste}>{t("Paste lyrics")}</button>
      <button type="button" class="desk-btn" onclick={onimport}>{t("Import the file")}</button>
    </div>
  </div>
  {#snippet footer()}
    <button type="button" class="desk-btn" onclick={onclose}>{t("Close")}</button>
  {/snippet}
</DeskDialog>

<style>
  form { display: grid; gap: 8px; }
  label { font-weight: 650; }
  input {
    width: 100%;
    padding: 9px 11px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control, 8px);
    background: var(--field);
    color: var(--ink);
    font: inherit;
  }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .bring-lyrics { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
  p { margin: 0; color: var(--muted); }
  .error { color: var(--danger-text, var(--danger)); }
</style>
