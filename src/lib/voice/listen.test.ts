import { describe, expect, it } from "vitest";
import { accessMessage, nativeErrorKind, shouldRestartListening, stitchTranscript } from "./listen";

describe("voice listen", () => {
  it("keeps listening through silence and engine restarts", () => {
    expect(shouldRestartListening("end")).toBe(true);
    expect(shouldRestartListening("error", "no-speech")).toBe(true);
  });

  it("stops when the operating system refuses the microphone", () => {
    expect(shouldRestartListening("error", "not-allowed")).toBe(false);
    expect(shouldRestartListening("error", "audio-capture")).toBe(false);
  });

  it("joins final speech pieces and keeps the words still being recognized", () => {
    let state = stitchTranscript("", { text: "has ever gone without touching the ground.", final: false, alternatives: [] });
    expect(state.text).toBe("has ever gone without touching the ground.");
    expect(state.committed).toBe("");
    state = stitchTranscript(state.committed, { text: "has", final: true, alternatives: ["has"] });
    state = stitchTranscript(state.committed, { text: "ever gone without touching the", final: true, alternatives: [] });
    state = stitchTranscript(state.committed, { text: "ground.", final: true, alternatives: ["ground"] });
    expect(state.text).toBe("has ever gone without touching the ground.");
    state = stitchTranscript(state.committed, { text: "So his", final: false, alternatives: ["So his"] });
    expect(state.text).toBe("has ever gone without touching the ground. So his");
    expect(state.committed).toBe("has ever gone without touching the ground.");
  });

  it("names the System Settings toggle when macOS has denied the mic", () => {
    expect(accessMessage({ microphone: "denied", speech: "granted" }, false)).toContain("Microphone");
    expect(accessMessage({ microphone: "granted", speech: "denied" }, false)).toContain("Speech Recognition");
    expect(accessMessage({ microphone: "granted", speech: "denied" }, false, false)).toBeNull();
    expect(accessMessage({ microphone: "denied", speech: "denied" }, false, false)).toContain("Microphone");
    expect(accessMessage({ microphone: "granted", speech: "granted" }, false)).toBeNull();
  });

  it("names the Windows switch that keeps the microphone away, since Windows never asks", () => {
    const windows = (microphone: string, blocked?: string) => accessMessage({ microphone, speech: "unsupported", blocked }, true);
    expect(windows("denied", "desktop")).toContain("Let desktop apps access your microphone");
    expect(windows("denied", "apps")).toContain("Let apps access your microphone");
    expect(windows("denied", "device")).toContain("Microphone access");
    expect(windows("denied", "policy")).toContain("administrator");
    expect(windows("none")).toContain("no microphone");
    expect(windows("granted")).toBeNull();
  });
});

describe("a reference said across two speech pieces", () => {
  it("is still found once the pieces are joined", async () => {
    const { spokenReference } = await import("./detect");
    const { stitchTranscript } = await import("./listen");
    const first = stitchTranscript("", { text: "turn to first corinthians", final: true, alternatives: [] });
    const second = stitchTranscript(first.committed, { text: "thirteen four", final: false, alternatives: [] });
    expect(spokenReference("thirteen four")).toBeNull();
    const hit = spokenReference(second.text);
    expect(hit && `${hit.bookName} ${hit.chapter}:${hit.startVerse}`).toBe("1 Corinthians 13:4");
  });
});

describe("a desktop listening failure", () => {
  it("sends a microphone that would not open to the sound settings, not privacy", () => {
    expect(nativeErrorKind("Windows could not open the microphone: The device is busy. Check it is plugged in and not muted, or choose another under Settings > Sound & voice.")).toBe("no-mic");
    expect(nativeErrorKind("Windows stopped hearing the microphone (unplugged, or taken by another app).")).toBe("no-mic");
    expect(nativeErrorKind("No microphone is available.", "unsupported")).toBe("no-mic");
  });

  it("says blocked only when something blocked it", () => {
    expect(nativeErrorKind("Windows could not open the microphone: Access is denied. Check it is plugged in.")).toBe("denied");
    expect(nativeErrorKind("Check Settings > Privacy & security.")).toBe("denied");
  });

  it("keeps what it was told for anything else", () => {
    expect(nativeErrorKind("Windows has no English speech recognizer on this PC (installed: none).")).toBe("failed");
    expect(nativeErrorKind("The Windows speech helper is missing from this install.", "unsupported")).toBe("unsupported");
  });
});
