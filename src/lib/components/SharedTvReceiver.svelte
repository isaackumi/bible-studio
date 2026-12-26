<script lang="ts">
  import { onMount } from "svelte";
  import { serverCall } from "../domain/billing";
  import { t } from "../i18n/core";

  type Source = { id: string; name: string; url: string };
  let { code }: { code: string } = $props();
  let live = $state<Source | null>(null);
  let pending = $state<Source | null>(null);
  let frames: Record<string, HTMLIFrameElement> = {};
  const slots = $derived([live, pending].filter((source): source is Source => source !== null));

  function frameUrl(source: Source) {
    const url = new URL(source.url);
    url.searchParams.set("sharedFrame", source.id);
    url.searchParams.set("parentOrigin", location.origin);
    return url.href;
  }

  onMount(() => {
    const viewer = location.hash.slice(1);
    const endpoint = `/v1/shared-tv/${code}`;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let confirming = "";

    function accept(source: Source) {
      live = source;
      if (pending?.id === source.id) pending = null;
    }

    async function poll() {
      const result = await serverCall<{ live: Source; pending?: Source }>(`${endpoint}/receiver`, { viewer });
      if (stopped) return;
      if (result.ok) {
        // A ready response may have arrived while this poll was in flight.
        if (!confirming) {
          if (!live || result.data.live.id === live.id) accept(result.data.live);
          const next = result.data.pending ?? result.data.live;
          pending = next.id === live?.id ? null : next;
        }
      }
      timer = setTimeout(poll, 1000);
    }

    async function ready(event: MessageEvent) {
      const next = pending;
      if (!next || confirming || event.data?.sharedTvReady !== next.id ||
        event.origin !== new URL(next.url).origin || event.source !== frames[next.id]?.contentWindow) return;
      confirming = next.id;
      const result = await serverCall<{ live: Source }>(`${endpoint}/ready`, { viewer, id: next.id });
      if (!stopped && result.ok) accept(result.data.live);
      // Another open copy of this TV may already have accepted the same source.
      if (!stopped && result.status === 409) {
        const status = await serverCall<{ live: Source }>(`${endpoint}/receiver`, { viewer });
        if (!stopped && status.ok && status.data.live.id === next.id) accept(status.data.live);
      }
      confirming = "";
    }

    window.addEventListener("message", ready);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("message", ready);
    };
  });
</script>

<svelte:head><title>{t("Shared TV")}</title></svelte:head>

<div class="shared-tv">
  {#if !live}
    <p>{t("Connecting to the shared TV…")}</p>
  {/if}
  {#each slots as source (source.id)}
    <iframe bind:this={frames[source.id]} src={frameUrl(source)} title={source.name}
      class:live={live?.id === source.id} aria-hidden={live?.id !== source.id}
      referrerpolicy="no-referrer" allow="autoplay; fullscreen"></iframe>
  {/each}
</div>

<style>
  .shared-tv { position: fixed; inset: 0; display: grid; place-items: center; background: #000; color: #fff; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; pointer-events: none; }
  iframe.live { opacity: 1; pointer-events: auto; }
</style>
