// The glance of the limits: the sidebar widget (props `{ role: "side" }`). A click on it opens
// the dialog.
//
// They never run a collection. Every TICK, while Herdr is the active app, they run the collector's
// limits step (`collect.mjs --limits`): for Claude, the statusline's cache file, a few hundred
// bytes, and limits.json, so the widget believes what the dialog does, a reset of the limit
// too; without node, they read the cache file and its age themselves. For Copilot, its user
// cache's newest reading (copilot-user-cache.json, a few KB), or the dialog's when newer. Every
// CODEX_EVERY, one small `sh` (CODEX_READ) prints the last rate_limits lines of the newest Codex
// session file, and without one the dialog's snapshot stands in. Every dashboard collection
// publishes its limits to the widget. Its refresh button reads every agent immediately using the
// same light poll. An agent turned off in Power Tools Settings (usage-agents.js) is not read.
//
// Each agent has a row for its most urgent window. Hovering previews its forecast in the shared
// footer. The rail keeps every icon and percentage, with the full reading on hover. With three
// rows, the layout's `usage-side` block grows from SIDE_H to SIDE_H3 (and back), and only from
// those heights: a block of another height is the person's, and keeps it.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { readTextFile, exec, home, appHome, theme, settings, layout, run, checking, agents, shared, setShared, window as app } from "herdr";
import { fromCache, codexLast, codexPick, sampledCodexWeek, widgetRows, widgetForecast, levelColor } from "./limits.js";
import { AGENTS, agentOn } from "./usage-agents.js";
import { WEEK_MS } from "./pace.js";
import { sh } from "./sh.js";

const CACHE = () => `${home()}/.claude/statusline/.usage-cache.json`;
const COLLECT = () => `${appHome()}/mods/agent-usage/collect.mjs`;
// The limits step waits for the state folder's lock while a collection holds it (up to 15 s).
const LIMITS_TIMEOUT = 20_000;
const SNAPSHOT = () => `${home()}/.local/state/herdr-usage/view.json`;
const CODEX_SESSIONS = () => `${home()}/.codex/sessions`;
const SIDE_ID = "usage-side", SIDE_H = 62, SIDE_H3 = 84;
const DASHBOARD_LIMITS = "agent-usage.limits";
const TICK = 60_000;
const CODEX_EVERY = 5 * 60_000;
// The newest Codex session file of the last two day folders (<year>/<month>/<day>), and the last
// lines of its tail with a reading (codexLast picks the newest that is no copy). The folder is the
// script's argument, never part of its text.
const CODEX_READ = `cd "$1" 2>/dev/null || exit 0
set --
for d in $(ls -d [0-9]*/[0-9]*/[0-9]* 2>/dev/null | sort | tail -n 2); do
  for f in "$d"/*.jsonl; do [ -f "$f" ] && set -- "$@" "$f"; done
done
[ $# -gt 0 ] || exit 0
f=$(ls -1t "$@" | head -n 1)
tail -c 524288 "$f" | grep '"rate_limits":{' | tail -n 8`;
const MONO = () => settings()?.font_family ?? "JetBrains Mono";
// The agents' own icons, in full color, from the app's home.
// "other": the models that are neither agent's own vendor's (issue #38), a glyph of this mod's.
export const ICON = { ...Object.fromEntries(AGENTS.map((a) => [a.id, a.icon])), other: "mods/agent-usage/other.svg" };
// A one-color glyph (Copilot's, `fill="currentColor"`) is tinted with the theme's text color: as
// an image it would draw black, unseen on a dark theme.
const TINT = new Set(AGENTS.filter((a) => a.tint).map((a) => a.id));
export const agentIcon = (agent, size) => (TINT.has(agent) ? svg(ICON[agent]).text_color(theme().foreground) : image(ICON[agent] ?? ICON.claude)).w(size).h(size).flex_none();

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = find(child, id); if (f) return f; }
  return null;
}
// The sidebar's rail goes by its width, as in spaces-sidebar.
const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;

function snapshotCodex(s) {
  const w = s?.weeks?.codex;
  const lx = s?.codex;
  const sh = [lx?.primary, lx?.secondary].find((x) => x && x.pct != null && x.resets && x.windowMinutes && x.windowMinutes < 1440);
  return {
    at: lx?.at ?? null,
    week: w && !w.none ? { pct: w.pct, resets: w.end, windowMs: WEEK_MS, samples: w.samples ?? [], at: w.at } : null,
    short: sh ? { pct: sh.pct, resets: sh.resets, windowMs: sh.windowMinutes * 60_000 } : null,
  };
}

// Copilot's month in the dialog's snapshot, as the limits step gives it. A dated unlimited
// reading is kept: newer than a finite one, it takes the row away.
function snapshotCopilot(s) {
  const w = s?.weeks?.copilot;
  if (!w || w.at == null) return null;
  if (w.unlimited) return { at: w.at, pct: null, resets: null, start: null, entitlement: null, unlimited: true };
  if (w.none) return null;
  return { at: w.at, pct: w.pct, resets: w.end, start: w.start, entitlement: w.entitlement ?? null, unlimited: false };
}

export function publishLimits(s) {
  if ((shared(DASHBOARD_LIMITS)?.at ?? 0) >= s.at) return;
  const w = s.weeks.claude;
  const claude = w?.at != null ? { at: w.at, pct: w.pct ?? null, resets: w.end ?? null, samples: w.samples ?? [], fiveHour: w.fiveHour ?? null } : null;
  setShared(DASHBOARD_LIMITS, { at: s.at, claude, codex: snapshotCodex(s), copilot: snapshotCopilot(s) });
}

export default class Glance {
  init(cx, role) {
    this.role = role;
    this.reading = null;   // Claude's limits and the time of their reading
    this.codex = null;     // { week, short }: the session file's or the snapshot's, by codexPick
    this.codexKeep = { week: null, short: null }; // codexPick's held readings and resets, by kind
    this.codexAt = 0;
    this.copilot = null;   // its month: the limits step's or the snapshot's, the newer
    this.dashboardAt = 0;
    this.pollId = 0;
    this.refreshing = false;
    this.sig = null;
    this.hoverAgent = null;
    this.shown = null;     // what render() draws: one forecast per agent with a reading
    if (checking()) return;
    cx.spawn(async (cx) => { await this.look(cx, true); });
    cx.timer.every(TICK, (cx) => {
      if (app()?.active === false) return;
      cx.spawn(async (cx) => this.look(cx, false));
    });
  }

  syncDashboard(now) {
    const update = shared(DASHBOARD_LIMITS);
    if (!update || update.at <= this.dashboardAt) return false;
    this.dashboardAt = update.at;
    this.reading = update.claude;
    this.codex = update.codex;
    this.codexAt = update.at;
    if (update.copilot && (update.copilot.at ?? 0) >= (this.copilot?.at ?? 0)) this.copilot = update.copilot;
    return this.updateShown(now);
  }

  async look(cx, forceCodex, manual = false) {
    if (this.refreshing) return;
    const id = ++this.pollId;
    if (manual) {
      this.refreshing = true;
      cx.notify();
    }
    const now = Date.now();
    if (this.syncDashboard(now)) cx.notify();
    const dashboardAt = this.dashboardAt;
    try {
      const checkCodex = forceCodex || now - this.codexAt >= CODEX_EVERY;
      const on = (id) => agentOn(shared, id);
      const step = on("claude") || on("copilot") ? this.readLimits(on) : Promise.resolve(undefined);
      const [local, codex, copilot] = await Promise.all([
        on("claude") ? step.then((l) => this.readClaude(l)) : null,
        !on("codex") ? null : checkCodex ? this.readCodex() : this.codex,
        on("copilot") ? step.then((l) => this.readCopilot(l)) : null,
      ]);
      if (this.syncDashboard(Date.now())) cx.notify();
      // A dashboard collection or a manual refresh can finish while a poll is in flight.
      if (id !== this.pollId || dashboardAt !== this.dashboardAt) return;
      const collected = shared(DASHBOARD_LIMITS)?.claude;
      // The limits step's reading is the newest of the collector's rule: it stands. Read from the
      // file alone, the local stat only has whole seconds: keep the collected peak for the same week.
      if (local?.checked) this.reading = local;
      else if (local && (local.at == null || local.at + 999 >= (collected?.at ?? 0))) {
        if (local.resets === collected?.resets) local.pct = Math.max(local.pct, collected.pct);
        this.reading = local;
      } else this.reading = collected ?? null;
      if (!on("claude")) this.reading = null;
      this.codex = codex;
      this.copilot = copilot;
      if (checkCodex) this.codexAt = now;
      if (this.updateShown(Date.now())) cx.notify();
      await this.fitBlock(cx, this.shown?.length ?? 0);
    } finally {
      if (manual) {
        this.refreshing = false;
        cx.notify();
      }
    }
  }

  updateShown(now) {
    const on = (id) => agentOn(shared, id);
    const shown = widgetRows(on("claude") ? this.reading : null, on("codex") ? this.codex : null, now, on("copilot") && !this.copilot?.unlimited ? this.copilot : null);
    const sig = JSON.stringify(shown);
    if (sig === this.sig) return false;
    this.sig = sig;
    this.shown = shown;
    return true;
  }

  // The collector's limits step, for the agents that are on: its `limits`, or undefined when it
  // could not run (no node).
  async readLimits(on) {
    try {
      const flags = ["claude", "copilot"].filter((a) => !on(a)).map((a) => `--no-${a}`);
      const r = await exec("node", [COLLECT(), "--limits", ...flags], { timeout: LIMITS_TIMEOUT });
      return r.code === 0 ? JSON.parse(r.stdout)?.limits ?? undefined : undefined;
    } catch {
      return undefined;
    }
  }

  // Claude's reading: the collector's limits step, else the cache file alone (the highest of the
  // window, fromCache).
  async readClaude(limits) {
    try {
      const c = limits?.claude;
      if (c === null) return null;
      if (c && typeof c === "object") {
        const w = c.week;
        return w && w.pct != null ? { pct: w.pct, resets: w.resets, samples: w.samples ?? [], fiveHour: c.fiveHour ?? null, at: c.at ?? null, checked: true } : null;
      }
    } catch {}
    let reading, at = null;
    try { reading = fromCache(await readTextFile(CACHE())); } catch {}
    if (!reading) return null;
    try {
      const mac = app()?.platform !== "linux";
      const r = await exec("stat", mac ? ["-f", "%m", CACHE()] : ["-c", "%Y", CACHE()], { timeout: 5000 });
      const s = Number(r.stdout.trim());
      if (r.code === 0 && Number.isFinite(s)) at = s * 1000;
    } catch {}
    return { ...reading, at };
  }

  // Codex's reading: the newest session file's or the snapshot's, per window kind (codexPick).
  async readCodex() {
    let file = null, snap = shared(DASHBOARD_LIMITS)?.codex ?? null;
    try {
      const r = await sh(["-c", CODEX_READ, "sh", CODEX_SESSIONS()], { timeout: 5000 });
      if (r.code === 0 && r.stdout.trim()) file = codexLast(r.stdout);
    } catch {}
    if (!snap) {
      try { snap = snapshotCodex(JSON.parse(await readTextFile(SNAPSHOT()) ?? "null")); } catch {}
    }
    if (!file && !snap) return null;
    const pick = (k) => {
      const x = codexPick(file && { at: file.at, r: file[k] }, snap && { at: snap.at, r: snap[k] }, this.codexKeep[k]);
      this.codexKeep[k] = x.keep;
      if (k !== "week" || !x.r) return x.r;
      const at = x.r === file?.week ? file.at : snap?.at;
      return sampledCodexWeek(x.r, at, [snap?.week, this.codex?.week], x.keep?.cut);
    };
    return { week: pick("week"), short: pick("short") };
  }

  // Copilot's reading: the limits step's (its user cache), or the dialog's when newer.
  async readCopilot(limits) {
    const snap = shared(DASHBOARD_LIMITS)?.copilot ?? null;
    const best = [limits?.copilot, snap, this.copilot].filter(Boolean).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
    return best ?? null;
  }

  // The layout's widget block, 62 px, grows to 84 while it shows three rows, and back. Never a
  // block of another height: its height is the person's. Run in a task, never in a draw.
  async fitBlock(cx, rows) {
    const block = find(layout(), SIDE_ID);
    const px = block?.size?.px;
    const want = rows >= 3 ? SIDE_H3 : SIDE_H;
    if (!block || px === want || (px !== SIDE_H && px !== SIDE_H3)) return;
    await cx.sleep(0);
    try { run("layout.resize", { id: SIDE_ID, px: want }); } catch {}
  }

  render(_cx) {
    this.syncDashboard(Date.now());
    const rows = this.shown ?? [];
    const t = theme(), width = sidebarWidth();
    return width < 160
      ? v_flex().size_full().items_center().pb(2).child(this.rail(t, rows)).child(this.refreshButton(t))
      : this.side(t, rows, width);
  }

  open() { run("mod.open", { name: "agent-usage" }); }

  refreshButton(t) {
    const b = div().id("usage-refresh").size(18).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.muted)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!this.refreshing) cx.spawn(async (cx) => this.look(cx, true, true));
      });
    if (this.refreshing) return b.tooltip("Refreshing usage").child(svg("mods/workspace-chrome/spinner.svg").size(12).spin(900));
    return b.cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
      .tooltip("Refresh usage").child(svg("mods/agent-usage/refresh.svg").size(12));
  }

  track(t, x, h, tickH) {
    const color = x.old ? t.dim : levelColor(x.level, t);
    return div().relative().w_full().h(h).flex_none().rounded(h / 2).bg(t.hover)
      .child(div().absolute().left(0).top(0).h_full().w(`${Math.max(0, Math.min(100, x.pct))}%`).rounded(h / 2).bg(color))
      .when(tickH > 0, (d) => d.child(div().absolute().left(`${Math.max(0, Math.min(100, x.even))}%`).top((h - tickH) / 2).w(2).h(tickH).ml(-1).bg(x.old ? t.dim : t.foreground)));
  }

  tip(x) {
    return `${x.label}${x.weekly ? " week" : x.month ? " month" : ""} · ${x.pct}% used · ${x.words}${x.rate ? ` · last hour ${x.rate}` : ""}`;
  }

  side(t, rows, width) {
    const el = v_flex().id("usage-side").size_full().px(16).justify_center().gap(4).cursor_pointer()
      .hover((st) => st.bg(t.hover)).on_click(() => this.open());
    if (!rows.length) return el.child(h_flex().items_center()
      .child(div().flex_1().text_size(11.5).text_color(t.dim).child("No reading yet"))
      .child(this.refreshButton(t)));

    const mono = MONO();
    if (rows.length === 1) {
      const x = rows[0];
      el.child(h_flex().gap(5).items_center()
        .child(agentIcon(x.agent, 12))
        .child(div().flex_1().text_size(11.5).text_color(x.old ? t.dim : t.muted).child(x.weekly ? `${x.label} week` : x.month ? `${x.label} month` : x.label))
        .child(div().font_family(mono).text_size(13).font_semibold().text_color(x.old ? t.dim : t.foreground).child(`${x.pct}%`)));
      el.child(this.track(t, x, 4, 8));
    } else {
      el.gap(5);
      for (const x of rows) {
        const row = h_flex().id(`usage-row-${x.agent}`).h(13).gap(width < 210 ? 4 : 8).items_center()
          .when(width < 250, (d) => d.tooltip(this.tip(x)))
          .on_hover((over, cx) => {
            if (!over && this.hoverAgent !== x.agent) return;
            this.hoverAgent = over ? x.agent : null;
            cx.notify();
          });
        row.child(h_flex().w(width < 210 ? 62 : 74).flex_none().gap(5).items_center()
          .child(agentIcon(x.agent, 12))
          .child(div().text_size(11.5).text_color(x.old ? t.dim : t.muted).child(x.label)))
          .child(div().flex_1().min_w(0).child(this.track(t, x, 4, 8)))
          .child(div().w(32).flex_none().text_right().font_family(mono).text_size(12).font_semibold().text_color(x.old ? t.dim : t.foreground).child(`${x.pct}%`));
        el.child(row);
      }
    }

    const x = widgetForecast(rows, this.hoverAgent);
    const color = x.old ? t.dim : x.level === "ok" ? t.muted : levelColor(x.level, t);
    const footer = h_flex().id("usage-forecast").gap(6).items_center().text_size(11.5)
      .tooltip(x.agent ? this.tip(x) : rows.map((r) => this.tip(r)).join("\n"))
      .when(Boolean(x.agent), (d) => d.child(agentIcon(x.agent, 12)))
      .child(div().flex_1().min_w(0).truncate().text_color(color).child(x.words));
    if (x.rate && width >= 250) footer.child(div().flex_none().font_family(mono).text_size(11).text_color(t.muted).child(x.rate));
    const working = agents().filter((a) => a.status === "working").length;
    if (working) footer.child(div().size(5).rounded(2.5).flex_none().bg(t.working).loop("opacity", { from: 0.25, to: 1, period: 1600 }))
      .child(div().flex_none().text_color(t.muted).child(String(working)));
    return el.child(footer.child(this.refreshButton(t)));
  }

  rail(t, rows) {
    const el = v_flex().id("usage-rail").flex_1().w_full().items_center().justify_center().gap(2).cursor_pointer()
      .hover((st) => st.bg(t.hover)).on_click(() => this.open());
    if (!rows.length) return el.child(div().text_size(11.5).text_color(t.dim).child("—"));
    for (const x of rows) {
      el.child(v_flex().id(`usage-rail-${x.agent}`).items_center().tooltip(this.tip(x))
        .child(h_flex().gap(2).items_center().h(14)
          .child(agentIcon(x.agent, 10))
          .child(div().font_family(MONO()).text_size(10.5).font_semibold().text_color(x.old ? t.dim : levelColor(x.level, t)).child(`${x.pct}%`)))
        .child(div().w(28).child(this.track(t, x, 2, 0))));
    }
    return el;
  }
}
