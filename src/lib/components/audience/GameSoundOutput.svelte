<script lang="ts">
  import { onDestroy } from "svelte";
  import { audienceRoom } from "../../app/rooms.svelte";
  import { session } from "../../app/session.svelte";
  import { wifiDisplay } from "../../app/wifi-display.svelte";
  import { GameSound } from "../../game/sounds";
  import { t } from "../../i18n/core";
  import { isDesktop } from "../../platform/runtime";
  import Icon from "../Icon.svelte";
  import SoundOutputPicker from "../SoundOutputPicker.svelte";

  const roomName = $derived(session.audioOutputs.find((output) => output.id === session.workspace.audio.outputId)?.label
    ?? session.roomOutputs.find((output) => output.isDefault)?.name
    ?? t("Computer default"));
  const outputName = $derived(!audienceRoom.sounds ? t("Off") : wifiDisplay.playsGameSound ? t("TV over Wi-Fi") : roomName);
  let test: GameSound | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let testing = $state(false);
  let error = $state("");

  function stopTest() {
    clearTimeout(timer);
    test?.close();
    test = null;
    testing = false;
  }

  async function testSound() {
    if (testing) {
      stopTest();
      return;
    }
    error = "";
    const sound = new GameSound();
    test = sound;
    testing = true;
    sound.setOutput(session.workspace.audio.outputId);
    const ready = await sound.resume();
    if (test !== sound) return;
    if (!ready || !sound.usingSelectedOutput) {
      stopTest();
      error = t("Could not play the test sound.");
      return;
    }
    sound.chime();
    timer = setTimeout(stopTest, 1100);
  }

  onDestroy(stopTest);
</script>

<details class="sound-output">
  <summary>
    <Icon name="sound" size={15} /> <strong>{t("Game sound output")}</strong>
    <span class="destination" title={outputName}>{outputName}</span>
    <Icon name="chevron-down" size={14} />
  </summary>
  <div class="settings">
    <label><input type="checkbox" class="switch" checked={audienceRoom.sounds} onchange={(event) => audienceRoom.setSounds(event.currentTarget.checked)} /> {t("Game sounds")}</label>
    {#if isDesktop()}
      <label><input type="checkbox" class="switch" checked={audienceRoom.soundOnTv} onchange={(event) => { stopTest(); audienceRoom.setSoundOnTv(event.currentTarget.checked); }} /> {t("Play game sound on the Wi-Fi TV")}</label>
      {#if audienceRoom.soundOnTv}
        {#if wifiDisplay.playsGameSound}
          <p>{t("When the game goes live, choose Enable game sound on the TV.")}</p>
        {:else if wifiDisplay.on}
          <p>{t("The game uses room sound until the Wi-Fi TV connects.")}</p>
        {:else}
          <button type="button" class="desk-btn" onclick={() => session.openSettings("screens")}>{t("Open Wi-Fi TV settings")}</button>
        {/if}
      {/if}
    {/if}
    {#if !wifiDisplay.playsGameSound}
      <SoundOutputPicker compact />
      <button type="button" class="desk-btn" onclick={() => void testSound()}><Icon name={testing ? "square" : "play"} size={13} /> {testing ? t("Stop") : t("Test sound")}</button>
      {#if error}<p role="alert">{error}</p>{/if}
    {/if}
  </div>
</details>

<style>
  .sound-output { width: 100%; border: 1px solid var(--line); border-radius: 10px; background: var(--field); }
  summary { display: flex; align-items: center; gap: 7px; min-height: 36px; padding: 6px 9px; list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary :global(svg) { flex: none; color: var(--muted); }
  .destination { min-width: 0; margin-left: auto; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
  .settings { display: grid; gap: 9px; padding: 9px; border-top: 1px solid var(--line); }
  .settings label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
  .settings p { margin: 0; color: var(--muted); line-height: 1.45; font-size: 12px; }
  .settings button { justify-self: start; }
</style>
