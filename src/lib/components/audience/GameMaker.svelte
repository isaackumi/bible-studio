<script lang="ts">
  import { onMount } from "svelte";
  import { GAME_COUNTS, type GameAudience, type GameLevel, type GameSource } from "../../ai/games";
  import { session } from "../../app/session.svelte";
  import type { Game } from "../../domain/games";
  import { t, tn } from "../../i18n/core";
  import Icon from "../Icon.svelte";

  let { oncreate, oncancel }: { oncreate: (game: Game) => void; oncancel: () => void } = $props();

  let kind = $state<Game["kind"]>("quiz");
  let source = $state<GameSource>("topic");
  let brief = $state("");
  let briefInput = $state<HTMLTextAreaElement>();
  let highlights = $state("");
  let passage = $state("");
  let reading = $state("");
  let readingSummary = $state("");
  let eventName = $state("");
  let count = $state(8);
  let level = $state<GameLevel>("mixed");
  let audience = $state<GameAudience>("everyone");
  let selectedIds = $state<string[]>([]);
  let seriesFilter = $state("");
  let busy = $state(false);
  let error = $state("");

  const enabled = $derived(session.aiOn("games"));
  const available = $derived(enabled && session.aiReady);
  const sessions = $derived([...session.sermons].sort((a, b) => (b.date ?? b.updatedAt).localeCompare(a.date ?? a.updatedAt)));
  const series = $derived([...new Set(sessions.flatMap((entry) => entry.series ? [entry.series] : []))].sort((a, b) => a.localeCompare(b)));
  const shown = $derived(seriesFilter ? sessions.filter((entry) => entry.series === seriesFilter) : sessions);
  const selected = $derived(sessions.filter((entry) => selectedIds.includes(entry.id)));
  const allShownSelected = $derived(shown.length > 0 && shown.every((entry) => selectedIds.includes(entry.id)));
  const counts = $derived(kind === "poll" ? [1, 3, 5, 8, 10, 12, 15] : GAME_COUNTS);

  onMount(() => briefInput?.focus());

  function chooseKind(value: Game["kind"]) {
    if (kind === value) return;
    kind = value;
    count = value === "poll" ? 3 : 8;
    error = "";
  }

  function toggleShown() {
    const ids = new Set(shown.map((entry) => entry.id));
    selectedIds = allShownSelected ? selectedIds.filter((id) => !ids.has(id)) : [...new Set([...selectedIds, ...ids])];
  }

  function chooseSession(id: string, checked: boolean) {
    selectedIds = checked ? [...selectedIds, id] : selectedIds.filter((entry) => entry !== id);
  }

  async function generate(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !available) return;
    busy = true;
    error = "";
    const lessons = source === "sessions" ? [...selected].reverse() : [];
    const sharedSeries = lessons[0]?.series;
    const group = eventName.trim() || (sharedSeries && lessons.every((entry) => entry.series === sharedSeries) ? sharedSeries : "");
    try {
      const game = await session.makeGameWithAi({
        kind, source, title: source === "reading" ? reading.trim() : "", brief,
        text: source === "passage" ? passage : source === "sessions" ? highlights : source === "reading" ? readingSummary : "",
        lessons: lessons.map((entry) => ({ title: [entry.title || t("Untitled sermon"), entry.date].filter(Boolean).join(" · "), text: session.sermonText(entry) })),
        church: session.workspace.churchName,
        event: group,
        count, level, audience,
      });
      oncreate({ ...game, ...(group ? { series: group } : {}), ...(lessons.length === 1 ? { sermonId: lessons[0]!.id } : {}) });
    } catch (problem) {
      error = problem instanceof Error ? problem.message : String(problem);
    } finally {
      busy = false;
    }
  }
</script>

<form class="maker" onsubmit={generate}>
  <header>
    <h3><Icon name="sparkles" size={17} /> {t("Make with AI")}</h3>
    <button type="button" class="desk-btn ghost" disabled={busy} onclick={oncancel}>{t("Cancel")}</button>
  </header>

  <fieldset class="fields" disabled={busy}>
    <div class="kinds" role="group" aria-label={t("Activity type")}>
      <button type="button" class:on={kind === "quiz"} aria-pressed={kind === "quiz"} onclick={() => chooseKind("quiz")}>{t("Quiz")}</button>
      <button type="button" class:on={kind === "poll"} aria-pressed={kind === "poll"} onclick={() => chooseKind("poll")}>{t("Poll")}</button>
    </div>

    <label>{t("Describe the activity")}
      <textarea bind:this={briefInput} bind:value={brief} maxlength="2000" rows="3" placeholder={kind === "quiz" ? t("Recap the camp's key lessons for our youth group. Focus on what they can put into practice.") : t("Ask which camp lesson people want to discuss again. Include a word cloud.")}></textarea>
    </label>

    <label>{t("Source material")}
      <select bind:value={source} onchange={() => { error = ""; }}>
        <option value="topic">{t("My description")}</option>
        <option value="sessions">{t("Teaching sessions and highlights")}</option>
        <option value="passage">{t("Bible passage")}</option>
        <option value="reading">{t("Book reading")}</option>
      </select>
    </label>

    {#if source === "sessions"}
      {#if sessions.length}
        <section class="session-picker" aria-label={t("Teaching sessions")}>
          {#if series.length}
            <label>{t("Filter by series")}
              <select bind:value={seriesFilter}>
                <option value="">{t("All series")}</option>
                {#each series as name (name)}<option value={name}>{name}</option>{/each}
              </select>
            </label>
          {/if}
          <div class="selection">
            <span>{tn(selected.length, "{n} session selected", "{n} sessions selected")}</span>
            {#if shown.length > 1}<button type="button" class="desk-btn ghost" onclick={toggleShown}>{allShownSelected ? t("Clear shown") : t("Select all shown")}</button>{/if}
          </div>
          <div class="session-list">
            {#each shown as entry (entry.id)}
              <label class="session">
                <input type="checkbox" checked={selectedIds.includes(entry.id)} onchange={(event) => chooseSession(entry.id, event.currentTarget.checked)} />
                <span><strong>{entry.title || t("Untitled sermon")}</strong>
                  <small>{[entry.date, entry.series, entry.speaker].filter(Boolean).join(" · ")}</small>
                </span>
              </label>
            {/each}
          </div>
          <p class="hint">{t("Uses the selected sessions' notes, slides and saved live notes.")}</p>
        </section>
      {/if}
      <label>{t("Key lessons and highlights")}<textarea bind:value={highlights} maxlength="30000" rows="3" placeholder={t("Paste highlights from the sessions so far.")}></textarea></label>
    {:else if source === "reading"}
      <label>{t("Book and chapters")}<input bind:value={reading} maxlength="120" /></label>
      <label>{t("Summary of what was read")}<textarea bind:value={readingSummary} maxlength="30000" rows="3"></textarea></label>
    {:else if source === "passage"}
      <label>{t("Bible passage")}<input bind:value={passage} maxlength="200" placeholder={t("Jonah 1 to 4, or the story of Ruth")} /></label>
    {/if}

    <label>{t("Event or series (optional)")}<input bind:value={eventName} maxlength="80" placeholder={t("Camp meeting")} /></label>

    <div class="settings">
      <label>{t("Questions")}<select aria-label={t("Questions")} bind:value={count}>{#each counts as n (n)}<option value={n}>{n}</option>{/each}</select></label>
      {#if kind === "quiz"}
        <label>{t("How hard")}<select bind:value={level}><option value="easy">{t("Easy")}</option><option value="mixed">{t("Mixed")}</option><option value="hard">{t("Hard")}</option></select></label>
      {/if}
      <label>{t("Age group")}<select aria-label={t("Age group")} bind:value={audience}><option value="everyone">{t("Everyone")}</option><option value="youth">{t("Youth")}</option><option value="children">{t("Children")}</option></select></label>
    </div>
  </fieldset>

  <footer>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if !available}<p class="hint">{enabled ? t("Set up the AI in Settings › AI assistant first.") : t("This AI feature is switched off in Settings › AI assistant.")}</p>{/if}
    {#if !available}<button type="button" class="desk-btn" onclick={() => session.openSettings("ai")}>{t("Open AI settings")}</button>{/if}
    <button type="submit" class="desk-btn primary" disabled={busy || !available}><Icon name="sparkles" size={14} /> {busy ? t("Writing the questions…") : kind === "quiz" ? t("Generate quiz") : t("Generate poll")}</button>
  </footer>
</form>

<style>
  .maker { display: grid; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; }
  header, footer, .selection { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
  h3 { display: flex; align-items: center; gap: 7px; margin: 0; font-size: 15px; font-weight: 720; }
  .fields { display: grid; gap: 10px; min-width: 0; padding: 0; margin: 0; border: 0; }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 3px; border: 1px solid var(--line); border-radius: 9px; background: var(--field); }
  .kinds button { min-height: 33px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-weight: 650; cursor: pointer; }
  .kinds button.on { border-color: var(--accent); background: var(--panel); color: var(--ink); }
  label { display: grid; min-width: 0; gap: 4px; color: var(--muted); font-size: 12px; }
  input:not([type="checkbox"]), textarea, select { min-width: 0; padding: 8px 9px; border: 1px solid var(--line); border-radius: 8px; background: var(--field); color: var(--ink); font: inherit; font-size: 13px; }
  textarea { resize: vertical; }
  .settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 7px; }
  .session-picker { display: grid; gap: 7px; min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 9px; }
  .selection { color: var(--muted); font-size: 12px; }
  .selection button { min-height: 27px; height: auto; }
  .session-list { display: grid; max-height: 190px; overflow: auto; }
  .session { display: flex; align-items: flex-start; gap: 7px; padding: 7px 3px; border-top: 1px solid var(--line); cursor: pointer; }
  .session input { flex: none; accent-color: var(--accent); }
  .session span { display: grid; gap: 2px; overflow-wrap: anywhere; }
  .session strong { color: var(--ink); font-size: 13px; }
  .session small:empty { display: none; }
  .hint, .error { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.4; }
  .error { color: var(--danger-text, var(--danger)); overflow-wrap: anywhere; }
  footer { position: sticky; bottom: 0; z-index: 1; justify-content: flex-end; padding-top: 8px; border-top: 1px solid var(--line); background: var(--panel); }
  footer p { width: 100%; }
</style>
