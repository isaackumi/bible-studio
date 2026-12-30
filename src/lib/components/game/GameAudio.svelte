<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { GameScreenData } from "../../domain/game-screen";
  import { pickTimeline } from "../../domain/picker";
  import { GameSound, sanitizeMusicStyle } from "../../game/sounds";

  let { data, outputId = "", prepare = false }: { data: GameScreenData | null; outputId?: string; prepare?: boolean } = $props();
  const sound = new GameSound();
  onDestroy(() => sound.close());

  export function enable() {
    return sound.resume();
  }

  function onInteraction(event: MouseEvent) {
    if (prepare && event.target instanceof Element && event.target.closest(".audience")) void sound.resume();
    else if (data?.sounds) sound.wake();
  }

  $effect(() => sound.setOutput(outputId));

  let now = $state(Date.now());
  const timed = $derived(data?.sounds === true && data.stage === "question");
  $effect(() => {
    if (!timed) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 200);
    return () => clearInterval(timer);
  });

  let lastKey = "";
  let lastTick: number | null = null;
  let lastRead: number | null = null;
  let joined = 0;

  $effect(() => {
    const game = data;
    sound.setMuted(!game?.sounds);
    if (!game?.sounds) {
      sound.stop();
      lastKey = "";
      return;
    }
    sound.setStyle(sanitizeMusicStyle(game.musicStyle));
    const fresh = game.key !== lastKey;
    if (fresh) {
      lastKey = game.key;
      lastTick = null;
      lastRead = null;
      joined = game.joined.length;
    }

    if (game.stage === "lobby") {
      sound.play(game.music === false ? "none" : "lobby");
      if (!fresh && game.joined.length > joined) sound.pop();
      joined = game.joined.length;
    } else if (game.stage === "question") {
      const time = Math.max(Date.now(), now);
      if (game.opensAt && game.opensAt > time) {
        sound.stop();
        const left = Math.ceil((game.opensAt - time) / 1000);
        if (left !== lastRead) sound.tick();
        lastRead = left;
      } else {
        const left = game.endsAt ? Math.max(0, Math.ceil((game.endsAt - time) / 1000)) : null;
        sound.play(game.music === false || left === 0 ? "none" : "question");
        sound.urgent(left !== null && left <= 5);
        if (left !== null && left !== lastTick) {
          if (left === 0) sound.gong();
          else if (left <= 5) sound.tick();
        }
        lastTick = left;
      }
    } else {
      sound.stop();
      if (fresh) {
        if (game.stage === "podium") sound.fanfare();
        if (game.stage === "leaderboard") sound.drumroll();
        if (game.stage === "results" || game.stage === "groups") sound.chime();
      }
    }
  });

  const spin = $derived(data?.sounds && data.stage === "pick" ? data.pick?.spin : undefined);
  $effect(() => {
    if (!spin || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const pick = untrack(() => data?.pick);
    if (!pick?.names.length) return;
    const timers = pickTimeline(pick.winners.length).flatMap(({ start, roll, reveal }) => [
      setTimeout(() => sound.drumroll(roll), start),
      setTimeout(() => sound.fanfare(), reveal),
    ]);
    return () => timers.forEach(clearTimeout);
  });
</script>

<svelte:window onclick={onInteraction} />
