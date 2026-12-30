import { serverCall, SITE_URL } from "../domain/billing";
import { t } from "../i18n/core";
import { wifiDisplay } from "./wifi-display.svelte";

type Source = { id: string; name: string; url: string };
type Status = { live: Source; pending?: Source };
type Pairing = { code: string; invite: string; url: string; sourceId?: string };
const KEY = "cs-shared-tv";

class SharedTv {
  pairing = $state<Pairing | null>(this.restore());
  name = $state(this.readName());
  live = $state<Source | null>(null);
  pending = $state<Source | null>(null);
  requested = $state("");
  busy = $state(false);
  error = $state("");

  private readName() {
    try { return localStorage.getItem("cs-shared-tv-name") ?? ""; }
    catch { return ""; }
  }

  rememberName = () => {
    try { localStorage.setItem("cs-shared-tv-name", this.name.trim()); }
    catch { /* The name remains available until the app closes. */ }
  };

  private restore(): Pairing | null {
    try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as Pairing | null; }
    catch { return null; }
  }

  private save(pairing: Pairing | null) {
    this.pairing = pairing;
    try {
      if (pairing) localStorage.setItem(KEY, JSON.stringify(pairing));
      else localStorage.removeItem(KEY);
    } catch { /* The pairing remains available until the app closes. */ }
  }

  private apply(status: Status) {
    this.live = status.live;
    this.pending = status.pending ?? null;
    if (this.requested && this.live.id !== this.requested && this.pending?.id !== this.requested) {
      this.error = t("The TV could not switch to this computer, or another operator took over.");
    }
    if (this.pending?.id !== this.requested) this.requested = "";
  }

  private sequence = 0;
  private advertised: string | null = null;

  refresh = async () => {
    const pairing = this.pairing;
    if (!pairing || this.busy) return;
    const sequence = ++this.sequence;
    const answer = await serverCall<Status>(`/v1/shared-tv/${pairing.code}/status`, { invite: pairing.invite });
    if (sequence !== this.sequence || this.pairing !== pairing || this.busy) return;
    if (answer.ok) this.apply(answer.data);
    else this.error = answer.error;
  };

  private async address() {
    if (wifiDisplay.on) await wifiDisplay.refreshAddress();
    await wifiDisplay.start();
    if (!wifiDisplay.on || !wifiDisplay.url) throw new Error(wifiDisplay.error || t("Start Wi-Fi output on this computer first."));
    return wifiDisplay.url;
  }

  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.sequence += 1;
    this.busy = true;
    this.error = "";
    try { await action(); }
    catch (error) { this.error = error instanceof Error ? error.message : String(error); }
    finally { this.busy = false; }
  }

  create = (name: string) => this.run(async () => {
    const answer = await serverCall<Pairing & Status>("/v1/shared-tv", { url: await this.address(), name });
    if (!answer.ok) throw new Error(answer.error);
    const { code, invite, url } = answer.data;
    this.save({ code, invite, url, sourceId: answer.data.live.id });
    this.advertised = `${answer.data.live.id}|${answer.data.live.url}`;
    this.apply(answer.data);
  });

  join = (entered: string) => this.run(async () => {
    const parts = entered.trim().toUpperCase().match(/^([0-9A-F]{8})-([0-9A-F]{32})$/);
    if (!parts) throw new Error(t("Enter the full pairing code from the computer that set up the TV."));
    const code = parts[1]!;
    const invite = parts[2]!;
    const answer = await serverCall<Status>(`/v1/shared-tv/${code}/status`, { invite });
    if (!answer.ok) throw new Error(answer.error);
    this.save({ code, invite, url: `${SITE_URL}/shared-tv/${code}` });
    this.apply(answer.data);
  });

  take = (name = this.name) => this.run(async () => {
    const pairing = this.pairing;
    if (!pairing) return;
    const url = await this.address();
    await wifiDisplay.publishProgram();
    if (!wifiDisplay.on) throw new Error(t("Start Wi-Fi output on this computer first."));
    const answer = await serverCall<{ id: string } & Partial<Status>>(`/v1/shared-tv/${pairing.code}/take`, { invite: pairing.invite, url, name });
    if (!answer.ok) throw new Error(answer.error);
    const { id, live, pending } = answer.data;
    if (this.pairing !== pairing) return;
    this.save({ ...pairing, sourceId: id });
    this.advertised = `${id}|${url}`;
    this.requested = id;
    if (live) this.apply({ live, pending });
  });

  /** Update an existing claim. This cannot take over a TV from another computer. */
  refreshAddress = async (url: string) => {
    const pairing = this.pairing;
    if (!pairing?.sourceId || this.busy) return;
    const key = `${pairing.sourceId}|${url}`;
    if (this.advertised === key) return;
    const answer = await serverCall<Status>(`/v1/shared-tv/${pairing.code}/address`, { invite: pairing.invite, id: pairing.sourceId, url });
    if (this.pairing !== pairing || this.busy) return;
    if (answer.ok || answer.status === 409) this.advertised = key;
    if (answer.ok) this.apply(answer.data);
  };

  leave = () => {
    this.save(null);
    this.live = null;
    this.pending = null;
    this.requested = "";
    this.advertised = null;
    this.error = "";
  };
}

export const sharedTv = new SharedTv();
