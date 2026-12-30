import type { NoiseFilter } from "../domain/types";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isDesktop } from "../platform/runtime";
import { t } from "../i18n/core";
import { computerOs, type ComputerOs } from "../platform/os";

/** `blocked` (Windows): which privacy switch is off when the microphone is "denied". */
export type ListenAccess = { microphone: string; speech: string; blocked?: string };

/** Why listening could not run. The desk shows a different state for each. */
export type ListenErrorKind = "denied" | "no-mic" | "unsupported" | "network" | "failed";

export type ListenHandlers = {
  /** `latest` is the newest phrase on its own (commands are parsed from it); `text` may carry earlier words. */
  onHeard: (text: string, final: boolean, alternatives: string[], latest: string) => void;
  onError: (message: string, kind: ListenErrorKind) => void;
  onEnd: () => void;
  onLevel?: (level: number) => void;
  onStatus?: (message: string) => void;
};

/** Consecutive Web Speech "network" errors before listening gives up instead of looping silently. */
export const NETWORK_RETRIES = 3;

/** Where the computer's settings for the microphone live. */
export type PrivacyPane = "microphone" | "speech" | "screen" | "sound";

export function onWindows(): boolean {
  return computerOs() === "windows";
}

/** Where to allow the microphone again on this computer, after it was refused. */
export function micAllowHint(desktop = isDesktop(), os: ComputerOs = computerOs()): string {
  if (os === "windows") {
    return desktop
      ? t("Allow it in Windows Settings › Privacy & security › Microphone: turn on Let desktop apps access your microphone.")
      : t("Allow it in the browser's site settings, and in Windows Settings › Privacy & security › Microphone.");
  }
  if (os === "mac") {
    return desktop
      ? t("Allow it in System Settings › Privacy & Security › Microphone: turn on Church Studio.")
      : t("Allow it in the browser's site settings, and in System Settings › Privacy & Security › Microphone.");
  }
  return t("Allow it in the browser's site settings and the computer's privacy settings.");
}

/** Windows never asks a desktop app for the microphone: each switch that blocks it is named. */
function windowsMessage(access: ListenAccess): string | null {
  if (access.microphone === "none") {
    return t("Windows found no microphone. Plug one in, or choose it under Settings › System › Sound › Input.");
  }
  if (access.microphone !== "denied") return null;
  switch (access.blocked) {
    case "policy":
      return t("This computer's administrator turned off the microphone for apps. Ask them to allow it.");
    case "device":
      return t("Windows has the microphone turned off. In Settings › Privacy & security › Microphone, turn on Microphone access.");
    case "apps":
      return t("Windows keeps apps from the microphone. In Settings › Privacy & security › Microphone, turn on Let apps access your microphone.");
    default:
      return t("Windows keeps desktop apps from the microphone. In Settings › Privacy & security › Microphone, turn on Let desktop apps access your microphone.");
  }
}

export function accessMessage(access: ListenAccess, windows = onWindows(), systemSpeech = true): string | null {
  if (windows) return windowsMessage(access);
  if (access.microphone === "denied") {
    return t("macOS blocked the microphone. In System Settings → Privacy & Security → Microphone, turn on Church Studio.");
  }
  if (systemSpeech && access.speech === "denied") {
    return t("macOS blocked Speech Recognition. In System Settings → Privacy & Security → Speech Recognition, turn on Church Studio.");
  }
  return null;
}

/** The settings page that fixes the last refusal: Sound when Windows found no microphone. */
let fixPane: PrivacyPane = "microphone";

/**
 * What a desktop listening failure means, from what the helper or the core said: blocked, a
 * microphone that would not open or went away, or `otherwise`. Also points the settings button at
 * the page that fixes it.
 */
export function nativeErrorKind(text: string, otherwise: ListenErrorKind = "failed"): ListenErrorKind {
  const kind = /denied|not authori[sz]ed|privacy/i.test(text) ? "denied" : /microphone/i.test(text) ? "no-mic" : otherwise;
  fixPane = kind === "no-mic" ? "sound" : "microphone";
  return kind;
}

/** Ask for (macOS) or check (Windows) the microphone before listening. Null when it may be used. */
export async function prepareListening(systemSpeech = true): Promise<{ message: string; kind: ListenErrorKind } | null> {
  if (!isDesktop()) return null;
  try {
    const access = await invoke<ListenAccess>("request_listen_access", { systemSpeech });
    const message = accessMessage(access, onWindows(), systemSpeech);
    if (!message) return null;
    const missing = access.microphone === "none";
    fixPane = missing ? "sound" : systemSpeech && access.microphone !== "denied" && access.speech === "denied" ? "speech" : "microphone";
    return { message, kind: missing ? "no-mic" : "denied" };
  } catch (error) {
    return { message: error instanceof Error ? error.message : String(error), kind: "denied" };
  }
}

/** The computer's privacy settings at the microphone, or at the page that fixed the last refusal. */
export async function openPrivacySettings(pane: PrivacyPane = fixPane): Promise<void> {
  if (!isDesktop()) return;
  await invoke("open_privacy_settings", { pane });
}

type SpeechRec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean; length: number }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function engine(): (new () => SpeechRec) | null {
  const speech = window as Window & { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return speech.SpeechRecognition ?? speech.webkitSpeechRecognition ?? null;
}

export function micAvailable(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

export function speechAvailable(): boolean {
  return typeof window !== "undefined" && (engine() !== null || micAvailable());
}

/** Keep listening through silence. Stop only when the operator stops or the OS refuses the mic. */
export function shouldRestartListening(reason: "end" | "error", error?: string): boolean {
  if (reason === "error" && (error === "not-allowed" || error === "service-not-allowed" || error === "audio-capture")) {
    return false;
  }
  return true;
}

function rms(samples: Uint8Array): number {
  let total = 0;
  for (const sample of samples) {
    const centered = (sample - 128) / 128;
    total += centered * centered;
  }
  return Math.min(1, Math.sqrt(total / samples.length) * 4);
}

type NativePhrase = { kind: string; text?: string; final?: boolean; alternatives?: string[] | string; value?: number; message?: string };

const TRANSCRIPT_WORDS = 48;

function recentWords(text: string): string {
  return text.split(/\s+/).filter(Boolean).slice(-TRANSCRIPT_WORDS).join(" ");
}

/**
 * SpeechTranscriber grows a volatile guess, then commits it as short final pieces.
 * Keep the pieces and show the latest guess after them, so a fragment is never the whole phrase.
 */
export function stitchTranscript(
  committed: string,
  update: { text: string; final: boolean; alternatives: string[] },
): { committed: string; text: string; alternatives: string[] } {
  const piece = update.text.trim();
  const options = [...new Set(update.alternatives.map((item) => item.trim()).filter(Boolean))];
  if (update.final) {
    const next = recentWords(`${committed} ${piece}`);
    const alternatives = (options.length ? options : [piece]).map((option) => recentWords(`${committed} ${option}`));
    return { committed: next, text: next, alternatives: [...new Set(alternatives)] };
  }
  const spoken = recentWords(`${committed} ${piece}`);
  const alternatives = [...new Set([spoken, ...options.map((option) => recentWords(`${committed} ${option}`))])];
  return { committed, text: spoken, alternatives };
}

/** The recognizers on this computer: the system's, Whisper ("accurate") and Parakeet. */
export type LocalEngine = "system" | "accurate" | "parakeet";

/** macOS Listen uses the system lecture model. The browser keeps Web Speech. */
export function startNativeListening(handlers: ListenHandlers, filter: NoiseFilter = "off", words: string[] = [], engine: LocalEngine = "system"): () => void {
  let detach = () => {};
  let stopped = false;
  let ended = false;
  let committed = "";
  // Lines from an earlier run (its helper still sends a final "end") are ignored.
  const run = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  const end = () => {
    if (ended) return;
    ended = true;
    handlers.onEnd();
  };
  const subscribed = listen<{ run: number; line: string }>("listen-phrase", (event) => {
    if (event.payload?.run !== run) return;
    let message: NativePhrase;
    try {
      message = JSON.parse(event.payload.line) as NativePhrase;
    } catch {
      return;
    }
    if (message.kind === "phrase" && message.text) {
      const stitched = stitchTranscript(committed, {
        text: message.text,
        final: Boolean(message.final),
        // PowerShell writes a one-item list as plain text; accept both.
        alternatives: (Array.isArray(message.alternatives) ? message.alternatives : typeof message.alternatives === "string" ? [message.alternatives] : []).filter(Boolean),
      });
      committed = stitched.committed;
      handlers.onHeard(stitched.text, Boolean(message.final), stitched.alternatives, message.text.trim());
    } else if (message.kind === "level" && typeof message.value === "number") {
      handlers.onLevel?.(message.value);
    } else if (message.kind === "status" && message.message) {
      handlers.onStatus?.(message.message);
    } else if (message.kind === "error") {
      const text = message.message || t("Listening stopped.");
      handlers.onError(text, nativeErrorKind(text));
      end();
    } else if (message.kind === "end") {
      end();
    }
  });
  // Subscribe before starting, so the first phrases are not lost.
  void subscribed
    .then((unlisten) => {
      if (stopped) unlisten();
      else detach = unlisten;
      if (stopped) return;
      return invoke("start_sermon_listen", { run, filter, words, engine });
    })
    .catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      handlers.onError(text, nativeErrorKind(text, "unsupported"));
      end();
    });
  return () => {
    stopped = true;
    detach();
    void invoke("stop_sermon_listen");
  };
}

/** In a browser the Noise filter turns on the browser's own noise suppression. */
export function startListening(handlers: ListenHandlers, filter: NoiseFilter = "off"): () => void {
  let stopped = false;
  let networkErrors = 0;
  /** Finished pieces of speech, kept across results and recognizer restarts (last 48 words). */
  let committed = "";
  let rec: SpeechRec | null = null;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let frame = 0;
  let restartTimer = 0;

  const stopTracks = () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (restartTimer) window.clearTimeout(restartTimer);
    restartTimer = 0;
    void context?.close();
    context = null;
  };

  const stopRec = () => {
    if (!rec) return;
    rec.onend = null;
    rec.onerror = null;
    rec.onresult = null;
    try {
      rec.stop();
    } catch {
      /* already stopped */
    }
    rec = null;
  };

  const startRec = () => {
    if (stopped) return;
    const Ctor = engine();
    if (!Ctor) return;
    stopRec();
    const next = new Ctor();
    next.lang = "en-US";
    next.continuous = true;
    next.interimResults = true;
    next.maxAlternatives = 5;
    next.onresult = (event) => {
      // Chrome splits speech into pieces ("first corinthians" | "thirteen four"). Keep the
      // finished pieces, like the desktop path, so a reference said across two is still whole.
      let interim: { text: string; alternatives: string[]; latest: string } | null = null;
      for (let at = event.resultIndex; at < event.results.length; at += 1) {
        const result = event.results[at];
        if (!result) continue;
        const alternatives: string[] = [];
        for (let index = 0; index < result.length; index += 1) {
          const phrase = result[index]?.transcript?.trim();
          if (phrase) alternatives.push(phrase);
        }
        if (alternatives.length === 0) continue;
        const latest = alternatives[0]!;
        const stitched = stitchTranscript(committed, { text: latest, final: result.isFinal, alternatives });
        // Keep the bare alternatives too, so a command heard second-best still counts. A result
        // event can commit several phrases at once; each one is needed for lyrics and captions.
        const choices = [...new Set([...stitched.alternatives, ...alternatives])];
        networkErrors = 0;
        if (result.isFinal) {
          committed = stitched.committed;
          handlers.onHeard(stitched.text, true, choices, latest);
          interim = null;
        } else {
          interim = { text: stitched.text, alternatives: choices, latest };
        }
      }
      if (interim) handlers.onHeard(interim.text, false, interim.alternatives, interim.latest);
    };
    next.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      const fail = (message: string, kind: ListenErrorKind) => {
        stopped = true;
        handlers.onError(message, kind);
        stopRec();
        stopTracks();
        handlers.onEnd();
      };
      if (event.error === "network") {
        networkErrors += 1;
        if (networkErrors >= NETWORK_RETRIES) {
          fail("Speech recognition lost its connection. This browser sends audio to an online service; check the network, then listen again.", "network");
        }
        return;
      }
      if (!shouldRestartListening("error", event.error)) {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          fail(`${t("The microphone or speech recognition is blocked for this site.")} ${micAllowHint()} ${t("Then listen again.")}`, "denied");
        } else if (event.error === "audio-capture") {
          fail(t("No microphone is available. Connect one, then listen again."), "no-mic");
        } else {
          fail(t("Listening stopped."), "failed");
        }
      }
    };
    next.onend = () => {
      rec = null;
      if (stopped) {
        handlers.onEnd();
        return;
      }
      if (!shouldRestartListening("end")) return;
      restartTimer = window.setTimeout(startRec, 160);
    };
    rec = next;
    try {
      next.start();
    } catch (error) {
      handlers.onError(error instanceof Error ? error.message : "Listening could not start.", "failed");
      stopped = true;
      stopTracks();
      handlers.onEnd();
    }
  };

  const watchLevel = () => {
    if (!stream || stopped) return;
    const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    context = new AudioCtx();
    void context.resume();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    // The meter is drawn at most ~15 times a second, and only when the level moved: the desk
    // would otherwise redraw at 60 Hz for the whole sermon.
    let lastAt = 0;
    let lastLevel = -1;
    const tick = () => {
      if (stopped) return;
      const now = performance.now();
      if (now - lastAt >= 66) {
        lastAt = now;
        analyser.getByteTimeDomainData(samples);
        const level = rms(samples);
        if (Math.abs(level - lastLevel) >= 0.01) {
          lastLevel = level;
          handlers.onLevel?.(level);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
  };

  // Without a recognizer, a level meter alone would look like listening. Say so and stop.
  if (!engine()) {
    handlers.onError(
      t("This browser cannot turn speech into words. Use Chrome or Edge, or the Church Studio desktop app."),
      "unsupported",
    );
    handlers.onEnd();
    return () => {};
  }

  const begin = (next: MediaStream | null) => {
    if (stopped) {
      next?.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = next;
    if (stream) watchLevel();
    startRec();
  };

  if (micAvailable()) {
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: filter !== "off", autoGainControl: true } })
      .then((next) => begin(next))
      .catch((error: unknown) => {
        if (stopped) return;
        const name = error && typeof error === "object" && "name" in error ? String((error as { name: string }).name) : "";
        stopped = true;
        stopTracks();
        if (name === "NotFoundError" || name === "OverconstrainedError") {
          handlers.onError(t("No microphone is available. Connect one, then listen again."), "no-mic");
        } else {
          handlers.onError(`${t("The microphone is blocked for this window.")} ${micAllowHint()} ${t("Then listen again.")}`, "denied");
        }
        handlers.onEnd();
      });
  } else {
    begin(null);
  }

  return () => {
    stopped = true;
    stopRec();
    stopTracks();
  };
}

/** Accurate listening's model (Whisper, on this computer): installed, downloading, its size. */
export type AccurateModel = { installed: boolean; downloading: boolean; bytes: number; unsupported?: boolean };
export type AccurateProgress = { received: number; total: number; done: boolean; error: string | null };

export async function accurateModel(): Promise<AccurateModel> {
  if (!isDesktop()) return { installed: false, downloading: false, bytes: 0, unsupported: true };
  // An older processor cannot run it: the download is not offered at all.
  const status = await invoke<AccurateModel & { supported?: boolean }>("whisper_status");
  return { installed: status.installed, downloading: status.downloading, bytes: status.bytes, unsupported: status.supported === false };
}

/** Download the model; `onProgress` hears each step and the end (with an error, if it failed). */
export async function downloadAccurateModel(onProgress: (progress: AccurateProgress) => void): Promise<() => void> {
  const unlisten = await listen<AccurateProgress>("whisper-download", (event) => onProgress(event.payload));
  await invoke("whisper_download");
  return unlisten;
}

export const cancelAccurateModel = () => invoke("whisper_cancel");
export const deleteAccurateModel = () => invoke("whisper_delete");

/**
 * Parakeet listening's model (NVIDIA Parakeet, on this computer): as Accurate's, plus `reason`
 * when this computer cannot carry it (too little memory, too few cores, an Intel Mac).
 */
export type ParakeetModel = AccurateModel & { reason?: string | null };

export async function parakeetModel(): Promise<ParakeetModel> {
  if (!isDesktop()) return { installed: false, downloading: false, bytes: 0, unsupported: true };
  const status = await invoke<ParakeetModel & { supported?: boolean }>("parakeet_status");
  return { installed: status.installed, downloading: status.downloading, bytes: status.bytes, unsupported: status.supported === false, reason: status.reason ?? null };
}

export async function downloadParakeetModel(onProgress: (progress: AccurateProgress) => void): Promise<() => void> {
  const unlisten = await listen<AccurateProgress>("parakeet-download", (event) => onProgress(event.payload));
  try {
    await invoke("parakeet_download");
  } catch (error) {
    unlisten();
    throw error;
  }
  return unlisten;
}

export const cancelParakeetModel = () => invoke("parakeet_cancel");
export const deleteParakeetModel = () => invoke("parakeet_delete");
