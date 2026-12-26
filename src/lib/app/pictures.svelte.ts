// Pictures and videos straight from a folder on this computer: no importing or copying. Choose a
// folder (a pinned one, or a place such as Pictures or a synced Google Drive), see what is in it, put
// one on Preview, step through them, or run them as a slideshow on the screen (every few seconds for
// a picture, to the end for a video, looping, with a cut or a fade). The operator stays in charge: a
// slideshow stops by itself the moment anything else goes LIVE.

import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { presentImage, presentVideo } from "../domain/present";
import type { ScreenTransition } from "../domain/types";
import { t } from "../i18n/core";
import { captionOf, cleanSlideOptions, screenTransition, slideOrder, type SlideOptions } from "../domain/slideshow";
import { isDesktop } from "../platform/runtime";
import { session } from "./session.svelte";
import { audienceRoom, whenAudienceOpens } from "./rooms.svelte";

/** A folder's `items` are the pictures and videos directly in it; `folders`, the folders in it. */
export type FolderEntry = { name: string; path: string; kind: "image" | "video" | "folder"; bytes: number; modified: number; items: number; folders?: number };
/** Where pictures usually are: Pictures, Desktop, and cloud drives synced by their own apps. */
export type Place = { name: string; path: string; kind: "pictures" | "desktop" | "google-drive" | "icloud" | "dropbox" | "onedrive" };

/** Each folder keeps its own colour (from its name), so it is found again at a glance. */
const FOLDER_COLORS = ["#f59e0b", "#3b82f6", "#10b981", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"];
export function folderColor(name: string): string {
  let hash = 0;
  for (const char of name.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FOLDER_COLORS[hash % FOLDER_COLORS.length]!;
}

/** The folders above and including this one, for a path to click back through (the last few). */
export function crumbsOf(path: string, keep = 4): Array<{ name: string; path: string }> {
  const crumbs: Array<{ name: string; path: string }> = [];
  let at: string | null = path;
  while (at && crumbs.length < keep) {
    crumbs.unshift({ name: folderName(at), path: at });
    at = parentOf(at);
  }
  return crumbs;
}

const PINNED_KEY = "church-studio:picture-folders";
const FAVORITES_KEY = "church-studio:picture-favorites";
/** Starred pictures kept at most (from any folder). */
const MOST_FAVORITES = 300;
/** The Favourites place: not a folder on disk, the starred pictures from every folder. */
export const FAVORITES = "::favorites";

/** A picture's small copy for the grid (made and kept by the desktop core), four at a time. */
const thumbs = new Map<string, Promise<string>>();
const waiting: Array<() => void> = [];
let making = 0;
export function thumbFor(path: string): Promise<string> {
  const known = thumbs.get(path);
  if (known) return known;
  const made = new Promise<string>((resolve, reject) => {
    const run = () => {
      making += 1;
      invoke<string>("picture_thumb", { path })
        .then((thumb) => resolve(convertFileSrc(thumb)), reject)
        .finally(() => {
          making -= 1;
          waiting.shift()?.();
        });
    };
    if (making < 4) run();
    else waiting.push(run);
  });
  // A picture that would not shrink (an odd file) shows itself instead, next time too.
  made.catch(() => thumbs.set(path, Promise.resolve(convertFileSrc(path))));
  thumbs.set(path, made);
  return made;
}

/** Pictures whose names hold every word typed, in any order ("easter 2024" finds "2024 Easter Sunday 3"). */
export function matchesQuery(name: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const plain = name.toLowerCase().replace(/[_\-.]+/g, " ");
  return words.every((word) => plain.includes(word));
}
/** The playlist the slideshow keeps for its own music. */
const MUSIC_KEY = "church-studio:slideshow-playlist";
const OPTIONS_KEY = "church-studio:slideshow";
const LAST_KEY = "church-studio:picture-folder";
const MOST_PINNED = 12;

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage refused: it lasts for this session.
  }
}

/** The folder a path is in ("/a/b/c" → "/a/b"), on any system. */
export function parentOf(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const at = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return at > 0 ? trimmed.slice(0, at) : null;
}

export const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

class Pictures {
  open = $state(false);
  folder = $state<string | null>(null);
  entries = $state<FolderEntry[]>([]);
  pinned = $state<string[]>(typeof localStorage === "undefined" ? [] : read<string[]>(PINNED_KEY, []));
  /** Starred pictures and videos, from any folder (kept on this computer). */
  favorites = $state<FolderEntry[]>(typeof localStorage === "undefined" ? [] : read<FolderEntry[]>(FAVORITES_KEY, []));
  /** Words to find pictures by name in the folder shown. */
  query = $state("");
  places = $state<Place[]>([]);
  error = $state("");
  loading = $state(false);
  private opening = 0;
  /** The picture on Preview (its place in the folder). */
  current = $state(-1);

  /** The church's choices (remembered), and whether one is running now. */
  slideshow = $state<SlideOptions & { running: boolean; paused: boolean }>({ ...cleanSlideOptions(typeof localStorage === "undefined" ? null : read<unknown>(OPTIONS_KEY, null)), running: false, paused: false });
  private timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The pictures this run plays: the folder's as it started, kept apart from the folder on view, so
   * browsing another folder while it runs neither changes what it shows nor starts one there.
   */
  private playing: FolderEntry[] = [];
  /** The folder the slideshow plays (shown on the panel while another folder is open). */
  playingFolder = $state<string | null>(null);
  /** The order this run plays in (places in `playing`), where it is in it, and the place on screen. */
  private sequence: number[] = [];
  private position = 0;
  private playIndex = -1;
  private countdownTimer: ReturnType<typeof setTimeout> | undefined;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  /** What the slideshow last put on Program, so it knows when the operator has taken over. */
  private shownId: string | null = null;

  /** Pictures and videos, in the order they show (and play in a slideshow). */
  readonly images = $derived(this.entries.filter((entry) => entry.kind !== "folder"));
  readonly folders = $derived(this.entries.filter((entry) => entry.kind === "folder"));

  show = () => {
    if (!session.requireFeature("media")) return;
    audienceRoom.hide();
    this.open = true;
    if (isDesktop() && !this.places.length) void invoke<Place[]>("picture_places").then((found) => (this.places = found)).catch(() => {});
    if (!this.folder && isDesktop()) {
      const last = typeof localStorage === "undefined" ? null : read<string | null>(LAST_KEY, null);
      if (last) void this.openFolder(last);
    }
  };

  hide = () => {
    this.open = false;
    // Music heard with Test was only a try: it stops with the window (a running slideshow keeps its own).
    if (session.musicAudition && !this.slideshow.running) session.endMusicAudition();
  };

  choose = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title: t("Choose a folder of pictures") });
    if (typeof picked === "string") await this.openFolder(picked);
  };

  /** The starred pictures, as if they were one folder (they stay where they are). */
  openFavorites = async () => {
    const opening = ++this.opening;
    this.loading = true;
    this.error = "";
    try {
      await invoke("picture_allow_favorites", { paths: this.favorites.map((entry) => entry.path) });
      if (opening !== this.opening) return;
      this.entries = [...this.favorites];
      this.folder = FAVORITES;
      this.current = -1;
      this.query = "";
    } catch (error) {
      if (opening === this.opening) this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (opening === this.opening) this.loading = false;
    }
  };

  isFavorite = (path: string) => this.favorites.some((entry) => entry.path === path);

  toggleFavorite = (entry: FolderEntry) => {
    this.favorites = this.isFavorite(entry.path) ? this.favorites.filter((item) => item.path !== entry.path) : [entry, ...this.favorites].slice(0, MOST_FAVORITES);
    write(FAVORITES_KEY, this.favorites);
    // Unstarred while Favourites is open: it leaves the list.
    if (this.folder === FAVORITES) this.entries = [...this.favorites];
  };

  openFolder = async (path: string) => {
    if (path === FAVORITES) return this.openFavorites();
    const opening = ++this.opening;
    this.loading = true;
    this.error = "";
    try {
      const entries = await invoke<FolderEntry[]>("picture_folder", { path });
      if (opening !== this.opening) return;
      this.entries = entries.sort((a, b) => (a.kind === b.kind ? byName.compare(a.name, b.name) : a.kind === "folder" ? -1 : 1));
      this.folder = path;
      this.current = -1;
      this.query = "";
      write(LAST_KEY, path);
    } catch (error) {
      if (opening === this.opening) this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (opening === this.opening) this.loading = false;
    }
  };

  up = () => {
    const parent = this.folder && this.folder !== FAVORITES ? parentOf(this.folder) : null;
    if (parent) void this.openFolder(parent);
  };

  togglePin = (path = this.folder) => {
    if (!path || path === FAVORITES) return;
    this.pinned = this.pinned.includes(path) ? this.pinned.filter((entry) => entry !== path) : [path, ...this.pinned].slice(0, MOST_PINNED);
    write(PINNED_KEY, this.pinned);
  };

  url = (entry: FolderEntry) => convertFileSrc(entry.path);

  private model(entry: FolderEntry | undefined) {
    if (!entry) return null;
    const show = this.slideshow;
    // In a running slideshow, a picture zooms for as long as it shows (and a little into the change).
    const kenBurns = show.running && show.kenBurns ? show.seconds + 2 : undefined;
    const caption = show.running && show.captions ? captionOf(entry.name) : undefined;
    // Theme background off: plain black around a picture that does not fill the screen.
    const fill = show.themeBackground ? undefined : "#000000";
    const shown = entry.kind === "video" ? presentVideo({ theme: session.theme(), videoUrl: this.url(entry), loop: false }) : presentImage({ theme: session.theme(), imageUrl: this.url(entry), kenBurns, caption, fill, cover: show.fill });
    const model = entry.kind === "video" ? { ...shown, ...(fill ? { fill } : {}), ...(show.fill ? { imageFit: "cover" as const } : {}) } : shown;
    return { model, id: `picture:${entry.path}` };
  }

  /** Put a picture on Preview (Program does not change). */
  preview = (index: number) => {
    const found = this.model(this.images[index]);
    if (!found) return;
    this.current = index;
    session.previewModel(found.model, found.id);
  };

  /**
   * A picture from the folder on view straight to the screen: on Preview, then LIVE. In the folder a
   * slideshow is playing, it jumps there and the slideshow goes on from it; from any other folder it
   * is the operator taking over, and the slideshow stops.
   */
  showNow = async (index: number, transition?: ScreenTransition, ms?: number) => {
    const entry = this.images[index];
    if (!entry) return;
    if (this.slideshow.running) {
      const at = this.folder === this.playingFolder ? this.playing.findIndex((item) => item.path === entry.path) : -1;
      if (at >= 0) {
        const place = this.sequence.indexOf(at);
        if (place >= 0) this.position = place;
        await this.play(at, transition, ms);
        this.schedule();
        return;
      }
      this.stop();
    }
    const found = this.model(entry);
    if (!found) return;
    this.current = index;
    this.shownId = found.id;
    session.previewModel(found.model, found.id);
    await session.take(transition, ms);
  };

  /** The slideshow's picture at `at` to Program; what the operator staged on Preview stays there. */
  private play = async (at: number, transition?: ScreenTransition, ms?: number) => {
    const entry = this.playing[at];
    const found = this.model(entry);
    if (!entry || !found) return;
    this.playIndex = at;
    this.shownId = found.id;
    // The highlight follows only while the slideshow's own folder is on view.
    if (this.folder === this.playingFolder) this.current = this.images.findIndex((item) => item.path === entry.path);
    await session.takeKeepingPreview(() => session.previewModel(found.model, found.id), transition, ms);
  };

  /** Changes of picture so far, so Mix takes turns. */
  private turns = 0;

  /** The slideshow's transition for its next change of picture, and its length. */
  private change(direction: 1 | -1): [ScreenTransition, number] {
    this.turns += 1;
    return [screenTransition(this.slideshow.transition, direction, this.turns), Math.round(this.slideshow.transitionSeconds * 1000)];
  }

  step = (by: 1 | -1) => {
    if (this.slideshow.running) {
      const count = this.playing.length;
      if (!count) return;
      const next = this.playIndex < 0 ? 0 : (this.playIndex + by + count) % count;
      const place = this.sequence.indexOf(next);
      if (place >= 0) this.position = place;
      void this.play(next, ...this.change(by)).then(() => this.schedule());
      return;
    }
    if (!this.images.length) return;
    const next = this.current < 0 ? 0 : (this.current + by + this.images.length) % this.images.length;
    this.preview(next);
  };

  // --- Slideshow ------------------------------------------------------------------------------

  start = async (from = this.current) => {
    if (!this.images.length) return;
    this.playing = [...this.images];
    this.playingFolder = this.folder;
    this.slideshow = { ...this.slideshow, running: true, paused: false };
    session.slideshowWatch = (sourceId) => {
      if (sourceId !== this.shownId) this.stop();
    };
    this.sequence = slideOrder(this.playing, this.slideshow.order, from);
    this.position = 0;
    // Music first, so the first picture's take does not fade it (session.slideshowMusic).
    // It loops for as long as the pictures run, whatever the playlist's own setting.
    if (this.slideshow.music && this.slideshow.playlistId) {
      session.slideshowMusic = true;
      // What Test started is now the slideshow's own music.
      session.musicAudition = false;
      if (session.audio.playlistId !== this.slideshow.playlistId || !session.audio.playing) await session.playPlaylist(this.slideshow.playlistId, 0, { loop: true });
    }
    if (this.slideshow.countdown) {
      const endsAt = Date.now() + this.slideshow.countdownMinutes * 60_000;
      void session.setSlideCountdown({ label: t(this.slideshow.countdownLabel), endsAt });
      clearTimeout(this.countdownTimer);
      // At zero the countdown leaves the screen; the pictures carry on until the operator moves on.
      this.countdownTimer = setTimeout(() => void session.setSlideCountdown(null), endsAt - Date.now());
    }
    void session.setSlideBanner(this.banner());
    if (this.slideshow.watch) {
      clearInterval(this.watchTimer);
      this.watchTimer = setInterval(() => void this.pickUpNew(), 20_000);
    }
    await this.play(this.sequence[0]!, ...this.change(1));
    this.schedule();
  };

  /** Pictures added to the folder while it runs (someone filling a shared Drive folder) join the end. */
  private pickUpNew = async () => {
    const folder = this.playingFolder;
    if (!folder || folder === FAVORITES || !this.slideshow.running) return;
    const before = new Set(this.playing.map((entry) => entry.path));
    try {
      const entries = await invoke<FolderEntry[]>("picture_folder", { path: folder });
      if (this.playingFolder !== folder || !this.slideshow.running) return;
      const added = entries.filter((entry) => entry.kind !== "folder" && !before.has(entry.path));
      if (!added.length) return;
      // New ones join the end: places already in the order stay true, and they play next round.
      for (const entry of added) this.sequence.push(this.playing.push(entry) - 1);
      // The folder on view shows them too when it is the slideshow's.
      if (this.folder === folder) this.entries = [...this.entries, ...added];
      session.notify(t("{count} new pictures joined the slideshow.", { count: added.length }));
    } catch {
      // The folder is gone or offline for a moment: the slideshow carries on with what it has.
    }
  };

  private schedule() {
    clearTimeout(this.timer);
    if (!this.slideshow.running || this.slideshow.paused) return;
    // A video plays to its end; the next comes once it has (checked twice a second).
    if (this.playing[this.playIndex]?.kind === "video") {
      this.timer = setTimeout(() => (session.programVideoDone() === false ? this.schedule() : void this.tick()), 500);
      return;
    }
    this.timer = setTimeout(() => void this.tick(), this.slideshow.seconds * 1000);
  }

  private tick = async () => {
    // Something else went LIVE: the operator has taken over, and the slideshow steps aside.
    if (session.live.program.sourceId !== this.shownId) {
      this.stop();
      return;
    }
    let position = this.position + 1;
    if (position >= this.sequence.length) {
      if (!this.slideshow.loop) {
        this.stop();
        return;
      }
      // A new round: a shuffled show mixes again (and does not repeat the last picture first).
      position = 0;
      if (this.slideshow.order === "shuffle") {
        const mixed = slideOrder(this.playing, "shuffle", -1);
        if (mixed.length > 1 && mixed[0] === this.playIndex) mixed.push(mixed.shift()!);
        this.sequence = mixed;
      }
    }
    this.position = position;
    await this.play(this.sequence[position]!, ...this.change(1));
    this.schedule();
  };

  pause = () => {
    this.slideshow = { ...this.slideshow, paused: true };
    clearTimeout(this.timer);
  };

  resume = () => {
    this.slideshow = { ...this.slideshow, paused: false };
    this.schedule();
  };

  stop = () => {
    clearTimeout(this.timer);
    clearTimeout(this.countdownTimer);
    clearInterval(this.watchTimer);
    const wasRunning = this.slideshow.running;
    this.slideshow = { ...this.slideshow, running: false, paused: false };
    this.playing = [];
    this.playingFolder = null;
    this.playIndex = -1;
    session.slideshowWatch = null;
    if (!wasRunning) return;
    if (session.slideCountdown) void session.setSlideCountdown(null);
    if (session.slideBanner) void session.setSlideBanner(null);
    if (session.slideshowMusic) {
      session.slideshowMusic = false;
      session.audio.fadeOut(4);
    }
  };

  /** The slideshow's playlist, made the first time music is added here. */
  /**
   * The slideshow's own playlist ("Slideshow music"), made the first time songs are chosen. Choosing
   * songs changes only this one, never the church's other playlists.
   */
  private ownPlaylist(): string {
    const saved = read<string | null>(MUSIC_KEY, null);
    if (saved && session.workspace.playlists.some((list) => list.id === saved)) return saved;
    const id = session.createPlaylist(t("Slideshow music")).id;
    write(MUSIC_KEY, id);
    return id;
  }

  /** The songs chosen from the music library (in the order given); music is on when there are any. */
  useMusic = (trackIds: string[]) => {
    const playlistId = this.ownPlaylist();
    session.setPlaylistTracks(playlistId, trackIds);
    this.setOptions({ music: trackIds.length > 0, playlistId });
  };

  /** Songs from this computer, into the music library (the ids of those added). */
  importMusic = async (): Promise<string[]> => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ multiple: true, filters: [{ name: "Audio", extensions: ["mp3", "m4a", "aac", "wav", "ogg", "oga", "flac"] }] });
    const paths = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
    return paths.length ? session.importAudio(paths, null) : [];
  };

  /**
   * Hear the slideshow's music now (or pause it), before the pictures start. It is only a try: it
   * stops when Pictures closes or anything goes LIVE, until the slideshow itself starts it.
   */
  testMusic = async () => {
    const id = this.slideshow.playlistId;
    if (!id) return;
    if (session.audio.playlistId === id && session.audio.current) {
      await session.audio.toggle();
      if (!session.audio.playing) session.musicAudition = false;
      return;
    }
    await session.playPlaylist(id, 0, { loop: true });
    session.musicAudition = true;
  };

  /** 1–30 seconds a picture; a running slideshow keeps going at the new pace. */
  setSeconds = (seconds: number) => {
    this.setOptions({ seconds });
    this.schedule();
  };

  /** Change a choice; it is remembered for next time (on this computer). */
  setOptions = (patch: Partial<SlideOptions>) => {
    const { running, paused } = this.slideshow;
    const options = cleanSlideOptions({ ...this.slideshow, ...patch });
    this.slideshow = { ...options, running, paused };
    write(OPTIONS_KEY, options);
    // The title and clock follow at once while it runs (typing the title shows on the screen).
    if (running) void session.setSlideBanner(this.banner());
  };

  /** What goes over the pictures for the whole slideshow: its title and the clock. */
  private banner(): { title: string; clock: boolean } {
    const show = this.slideshow;
    return { title: show.title ? show.titleText : "", clock: show.clock };
  }

  /** Keep a picture or video for the service: it is copied into the library and added to the running order. */
  addToService = async (index: number) => {
    const entry = this.images[index];
    if (!entry) return;
    const asset = await session.importImage(entry.path);
    if (!asset) return;
    if (asset.kind === "video") session.addVideo(asset.id, asset.name, { loop: false });
    else session.addImage(asset.id, asset.name);
  };
}

export const pictures = new Pictures();
whenAudienceOpens(() => pictures.hide());
