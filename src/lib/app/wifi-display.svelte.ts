// The audience screen on a TV browser over the church's own Wi-Fi: the desk's local server (the one
// the phone remote uses) serves the app at /?lan=1 and the newest Program, so a TV with a browser
// shows the screen without an HDMI cable or the internet. Words, songs, scripture, and pictures and
// videos from Media show (the desk streams files in parts, as Safari and Apple TV need for video).

import { invoke } from "@tauri-apps/api/core";
import { serverCall, SITE_URL } from "../domain/billing";
import { api } from "../db/api";
import { lanSafe } from "../display/lan-safe";
import { WIFI_SCREEN } from "../display/screens";
import { presentQr } from "../domain/overlays";
import { t } from "../i18n/core";
import { session } from "./session.svelte";
import { audienceRoom } from "./rooms.svelte";

const KEY = "cs-wifi-display";
/** This computer's TV link (church-studio…/tv/CODE) and the key that moves it. */
const LINK_KEY = "cs-tv-link";
/** The network a TV last showed the screen on: said when this computer is on another one. */
const TV_NETWORK_KEY = "cs-tv-network";

export type NetworkInfo = { kind: "wifi" | "wired" | "unknown"; name: string | null; hidden: boolean };

class WifiDisplay {
  /** Program is going to TV browsers on this Wi-Fi. */
  on = $state(false);
  /** The address a TV opens (http://<this computer>:17891/?lan=1). */
  url = $state("");
  /** TV browsers showing the screen now. */
  watching = $state(0);
  get playsGameSound(): boolean {
    return this.on && this.watching > 0 && audienceRoom.soundOnTv;
  }
  error = $state("");
  /** The address to bookmark on the TV once: it follows this computer when its Wi-Fi address changes. */
  link = $state("");
  /** The network this computer is on now (its Wi-Fi name, once the system shares it). */
  network = $state<NetworkInfo | null>(null);
  /** The Wi-Fi a TV last showed the screen on. */
  tvNetwork = $state(this.remembered());

  private remembered(): string {
    try {
      return localStorage.getItem(TV_NETWORK_KEY) ?? "";
    } catch {
      return "";
    }
  }

  /** Read the network's name again (after Location is allowed, or the computer changed network). */
  readNetwork = async () => {
    this.network = await invoke<NetworkInfo>("network_name").catch(() => null);
  };

  /** Let the system share the Wi-Fi name: macOS asks to allow Location; Windows opens its Location settings. */
  allowNetworkName = async () => {
    if (/Windows/i.test(navigator.userAgent)) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl("ms-settings:privacy-location").catch(() => {});
    } else await invoke("network_allow_location").catch(() => {});
    // The answer comes from a system dialog: look again for a little while.
    for (let i = 0; i < 10 && this.network?.hidden !== false; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await this.readNetwork();
    }
  };
  private stopWatching: (() => void) | null = null;
  private starting: Promise<void> | null = null;
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private countTimer: ReturnType<typeof setInterval> | undefined;
  private beatTimer: ReturnType<typeof setInterval> | undefined;
  private writes = Promise.resolve();
  private sent: { frame: string; folderPicture: string | null } | null = null;
  private advertised = "";
  private syncing = false;
  private lookup: Promise<void> | null = null;

  /** Turned on before: on again after a restart, so a TV left on picks the screen back up. */
  resume = () => {
    try {
      // On before, or a screen is a TV on the Wi-Fi (Settings › Screens): it needs the screen sent.
      if (localStorage.getItem(KEY) === "1" || (session.workspace.screens ?? []).some((screen) => screen.displayKey === WIFI_SCREEN)) void this.start();
    } catch {
      // Storage blocked: stays off.
    }
  };

  toggle = () => (this.on ? this.stop() : this.start());

  start = () => {
    if (this.on) return Promise.resolve();
    this.starting ??= this.startOutput().finally(() => { this.starting = null; });
    return this.starting;
  };

  private async startOutput() {
    let status = await api.startRemoteLan();
    for (let i = 0; i < 8 && !status.listening; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      status = await api.remoteLanStatus();
    }
    if (!status.listening) {
      this.error = status.error || t("This computer is not on a network a TV can reach.");
      return;
    }
    this.error = "";
    this.url = status.url ? `${new URL(status.url).origin}/?lan=1` : "";
    this.on = true;
    void this.syncAddress();
    void this.readNetwork();
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // Not remembered: fine.
    }
    // Every change to Program goes out (the newest wins); a TV asks for it about once a second.
    this.stopWatching = $effect.root(() => {
      $effect(() => {
        const { frame, folderPicture } = this.programPacket();
        clearTimeout(this.sendTimer);
        this.sendTimer = setTimeout(() => {
          void this.writeScreen(frame, folderPicture).catch((error) => {
            this.error = error instanceof Error ? error.message : String(error);
          });
        }, 120);
      });
    });
    // Program may stay the same a long while: every ten seconds this says the app is still drawing
    // it, so a TV can tell a still screen from a computer whose app has stopped.
    this.beatTimer = setInterval(() => {
      if (this.sent) void invoke("lan_screen_beat").catch(() => {});
      void this.syncAddress();
    }, 10_000);
    this.countTimer = setInterval(() => {
      void invoke<number>("lan_screen_watching")
        .then((n) => {
          this.watching = n;
          // A TV is showing it: remember the Wi-Fi it is on, to say so if this computer is elsewhere next time.
          const name = this.network?.name;
          if (n > 0 && name && name !== this.tvNetwork) {
            this.tvNetwork = name;
            try {
              localStorage.setItem(TV_NETWORK_KEY, name);
            } catch {
              // Not remembered.
            }
          }
        })
        .catch(() => {});
    }, 3000);
  }

  private programPacket() {
    const canvas = session.outputCanvas();
    const { model, sourceId } = session.live.program;
    const folderPicture = sourceId?.startsWith("picture:") ? sourceId.slice("picture:".length) : null;
    const screens = session.screensForNow().filter((screen) => screen.displayKey === WIFI_SCREEN).map(({ id, role, also, between }) => ({ id, role, also, between }));
    const gameSound = this.playsGameSound && audienceRoom.sounds && audienceRoom.gameOnScreen && audienceRoom.screenStage !== null && model.game?.sounds === true;
    const frame = JSON.stringify({ model: lanSafe(model), aspect: canvas.width / canvas.height, screens, gameSound });
    return { frame, folderPicture };
  }

  /** Make Program available before the shared TV starts loading this computer's feed. */
  publishProgram = () => {
    clearTimeout(this.sendTimer);
    const { frame, folderPicture } = this.programPacket();
    return this.writeScreen(frame, folderPicture);
  };

  stop = async () => {
    this.on = false;
    this.advertised = "";
    this.watching = 0;
    this.stopWatching?.();
    this.stopWatching = null;
    clearTimeout(this.sendTimer);
    clearInterval(this.countTimer);
    clearInterval(this.beatTimer);

    try {
      localStorage.removeItem(KEY);
    } catch {
      // Ignore.
    }
    await this.writeScreen(null, null).catch(() => {});
  };

  /** Resolve the address from the current interfaces even when the output is already running. */
  refreshAddress = () => {
    if (!this.on) return Promise.resolve();
    this.lookup ??= api.remoteLanStatus().then((status) => {
      if (this.on) this.url = status.listening && status.url ? `${new URL(status.url).origin}/?lan=1` : "";
    }).finally(() => { this.lookup = null; });
    return this.lookup;
  };

  private async syncAddress() {
    if (this.syncing || !this.on) return;
    this.syncing = true;
    try {
      await this.refreshAddress();
      const address = this.url;
      if (!this.on || !address) return;
      const { sharedTv } = await import("./shared-tv.svelte");
      await Promise.allSettled([
        this.advertised !== address ? this.refreshLink(address) : Promise.resolve(),
        sharedTv.refreshAddress(address),
      ]);
    } catch {
      // Retry on the next heartbeat if the interface or network is temporarily unavailable.
    } finally {
      this.syncing = false;
    }
  }

  /** Update the same bookmark after DHCP changes the address. Remember success so failures retry. */
  private async refreshLink(address: string) {
    let saved: { code?: string; secret?: string } = {};
    try {
      saved = JSON.parse(localStorage.getItem(LINK_KEY) ?? "{}") as typeof saved;
    } catch {
      saved = {};
    }
    if (saved.code) this.link = `${SITE_URL}/tv/${saved.code}`;
    const answer = await serverCall<{ code: string; secret: string }>("/v1/tv", { url: address, ...saved });
    if (!answer.ok) return; // No internet: the direct address still works, and the link is updated next time.
    this.link = `${SITE_URL}/tv/${answer.data.code}`;
    if (this.on) this.advertised = address;
    try {
      localStorage.setItem(LINK_KEY, JSON.stringify(answer.data));
    } catch {
      // Not kept: a new link is made next time.
    }
  }

  private writeScreen(frame: string | null, folderPicture: string | null) {
    // A handoff must wait for any older write before it publishes the new frame.
    const write = this.writes.then(async () => {
      if (frame !== null && (!this.on || (frame === this.sent?.frame && folderPicture === this.sent.folderPicture))) return;
      await invoke("lan_screen", { frame, folderPicture });
      this.sent = frame === null ? null : { frame, folderPicture };
    });
    this.writes = write.catch(() => {});
    return write;
  }

  /** The address a TV opens: the whole screen, or one screen's (Settings › Screens) with its job. */
  urlFor = (screenId?: string) => (this.url && screenId ? `${this.url}&screen=${screenId}` : this.url);

  /** The link to bookmark (the same every time), for the whole screen or one screen; the direct address until it is known. */
  linkFor = (screenId?: string) => (this.link ? (screenId ? `${this.link}?screen=${screenId}` : this.link) : this.urlFor(screenId));

  /** The address as a QR code on Preview, to scan with a TV or tablet (or type in). */
  qrOnPreview = (screenId?: string) => {
    const url = this.linkFor(screenId);
    if (!url) return;
    session.previewModel(presentQr({ theme: session.theme(), data: url, style: "rounded", dark: "#000000", light: "#ffffff", caption: `${t("Open on the TV's browser")} · ${url.replace(/^https?:\/\//, "")}` }), `wifi-display:qr:${screenId ?? "all"}`);
  };
}

export const wifiDisplay = new WifiDisplay();
