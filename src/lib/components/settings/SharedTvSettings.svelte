<script lang="ts">
  import { onMount } from "svelte";
  import { sharedTv } from "../../app/shared-tv.svelte";
  import { t } from "../../i18n/core";

  let code = $state("");

  onMount(() => {
    void sharedTv.refresh();
    const timer = setInterval(() => void sharedTv.refresh(), 1500);
    return () => clearInterval(timer);
  });

</script>

<p class="section-label">{t("Shared TV")}</p>
<section class="rows">
  <div class="row">
    <label class="row-copy" for="shared-tv-name">
      <strong>{t("Presenter name")}</strong>
      <span>{t("Other operators see this name when you take the TV live.")}</span>
    </label>
    <input id="shared-tv-name" type="text" maxlength="60" bind:value={sharedTv.name} onchange={sharedTv.rememberName} />
  </div>
  {#if sharedTv.pairing}
    {@const pairing = sharedTv.pairing}
    <div class="row">
      <div class="row-copy">
        <strong>{t("TV bookmark")}</strong>
        <span>{pairing.url}</span>
        <span>{t("Press Go live on any paired computer to send its Preview to this TV.")}</span>
        <span>{t("Save this original address in the TV browser. The TV needs internet access to coordinate changes, and each presenting computer must be reachable from the TV over Wi-Fi.")}</span>
      </div>
    </div>
    <div class="row">
      <div class="row-copy">
        <strong>{t("Pairing code for other computers")}</strong>
        <span>{pairing.code}-{pairing.invite}</span>
        <span>{t("Anyone with this code can take this TV live. Share it with your operators.")}</span>
      </div>
    </div>
    <div class="row">
      <div class="row-copy" aria-live="polite">
        <strong>{sharedTv.live ? t("Presenter · {name}", { name: sharedTv.live.name }) : t("Shared TV")}</strong>
        {#if sharedTv.pending}<span>{t("Waiting for the TV to load {name}", { name: sharedTv.pending.name })}</span>{/if}
      </div>
      <button type="button" class="btn primary" disabled={sharedTv.busy || !!sharedTv.requested} onclick={() => void sharedTv.take()}>{t("Take Live")}</button>
      <button type="button" class="btn" disabled={sharedTv.busy} onclick={sharedTv.leave}>{t("Forget on this computer")}</button>
    </div>
  {:else}
    <div class="row">
      <div class="row-copy">
        <strong>{t("Set up a shared TV")}</strong>
        <span>{t("Create one bookmark for the TV, then pair the computers that can present on it.")}</span>
      </div>
      <button type="button" class="btn" disabled={sharedTv.busy || !sharedTv.name.trim()} onclick={() => void sharedTv.create(sharedTv.name)}>{t("Set up")}</button>
    </div>
    <form class="row" onsubmit={(event) => { event.preventDefault(); void sharedTv.join(code); }}>
      <label class="row-copy" for="shared-tv-code"><strong>{t("Join a shared TV")}</strong><span>{t("Joining keeps the current presenter live.")}</span></label>
      <input id="shared-tv-code" type="text" autocomplete="off" spellcheck="false" bind:value={code} />
      <button class="btn" disabled={sharedTv.busy || !code.trim()}>{t("Join")}</button>
    </form>
  {/if}
  {#if sharedTv.error}<div class="row"><p role="alert">{sharedTv.error}</p></div>{/if}
</section>

<style>
  input { min-width: 0; padding: 6px 8px; }
  span { overflow-wrap: anywhere; }
</style>
