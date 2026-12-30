<script lang="ts">
  import { audienceRoom, reactionMark, REACTIONS, type RoomQuestion } from "../../app/rooms.svelte";
  import { t, tn } from "../../i18n/core";
  import QrView from "../QrView.svelte";
  import Icon from "../Icon.svelte";
  import GamesTab from "./GamesTab.svelte";
  import PickTab from "./PickTab.svelte";

  // The congregation's phones: a room they join by QR code, the questions they send, and the
  // quizzes and polls the operator runs. A drawer beside the desk, so the service carries on.
  type Filter = "waiting" | "up" | "answered" | "put-away";
  type Sort = "top" | "trending" | "newest" | "oldest";

  // The tab lives with the room, so the desk's Now running bar can open the panel on the right one.
  const tab = $derived(audienceRoom.tab);
  let filter = $state<Filter>("waiting");
  let sort = $state<Sort>("top");
  let query = $state("");
  let copied = $state(false);
  let copyFailed = $state(false);
  let ending = $state(false);
  let closing = $state(false);
  // The whole window, for running a game or a busy question time; remembered for next time.
  let wide = $state(readWide());

  function readWide(): boolean {
    try {
      return localStorage.getItem("church-studio:audience-wide") === "1";
    } catch {
      return false;
    }
  }

  function toggleWide() {
    wide = !wide;
    try {
      localStorage.setItem("church-studio:audience-wide", wide ? "1" : "0");
    } catch {
      // Not remembered; it still works now.
    }
  }

  const view = $derived(audienceRoom.view);
  const questions = $derived(view?.questions ?? []);
  const counts = $derived({
    waiting: questions.filter((question) => question.state === "pending").length,
    up: questions.filter((question) => question.state === "approved" && !question.hidden && !question.answered).length,
    answered: questions.filter((question) => question.state === "approved" && question.answered).length,
    "put-away": questions.filter((question) => question.state === "rejected" || question.state === "archived" || question.hidden).length,
  });
  // Prayer requests: for this desk only. Read, marked prayed for, put away; never on the screen.
  type PrayerFilter = "new" | "prayed" | "archived";
  let prayerFilter = $state<PrayerFilter>("new");
  const prayers = $derived(view?.prayers ?? []);
  const prayerCounts = $derived({
    new: prayers.filter((prayer) => prayer.state === "new").length,
    prayed: prayers.filter((prayer) => prayer.state === "prayed").length,
    archived: prayers.filter((prayer) => prayer.state === "archived").length,
  });
  const shownPrayers = $derived(prayers.filter((prayer) => prayer.state === prayerFilter).sort((a, b) => (prayerFilter === "new" ? a.at - b.at : b.at - a.at)));
  // The last minute's reactions, as they come in.
  const reactions = $derived(view?.reactions ?? {});
  const reacted = $derived(REACTIONS.reduce((sum, kind) => sum + (reactions[kind] ?? 0), 0));

  const inFilter = (question: RoomQuestion) =>
    filter === "waiting"
      ? question.state === "pending"
      : filter === "up"
        ? question.state === "approved" && !question.hidden && !question.answered
        : filter === "answered"
          ? question.state === "approved" && question.answered
          : question.state === "rejected" || question.state === "archived" || question.hidden;
  const shown = $derived.by(() => {
    const words = query.trim().toLowerCase();
    const list = questions.filter((question) => inFilter(question) && (!words || `${question.text} ${question.name}`.toLowerCase().includes(words)));
    const order: Record<Sort, (a: RoomQuestion, b: RoomQuestion) => number> = {
      top: (a, b) => b.votes - a.votes || b.at - a.at,
      trending: (a, b) => b.trending - a.trending || b.votes - a.votes,
      newest: (a, b) => b.at - a.at,
      oldest: (a, b) => a.at - b.at,
    };
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || order[sort](a, b));
  });

  // The question most asked for that is not answered yet: one press puts it on Preview.
  const top = $derived(
    questions
      .filter((question) => question.state === "approved" && !question.hidden && !question.answered && question.id !== audienceRoom.shownQuestion)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.votes - a.votes || a.at - b.at)[0] ?? null,
  );
  // Without approval nothing waits, so the list opens on what is up.
  let filterChosen = false;
  $effect(() => {
    if (!filterChosen && view && !view.room.moderate && filter === "waiting") filter = "up";
  });

  const ago = (at: number) => {
    const minutes = Math.round((Date.now() - at) / 60_000);
    return minutes < 1 ? t("just now") : minutes < 60 ? tn(minutes, "{n} min ago", "{n} min ago") : tn(Math.round(minutes / 60), "{n} hour ago", "{n} hours ago");
  };

  async function copyLink() {
    if (!audienceRoom.current) return;
    copyFailed = false;
    try {
      await navigator.clipboard.writeText(audienceRoom.current.joinUrl);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
      copyFailed = true;
    }
  }

  async function closeRoom() {
    if (!ending) {
      ending = true;
      setTimeout(() => (ending = false), 4000);
      return;
    }
    ending = false;
    closing = true;
    try {
      await audienceRoom.end();
    } finally {
      closing = false;
    }
  }
</script>

<aside class="audience dock-drawer" class:wide aria-label={t("Games & polls")}>
  <div class="heading">
    <header>
      <h2>{t("Games & polls")}</h2>
      <div class="head-tools">
        <button type="button" class="icon-btn" aria-label={wide ? t("Back to the side") : t("Full window")} data-tip={wide ? t("Back to the side") : t("Full window: more room to run the game")} aria-pressed={wide} onclick={toggleWide}><Icon name={wide ? "shrink" : "expand"} size={16} /></button>
        <button type="button" class="icon-btn" aria-label={t("Close")} onclick={() => audienceRoom.hide()}><Icon name="close" size={16} /></button>
      </div>
    </header>
    <div class="tabs" role="group" aria-label={t("Activities")} data-tour="aud-tabs">
      <button type="button" aria-pressed={tab === "games"} class:on={tab === "games"} data-tour="aud-tab-games" onclick={() => (audienceRoom.tab = "games")}><Icon name="layout" size={15} />{t("Quizzes and polls")}</button>
      <button type="button" aria-pressed={tab === "questions"} class:on={tab === "questions"} onclick={() => (audienceRoom.tab = "questions")}><Icon name="help" size={15} />{t("Q&A")}{#if counts.waiting}<b>{counts.waiting}</b>{/if}</button>
      <button type="button" aria-pressed={tab === "prayer"} class:on={tab === "prayer"} onclick={() => (audienceRoom.tab = "prayer")}><Icon name="lock" size={15} />{t("Prayer")}{#if prayerCounts.new}<b>{prayerCounts.new}</b>{/if}</button>
      <button type="button" aria-pressed={tab === "pick"} class:on={tab === "pick"} data-tour="aud-tab-pick" onclick={() => (audienceRoom.tab = "pick")}><Icon name="users" size={15} />{t("Pick someone")}</button>
    </div>
  </div>

  <section class="room" aria-label={t("Phone room")} data-tour="aud-join">
    {#if audienceRoom.current}
      {@const room = audienceRoom.current}
      <div class="room-bar">
        <div class="room-status">
          <span class="code" aria-label={t("Room code {code}", { code: room.code })}>{room.code}</span>
          <span class="people"><Icon name="users" size={13} /> {view ? tn(view.people, "{n} person here now", "{n} people here now") : t("Room open")}</span>
        </div>
        <div class="room-actions">
          <button type="button" class="btn accent" onclick={() => audienceRoom.qrOnPreview()}><Icon name="qr" size={14} /> {t("QR on Preview")}</button>
          <button type="button" class="btn" onclick={copyLink}>{copied ? t("Copied") : t("Copy link")}</button>
        </div>
      </div>
      {#if copyFailed}<p class="error room-error" role="alert">{t("Could not copy the link. Select it in Room settings.")}</p>{/if}
      <details class="room-options">
        <summary><Icon name="settings" size={14} /> {t("Room settings")} <Icon name="chevron-down" size={14} /></summary>
        <div class="options">
          <div class="join">
            <div class="qr"><QrView qr={{ data: room.joinUrl, style: "rounded", dark: "#111111", light: "#ffffff", caption: "" }} /></div>
            <span class="join-link">{room.joinUrl}</span>
          </div>
          <section class="share">
            <label class="share-head">
              <input type="checkbox" class="switch" checked={audienceRoom.sharing} onchange={(event) => audienceRoom.share(event.currentTarget.checked)} />
              <span><strong>{t("Show the screen on phones and browsers")}</strong><em>{audienceRoom.sharing ? t("Sharing what goes LIVE. Pictures and videos stay on this computer; words, songs and scripture show.") : t("For an overflow room, a TV with a browser, or people's own phones.")}</em></span>
            </label>
            {#if audienceRoom.sharing && audienceRoom.displayUrl}
              <div class="row">
                <span class="link">{audienceRoom.displayUrl.replace(/^https?:\/\//, "")}</span>
                <button type="button" class="btn" onclick={() => audienceRoom.displayQrOnPreview()}>{t("Its QR on Preview")}</button>
                <button type="button" class="btn" onclick={() => navigator.clipboard.writeText(audienceRoom.displayUrl ?? "").catch(() => {})}>{t("Copy")}</button>
              </div>
            {/if}
          </section>
          <section class="share">
            <label class="share-head">
              <input type="checkbox" class="switch" checked={view?.room.reactions ?? false} onchange={(event) => audienceRoom.settings({ reactions: event.currentTarget.checked })} />
              <span><strong>{t("Reactions from phones")}</strong><em>{t("People tap 🙏 ❤️ 👏 🙌 or Amen. You see the last minute's here.")}</em></span>
            </label>
            {#if view?.room.reactions}
              <div class="row reactions">
                {#each REACTIONS as kind (kind)}
                  <span class="reaction" class:quiet={!reactions[kind]}>{reactionMark(kind)} <b>{reactions[kind] ?? 0}</b></span>
                {/each}
                <button type="button" class="btn" disabled={!reacted} onclick={() => audienceRoom.reactionsOnPreview()}>{t("On Preview")}</button>
              </div>
            {/if}
          </section>
          <button type="button" class="btn close-room" disabled={closing} title={t("Everyone's phone is disconnected and the room code stops working. Open a new room any time.")} onclick={() => void closeRoom()}>{ending ? t("Press again to close the room for everyone") : t("Close the room")}</button>
        </div>
      </details>
    {:else}
      <div class="room-bar">
        <span class="people"><Icon name="users" size={15} /> {t("Room closed")}</span>
        <button type="button" class="btn accent" disabled={audienceRoom.busy} onclick={() => void audienceRoom.start()}>{audienceRoom.busy ? t("Opening…") : t("Open a room")}</button>
      </div>
    {/if}
  </section>
  {#if audienceRoom.error}<p class="error" role="alert">{audienceRoom.error}</p>{/if}

    {#if tab === "pick" && !audienceRoom.current}
      <p class="start">{t("Pick a volunteer at random or split the people who join into groups.")}</p>
    {:else if tab === "pick"}
      <PickTab />
    {:else if tab === "prayer" && !audienceRoom.current}
      <p class="start">{t("Open a room to receive private prayer requests from people's phones.")}</p>
    {:else if tab === "prayer"}
      <div class="q-tools">
        <div class="switches">
          <label><input type="checkbox" class="switch" checked={view?.room.prayer ?? false} onchange={(event) => audienceRoom.settings({ prayer: event.currentTarget.checked })} /> {t("Taking prayer requests")}</label>
        </div>
        <p class="private-note"><Icon name="lock" size={13} /> {t("Private: only this desk sees them. They never go on the screen or on other phones.")}</p>
        <div class="filters" role="radiogroup" aria-label={t("Show")}>
          {#each [["new", t("New")], ["prayed", t("Prayed for")], ["archived", t("Put away")]] as [id, label] (id)}
            <button type="button" role="radio" aria-checked={prayerFilter === id} class:on={prayerFilter === id} onclick={() => (prayerFilter = id as PrayerFilter)}>{label} <span>{prayerCounts[id as PrayerFilter]}</span></button>
          {/each}
        </div>
      </div>
      <ol class="list">
        {#each shownPrayers as prayer (prayer.id)}
          <li>
            <div class="q-body">
              <p class="text">{prayer.text}</p>
              <div class="q-meta"><span>{prayer.name || t("Anonymous")}</span><span>{ago(prayer.at)}</span></div>
              <div class="actions">
                {#if prayer.state === "new"}
                  <button type="button" class="btn accent" onclick={() => audienceRoom.prayer(prayer.id, "prayed")}><Icon name="check" size={13} /> {t("Mark prayed for")}</button>
                  <button type="button" class="btn" onclick={() => audienceRoom.prayer(prayer.id, "archive")}>{t("Archive")}</button>
                {:else if prayer.state === "prayed"}
                  <button type="button" class="btn" onclick={() => audienceRoom.prayer(prayer.id, "archive")}>{t("Archive")}</button>
                  <button type="button" class="btn" onclick={() => audienceRoom.prayer(prayer.id, "restore")}>{t("Back to new")}</button>
                {:else}
                  <button type="button" class="btn" onclick={() => audienceRoom.prayer(prayer.id, "restore")}>{t("Bring back")}</button>
                {/if}
              </div>
            </div>
          </li>
        {:else}
          <li class="empty">{prayerFilter === "new" ? (view?.room.prayer ? t("No new prayer requests.") : t("Turn on Taking prayer requests, and people can send one from their phone.")) : t("Nothing here.")}</li>
        {/each}
      </ol>
    {:else if tab === "questions" && !audienceRoom.current}
      <p class="start">{t("Open a room to let people submit questions and vote from their phones.")}</p>
    {:else if tab === "questions"}
      <!-- How questions come in, which to show, and finding one: together, above the list. -->
      <div class="q-tools">
      <div class="switches" data-tour="aud-questions">
        <label><input type="checkbox" class="switch" checked={view?.room.open ?? false} onchange={(event) => audienceRoom.settings({ open: event.currentTarget.checked })} /> {t("Taking questions")}</label>
        <label><input type="checkbox" class="switch" checked={view?.room.moderate ?? false} onchange={(event) => audienceRoom.settings({ moderate: event.currentTarget.checked })} /> {t("Hold for approval")}</label>
      </div>
      <div class="filters" role="radiogroup" aria-label={t("Show")}>
        {#each [["waiting", t("Waiting")], ["up", t("Up")], ["answered", t("Answered")], ["put-away", t("Put away")]] as [id, label] (id)}
          <button type="button" role="radio" aria-checked={filter === id} class:on={filter === id} onclick={() => { filter = id as Filter; filterChosen = true; }}>{label} <span>{counts[id as Filter]}</span></button>
        {/each}
      </div>
      <div class="find">
        <label class="search focus-box">
          <Icon name="search" size={15} />
          <input type="text" placeholder={t("Search questions or names")} aria-label={t("Search questions")} bind:value={query} />
          {#if query}<button type="button" class="clear" aria-label={t("Clear search")} onclick={() => (query = "")}><Icon name="close" size={13} /></button>{/if}
        </label>
        <select aria-label={t("Order")} bind:value={sort}>
          <option value="top">{t("Most votes")}</option>
          <option value="trending">{t("Trending")}</option>
          <option value="newest">{t("Newest")}</option>
          <option value="oldest">{t("Oldest")}</option>
        </select>
      </div>
      </div>
      {#if top && filter === "up"}
        <button type="button" class="next-up" onclick={() => audienceRoom.questionOnPreview(top)}>
          <span><Icon name="screens" size={15} /> {t("Show the top question")}</span>
          <em>{top.text}</em>
        </button>
      {/if}
      <ol class="list">
        {#each shown as question (question.id)}
          <li class:featured={question.featured} class:pinned={question.pinned} class:onscreen={audienceRoom.shownQuestion === question.id}>
            <div class="votes" title={t("Votes")}><Icon name="chevron-up" size={14} /><b>{question.votes}</b></div>
            <div class="q-body">
              <p class="text">{question.text}</p>
              <div class="q-meta">
                <span>{question.name || t("Someone")}</span><span>{ago(question.at)}</span>
                {#if question.pinned}<span class="tag"><Icon name="pin" size={11} /> {t("Pinned")}</span>{/if}
                {#if question.featured}<span class="tag gold"><Icon name="star" size={11} /> {t("Featured")}</span>{/if}
                {#if question.answered}<span class="tag good"><Icon name="check" size={11} /> {t("Answered")}</span>{/if}
                {#if audienceRoom.shownQuestion === question.id}<span class="tag accent">{t("On Preview")}</span>{/if}
              </div>
              <div class="actions">
                {#if question.state === "pending"}
                  <button type="button" class="btn accent" onclick={() => audienceRoom.moderate(question.id, "approve")}><Icon name="check" size={13} /> {t("Put through")}</button>
                  <button type="button" class="btn" onclick={() => audienceRoom.moderate(question.id, "reject")}>{t("Turn down")}</button>
                {:else if question.state === "approved" && !question.hidden}
                  <button type="button" class="btn accent" onclick={() => audienceRoom.questionOnPreview(question)}><Icon name="screens" size={13} /> {t("Show on Preview")}</button>
                  <button type="button" class="btn" class:on={question.answered} onclick={() => audienceRoom.moderate(question.id, "answered")}><Icon name="check" size={13} /> {question.answered ? t("Answered") : t("Mark answered")}</button>
                  <span class="more-actions">
                  <button type="button" class="icon-btn sm" class:on={question.pinned} aria-label={question.pinned ? t("Unpin") : t("Pin")} data-tip={question.pinned ? t("Unpin") : t("Pin to the top of the list")} onclick={() => audienceRoom.moderate(question.id, "pin")}><Icon name={question.pinned ? "pin-off" : "pin"} size={14} /></button>
                  <button type="button" class="icon-btn sm" class:on={question.featured} aria-label={question.featured ? t("Unfeature") : t("Feature")} data-tip={question.featured ? t("Unfeature") : t("Feature: highlighted on people's phones")} onclick={() => audienceRoom.moderate(question.id, "feature")}><Icon name="star" size={14} /></button>
                  <button type="button" class="icon-btn sm" aria-label={t("Hide")} data-tip={t("Hide from people's phones")} onclick={() => audienceRoom.moderate(question.id, "hide")}><Icon name="eye-off" size={14} /></button>
                  <button type="button" class="icon-btn sm" aria-label={t("Archive")} data-tip={t("Archive: put away for good")} onclick={() => audienceRoom.moderate(question.id, "archive")}><Icon name="folder" size={14} /></button>
                  </span>
                {:else}
                  <button type="button" class="btn" onclick={() => audienceRoom.moderate(question.id, question.hidden ? "show" : "restore")}>{t("Bring back")}</button>
                {/if}
              </div>
            </div>
          </li>
        {:else}
          <li class="empty">{filter === "waiting" ? t("No questions waiting. Put the QR code on the screen to invite some.") : t("Nothing here.")}</li>
        {/each}
      </ol>
    {:else}
      <GamesTab />
    {/if}

</aside>

<style>
  .audience { position: fixed; top: 0; right: 0; bottom: 0; z-index: 30; width: min(var(--drawer-w, 420px), 100vw); display: flex; flex-direction: column; align-items: stretch; text-align: left; gap: 12px; padding: 16px; overflow: auto; background: var(--panel); color: var(--ink); border-left: 1px solid var(--line); box-shadow: -24px 0 60px rgb(0 0 0 / 0.35); font-size: 13px; }
  .audience > :global(*) { width: 100%; flex: none; }
  .audience.wide { left: 0; width: auto; z-index: 60; padding: 20px max(20px, calc((100vw - 1100px) / 2)); border-left: 0; box-shadow: none; }
  .head-tools { display: flex; gap: 2px; }
  .heading { display: grid; gap: 10px; position: sticky; top: 0; z-index: 2; background: var(--panel); box-shadow: 0 -16px 0 var(--panel); }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 { margin: 0; font-size: 18px; font-weight: 750; }
  .icon-btn { display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); cursor: pointer; }
  .icon-btn:hover { background: color-mix(in srgb, currentColor 10%, transparent); color: var(--ink); }
  .start { margin: 0; padding: 4px 0; color: var(--muted); line-height: 1.5; }
  .error { margin: 0; color: var(--danger, #ff6b5e); font-size: 12.5px; }
  .room { border: 1px solid var(--line); border-radius: 12px; background: var(--field); }
  .room-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 9px 10px; }
  .room-status { display: grid; gap: 4px; }
  .code { font-size: 16px; font-weight: 750; letter-spacing: 0.1em; }
  .people { display: flex; align-items: center; gap: 5px; color: var(--muted); font-size: 12px; }
  .room-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .room-error { padding: 0 10px 8px; }
  .room-options { border-top: 1px solid var(--line); }
  .room-options > summary { display: flex; align-items: center; gap: 7px; min-height: 34px; padding: 4px 10px; list-style: none; color: var(--muted); font-size: 12px; font-weight: 650; cursor: pointer; }
  .room-options > summary::-webkit-details-marker { display: none; }
  .room-options > summary:hover, .room-options[open] > summary { color: var(--ink); }
  .room-options > summary :global(svg:last-child) { margin-left: auto; }
  .room-options[open] > summary :global(svg:last-child) { transform: rotate(180deg); }
  .options { display: grid; gap: 8px; padding: 0 10px 10px; }
  .join { display: flex; gap: 10px; align-items: center; }
  .qr { flex: none; width: 76px; height: 76px; padding: 5px; border-radius: 7px; background: #fff; }
  .join-link { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; user-select: text; }
  .link { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
  .btn { min-height: 29px; padding: 4px 9px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: var(--ink); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
  .room-actions .btn { display: inline-flex; align-items: center; gap: 5px; }
  .btn:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  .btn.accent { border-color: transparent; background: var(--accent); color: var(--on-accent, #fff); }
  .close-room { justify-self: start; color: var(--danger-text, var(--danger, #ff6b5e)); }
  .share { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; }
  .share-head { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
  .share-head span { display: grid; gap: 2px; }
  .share-head strong { font-size: 13px; }
  .share-head em { font-style: normal; color: var(--muted); font-size: 12px; line-height: 1.4; }
  .tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; padding: 3px; border: 1px solid var(--line); border-radius: 10px; background: var(--field); }
  .tabs button { display: flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; padding: 3px 7px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--muted); font: inherit; font-size: 12px; font-weight: 680; cursor: pointer; }
  @media (min-width: 680px) { .wide .tabs { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  .tabs button:hover { color: var(--ink); }
  .tabs button.on { background: var(--panel); border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); color: var(--ink); }
  .tabs b { padding: 0 5px; border-radius: 999px; background: var(--accent); color: var(--on-accent, #fff); font-size: 11px; }
  .private-note { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--muted); font-size: 12px; line-height: 1.4; }
  .reactions { align-items: center; }
  .reaction { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); font-size: 13px; }
  .reaction b { font-variant-numeric: tabular-nums; }
  .reaction.quiet { opacity: 0.5; }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .q-tools { display: grid;
 gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; }
  .switches { display: flex; flex-wrap: wrap; gap: 8px 18px; color: var(--muted); }
  .switches label { display: flex; align-items: center; gap: 6px; }
  .filters { display: flex; flex-wrap: wrap; gap: 6px; }
  .filters button { height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 999px; background: transparent; color: var(--muted); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
  .filters button span { margin-left: 4px; opacity: 0.7; }
  .filters button.on { border-color: transparent; background: var(--ink); color: var(--panel); }
  .find { display: flex; gap: 8px; }
  .search { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 8px 0 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--field, transparent); color: var(--muted); cursor: text; }
  .search:focus-within { border-color: var(--accent); color: var(--ink); }
  .search input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 13px; outline: none; }
  .search .clear { display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer; }
  .search .clear:hover { background: color-mix(in srgb, currentColor 10%, transparent); color: var(--ink); }
  .find select { flex: none; width: auto; height: 38px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--field, transparent); color: inherit; font: inherit; font-size: 12.5px; }
  .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .list > li { display: flex; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--field, rgb(255 255 255 / 0.02)); }
  .list > li.pinned { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .list > li.featured { border-color: #f2c46b; }
  .list > li.onscreen { box-shadow: inset 3px 0 0 var(--accent); }
  .votes { flex: none; display: grid; justify-items: center; align-content: start; gap: 0; width: 34px; padding-top: 2px; color: var(--muted); }
  .votes b { color: var(--ink); font-size: 16px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .q-body { flex: 1; min-width: 0; display: grid; gap: 6px; }
  .text { margin: 0; font-size: 15px; font-weight: 550; line-height: 1.45; overflow-wrap: anywhere; }
  .q-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; color: var(--muted); font-size: 11.5px; }
  .tag { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 12%, transparent); font-weight: 700; }
  .tag.gold { color: #f2c46b; }
  .tag.good { color: var(--good, #3ccf7a); }
  .tag.accent { color: var(--accent-text); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 2px; }
  .actions .btn { display: inline-flex; align-items: center; gap: 5px; }
  .actions .btn.on { color: var(--good, #3ccf7a); border-color: color-mix(in srgb, var(--good, #3ccf7a) 50%, var(--line)); }
  .more-actions { display: inline-flex; gap: 2px; margin-left: auto; }
  .icon-btn.sm { width: 28px; height: 28px; }
  .icon-btn.on { color: var(--accent-text); }
  .next-up { display: grid; gap: 4px; width: 100%; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line)); border-radius: 12px; background: color-mix(in srgb, var(--accent) 8%, transparent); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
  .next-up span { display: inline-flex; align-items: center; gap: 6px; color: var(--accent-text); font-size: 12px; font-weight: 750; }
  .next-up em { font-style: normal; font-size: 13.5px; line-height: 1.4; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .next-up:hover { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .empty { color: var(--muted); text-align: center; padding: 20px 8px; }
</style>
