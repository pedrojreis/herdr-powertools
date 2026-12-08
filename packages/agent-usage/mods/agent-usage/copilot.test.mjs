// GitHub Copilot CLI (issue #42): the collector's reader of ~/.copilot/session-state, its monthly
// limit, the agent switches, and what reduce.js, limits.js and pace.js make of it. The sessions
// are made up here, as Copilot CLI 1.0 writes them: <session>/events.jsonl, one event a line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepare, weekView, rangeView, burning, modelName, RANGES } from './reduce.js';
import { widgetRows, widgetForecast, verdict, limitBlock } from './limits.js';
import { pace, usableMsBetween, MONTH_MAX_DAYS, WEEK_MS, USABLE_DAY_MS } from './pace.js';
import { AGENTS, AGENT_IDS, agentOn, agentsOn, agentKey } from './usage-agents.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'collect.mjs');
// The collector runs in this process's time zone, so its hours are the reducer's.
const NOW = Date.parse('2026-11-24T12:00:00Z');
const HAS_RG = spawnSync('rg', ['--version']).status === 0;
const RESETS = Date.parse('2026-12-01T00:00:00Z');
const START = Date.parse('2026-11-01T00:00:00Z');
const OLD_RESETS = Date.parse('2026-11-01T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const H = 3_600_000, MIN = 60_000, DAY = 86_400_000;

const jl = (...objs) => objs.map((o) => JSON.stringify(o)).join('\n') + '\n';
function put(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

let n = 0;
const ev = (type, ts, data) => ({ type, data, id: `ev-${++n}`, timestamp: iso(ts), parentId: null });
const start = (ts, cwd) => ev('session.start', ts, { sessionId: 's', copilotVersion: '1.0.121', context: { cwd, gitRoot: cwd, branch: 'main' } });
const resume = (ts, cwd) => ev('session.resume', ts, { resumeTime: iso(ts), context: { cwd, gitRoot: cwd } });
// A model call: inputTokens counts the cache's reads and writes, outputTokens the reasoning.
function call(ts, usageId, model, t, extra = {}) {
  return ev('session.usage_record', ts, { usage: {
    model, inputTokens: t.in + (t.cr ?? 0) + (t.cw ?? 0), outputTokens: t.out, cacheReadTokens: t.cr ?? 0, cacheWriteTokens: t.cw ?? 0,
    reasoningTokens: Math.floor(t.out / 3), cost: t.cost ?? 1, isByok: false, initiator: 'user',
    accounting: { sourceSessionId: 's', sequence: 1, usageId }, copilotUsage: { totalNanoAiu: 1 }, ...extra,
  } });
}
const quota = (pct, over = {}) => ({
  isUnlimitedEntitlement: false, entitlementRequests: 300, usedRequests: Math.round(pct * 3), usageAllowedWithExhaustedQuota: true,
  overage: 0, overageAllowedWithExhaustedQuota: true, remainingPercentage: Math.round((100 - pct) * 10) / 10, resetDate: iso(RESETS), ...over,
});
// The quota snapshot comes with a model call's whole request: a line of about 100 KB (`big`),
// whose last timestamp is its own.
function snapshot(ts, q, big = true) {
  const unlimited = { isUnlimitedEntitlement: true, entitlementRequests: -1, usedRequests: 0, remainingPercentage: 100, resetDate: q.resetDate };
  return ev('model.model_call_success', ts, {
    ...(big ? { request: { messages: [{ role: 'user', content: 'x'.repeat(90_000), timestamp: iso(ts - DAY) }] } } : {}),
    quotaSnapshots: { chat: unlimited, completions: unlimited, premium_interactions: q },
  });
}

// A home with Claude, Codex and Copilot sessions. P(x): a project folder, never read (and not
// under the temporary folder, whose projects the dialog sums as "Other folders").
function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-'));
  const P = (x) => `/work/code/${x}`;
  // Claude: one session in alpha, today.
  const cdir = path.join(home, '.claude', 'projects', 'alpha');
  const asst = (id, ts, u) => ({ type: 'assistant', cwd: P('alpha'), sessionId: 'c1', timestamp: iso(ts),
    message: { id, model: 'claude-opus-5-5', usage: { input_tokens: u[0], output_tokens: u[1], cache_read_input_tokens: u[2], cache_creation_input_tokens: u[3] } } });
  put(path.join(cdir, 'c1.jsonl'), jl(asst('m1', NOW - 50 * MIN, [10, 500, 9000, 400]), asst('m2', NOW - 40 * MIN, [5, 300, 9500, 200]),
    { type: 'cost-state', sessionId: 'c1', totalCostUSD: 0.5, startTime: NOW - H, modelUsage: { 'claude-opus-5-5': { inputTokens: 15, outputTokens: 800, cacheReadInputTokens: 18500, cacheCreationInputTokens: 600, costUSD: 0.5 } } }));
  put(path.join(home, '.claude', 'statusline', '.usage-cache.json'), JSON.stringify({ sevenDay: 40, sevenDayResets: iso(NOW + 3 * DAY) }));
  // Codex: one session in beta, today.
  const rl = { primary: { used_percent: 30, window_minutes: 10080, resets_at: Math.round((NOW + 4 * DAY) / 1000) }, secondary: null, plan_type: 'pro' };
  const tc = (ts, total, last) => ({ timestamp: iso(ts), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: total }, last_token_usage: last }, rate_limits: rl } });
  put(path.join(home, '.codex', 'sessions', '2026', '11', '24', 'rollout-x1.jsonl'), jl(
    { timestamp: iso(NOW - 2 * H), type: 'session_meta', payload: { id: 'x1', cwd: P('beta'), model_provider: 'openai' } },
    { timestamp: iso(NOW - 2 * H), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
    tc(NOW - 30 * MIN, 5000, { input_tokens: 4000, cached_input_tokens: 3000, output_tokens: 1000 })));
  // Copilot. Session 1, in alpha then gamma after a resume: two calls today (one BYOK), a
  // snapshot read from a big line, and an old call of 10 days ago (a day row).
  const ss = path.join(home, '.copilot', 'session-state');
  put(path.join(ss, 'p1', 'events.jsonl'), jl(
    start(NOW - 10 * DAY - H, P('alpha')),
    call(NOW - 10 * DAY, 'u-old', 'claude-opus-5.5', { in: 100, out: 50, cr: 1000, cw: 0, cost: 15 }),
    snapshot(NOW - 10 * DAY + MIN, quota(20)),
    resume(NOW - 3 * H, P('gamma')),
    call(NOW - 50 * MIN, 'u1', 'gpt-6-luna', { in: 300, out: 200, cr: 2000, cw: 500, cost: 1 }),
    call(NOW - 45 * MIN, 'u2', 'my-local-model', { in: 700, out: 100, cr: 0, cw: 0, cost: 1 }, { isByok: true }),
    snapshot(NOW - 44 * MIN, quota(41.5)),
    { not: 'json' },
  ).replace('{"not":"json"}', '{"type":"session.usage_record","data":'));
  // Session 2, in beta: a call (a copy of u1 too, by its usage id, counted once) and a small
  // snapshot line (parsed whole), the newest.
  put(path.join(ss, 'p2', 'events.jsonl'), jl(
    start(NOW - 2 * H, P('beta')),
    call(NOW - 50 * MIN, 'u1', 'gpt-6-luna', { in: 300, out: 200, cr: 2000, cw: 500, cost: 1 }),
    call(NOW - 20 * MIN, 'u3', 'claude-opus-5.5', { in: 1000, out: 400, cr: 5000, cw: 1000, cost: 15 }),
    snapshot(NOW - 19 * MIN, quota(45.2), false),
  ));
  // A session folder with no events yet, and another file that is no session's.
  fs.mkdirSync(path.join(ss, 'p3'), { recursive: true });
  put(path.join(ss, 'p3', 'workspace.yaml'), 'id: p3\n');
  return { home, P };
}

function run(home, extra = [], env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, '--home', home, '--now', String(NOW), ...extra], { env: { ...process.env, HERDR_USAGE_DOCKER: '["node","-e","process.exit(1)"]', ...env }, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}
const stable = (doc) => { const d = structuredClone(doc); delete d.took.ms; delete d.took.via; delete d.took.dockerMs; return d; };
const pick = (rows, f) => rows.filter((r) => Object.entries(f).every(([k, v]) => r[k] === v));
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);

const fx = makeHome();
const doc = run(fx.home, ['--no-state', '--no-devcontainers']);
const cop = (d = doc) => pick(d.rows, { agent: 'copilot' });

test('the collector stays under 120 KB: it runs as one `node -e` argument on other machines', () => {
  assert.ok(fs.statSync(SCRIPT).size < 120 * 1024, `collect.mjs is ${fs.statSync(SCRIPT).size} bytes`);
});

test('Copilot: ripgrep and plain Node read the same', () => {
  const norg = run(fx.home, ['--no-state', '--no-devcontainers', '--no-rg']);
  if (HAS_RG) assert.equal(doc.took.via, 'rg');
  assert.deepEqual(stable(norg), stable(doc));
  assert.ok(doc.took.sources.some((s) => s.agent === 'copilot' && s.files === 2));
  assert.equal(doc.took.bad, 1); // the broken line
});

test('Copilot calls: once each by usage id, uncached input apart, premium requests, BYOK marked', () => {
  const rows = cop();
  assert.equal(sum(rows, 'n'), 4);
  const u3 = pick(rows, { model: 'claude-opus-5.5', project: fx.P('beta') });
  assert.equal(u3.length, 1);
  assert.deepEqual([u3[0].in, u3[0].out, u3[0].cr, u3[0].cw, u3[0].pr, u3[0].cost], [1000, 400, 5000, 1000, 15, null]);
  // u1 in p1 (gamma, after the resume) and its copy in p2: the first file's.
  const u1 = pick(rows, { model: 'gpt-6-luna' });
  assert.equal(sum(u1, 'n'), 1);
  assert.equal(u1[0].project, fx.P('gamma'));
  assert.deepEqual([u1[0].in, u1[0].cr, u1[0].cw], [300, 2000, 500]);
  const byok = pick(rows, { byok: true });
  assert.equal(byok.length, 1);
  assert.equal(byok[0].model, 'my-local-model');
  assert.equal(byok[0].pr, 0);
  for (const r of rows) if (!r.byok) assert.equal(r.byok, undefined);
  // The old call: a day row (no hour), in alpha, before the resume.
  const old = pick(rows, { model: 'claude-opus-5.5', project: fx.P('alpha') });
  assert.equal(old.length, 1);
  assert.equal(old[0].h, null);
  assert.equal(old[0].pr, 15);
  assert.equal(sum(rows, 'pr'), 31);
  // No other model of Copilot's: the Other models' rules are not Copilot's.
  assert.deepEqual(Object.keys(doc.other).sort(), ['claude', 'codex']);
});

test('Copilot sessions, top and recent', () => {
  assert.equal(sum(pick(doc.sessions, { agent: 'copilot' }), 'n'), 3); // p1 on two days, p2
  const top = doc.top.filter((s) => s.agent === 'copilot');
  assert.deepEqual(top.map((s) => s.sessionId).sort(), ['p1', 'p2']);
  const p2 = top.find((s) => s.sessionId === 'p2');
  assert.equal(p2.pr, 15);
  assert.equal(p2.cost, null);
  assert.equal(p2.project, fx.P('beta'));
  const recent = doc.recent.filter((x) => x.agent === 'copilot');
  assert.ok(recent.some((x) => x.byok === true && x.pr60 === 0));
  const beta = recent.find((x) => x.project === fx.P('beta'));
  assert.equal(beta.pr60, 15);
  assert.equal(beta.pr15, 0);
});

test('Copilot limit: the newest snapshot of its month, its trail, from a big line too', () => {
  const l = doc.limits.copilot;
  assert.equal(l.at, NOW - 19 * MIN);
  assert.equal(l.entitlement, 300);
  assert.equal(l.unlimited, false);
  assert.equal(l.month.pct, 45.2);
  assert.equal(l.month.resets, RESETS);
  assert.equal(l.month.start, START);
  // At most a point an hour: 41.5 and 45.2 are of the same hour.
  assert.deepEqual(l.month.trail.map((p) => p[1]), [20, 45.2]);
});

test('Copilot months: kept in copilot.json, the earlier ones printed with their peak', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-state-'));
  // An earlier month, kept by an earlier collection.
  fs.writeFileSync(path.join(state, 'copilot.json'), JSON.stringify({ v: 1, months: { [String(OLD_RESETS)]: [[OLD_RESETS - 5 * DAY, 30], [OLD_RESETS - 2 * DAY, 88]] } }));
  const d = run(fx.home, ['--state', state, '--no-devcontainers']);
  assert.deepEqual(d.limits.copilot.months, [{ resets: OLD_RESETS, peak: 88 }]);
  const kept = JSON.parse(fs.readFileSync(path.join(state, 'copilot.json'), 'utf8'));
  assert.deepEqual(Object.keys(kept.months).sort(), [String(OLD_RESETS), String(RESETS)]);
  // limits.json and history.json keep their own keys only.
  const limits = JSON.parse(fs.readFileSync(path.join(state, 'limits.json'), 'utf8'));
  assert.deepEqual(Object.keys(limits).sort(), ['claudeChecks', 'claudeWeeks', 'codexWeeks', 'v']);
  const hist = JSON.parse(fs.readFileSync(path.join(state, 'history.json'), 'utf8'));
  assert.deepEqual(Object.keys(hist).sort(), ['paths', 'rows', 'sessions', 'v']);
  // The old call's day is settled: kept in history with its requests.
  const kept10 = hist.rows.filter((r) => r.agent === 'copilot');
  assert.equal(kept10.length, 1);
  assert.equal(kept10[0].pr, 15);
  // Run again: the same.
  const again = run(fx.home, ['--state', state, '--no-devcontainers']);
  assert.deepEqual(cop(again), cop(d));
  assert.deepEqual(again.limits.copilot, d.limits.copilot);
});

test('unlimited entitlement: no month, still the usage', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-unl-'));
  put(path.join(home, '.copilot', 'session-state', 'p', 'events.jsonl'), jl(
    start(NOW - H, '/work/code/x'),
    call(NOW - 30 * MIN, 'a', 'gpt-6-luna', { in: 10, out: 5, cost: 1 }),
    snapshot(NOW - 29 * MIN, { isUnlimitedEntitlement: true, entitlementRequests: -1, usedRequests: 0, remainingPercentage: 100, resetDate: iso(RESETS) }),
  ));
  const d = run(home, ['--no-state', '--no-devcontainers']);
  assert.equal(d.limits.copilot.unlimited, true);
  assert.equal(d.limits.copilot.month, null);
  assert.equal(sum(cop(d), 'n'), 1);
  const now = NOW;
  const w = weekView(prepare([{ machine: null, doc: d }], now), now, 'copilot');
  assert.equal(w.none, true);
  assert.equal(w.unlimited, true);
  assert.equal(w.pr, 1);
});

// ------------------------------------------------------------------ Copilot's user cache

// Where the collector looks under --home: the platform's cache folder of that home.
const cacheFile = (home) => process.platform === 'win32' ? path.join(home, 'AppData', 'Local', 'copilot', 'copilot-user-cache.json')
  : process.platform === 'darwin' ? path.join(home, 'Library', 'Caches', 'copilot', 'copilot-user-cache.json')
  : path.join(home, '.cache', 'copilot', 'copilot-user-cache.json');
// One login's cached answer, as Copilot CLI 1.0.122 writes it (no account details here).
const entry = (stamp, left, resets, over = {}) => ({ schemaVersion: 1, generation: 'g', retrievedAt: iso(Date.parse(stamp) + 500), response: {
  quota_reset_date: iso(resets).slice(0, 10), quota_reset_date_utc: iso(resets),
  quota_snapshots: { premium_interactions: { entitlement: 300, overage_count: 0, percent_remaining: left, quota_id: 'premium_interactions', remaining: Math.round(3 * left), unlimited: false, timestamp_utc: stamp, has_quota: true, token_based_billing: true, ...over } } } });
const cacheText = (entries) => '// Disposable cache for Copilot user responses, safe to delete. Managed automatically.\n// Do not edit.\n'
  + JSON.stringify({ copilotUserCache: Object.fromEntries(entries.map((e, i) => [`v1:${i}`, e])) }, null, 2) + '\n';
function cacheHome(entries, withSessions = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-cache-'));
  if (withSessions) fs.cpSync(path.join(fx.home, '.copilot'), path.join(home, '.copilot'), { recursive: true });
  put(cacheFile(home), cacheText(entries));
  return home;
}
function limitsStep(home, extra = [], env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...(home ? ['--home', home] : []), '--now', String(NOW), '--no-state', '--limits', '--no-claude', ...extra], { env: { ...process.env, ...env }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout).limits;
}

test('Copilot\'s user cache: the month\'s reading, newest login first, its time with an offset, no session needed', () => {
  // Two logins, the newer at 11:41 UTC written with a Pacific offset; no session files at all.
  const home = cacheHome([entry(iso(NOW - 3 * H), 60, RESETS), entry('2026-11-24T03:41:00.000-08:00', 54.8, RESETS)]);
  const d = run(home, ['--no-state', '--no-devcontainers']);
  const l = d.limits.copilot;
  assert.equal(l.at, NOW - 19 * MIN);
  assert.equal(l.entitlement, 300);
  assert.equal(l.month.pct, 45.2);
  assert.equal(l.month.resets, RESETS);
  assert.equal(l.month.start, START);
  assert.deepEqual(l.month.trail.map((p) => p[1]), [40, 45.2]);
  assert.equal(cop(d).length, 0);
});

test('Copilot\'s user cache and its session files: one month, the newest reading wins', () => {
  // The cache is newer than the sessions' last snapshot (45.2 at NOW - 19 min).
  const home = cacheHome([entry(iso(NOW - 5 * MIN), 50, RESETS)], true);
  const l = run(home, ['--no-state', '--no-devcontainers']).limits.copilot;
  assert.equal(l.at, NOW - 5 * MIN);
  assert.equal(l.month.pct, 50);
  // An older cache leaves the sessions' snapshot standing.
  const older = cacheHome([entry(iso(NOW - 2 * H), 30, RESETS)], true);
  assert.equal(run(older, ['--no-state', '--no-devcontainers']).limits.copilot.month.pct, 45.2);
  // A cache of an ended month is an earlier month, kept with its peak.
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-cache-state-'));
  const ended = cacheHome([entry(iso(OLD_RESETS - 2 * DAY), 12, OLD_RESETS)], true);
  const e = run(ended, ['--state', state, '--no-devcontainers']).limits.copilot;
  assert.equal(e.month.pct, 45.2);
  assert.deepEqual(e.months, [{ resets: OLD_RESETS, peak: 88 }]);
});

test('the limits step believes what a collection does: a lower reading is held until confirmed', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-held-'));
  const home = cacheHome([entry(iso(NOW - 2 * H), 60, RESETS)]);
  const first = run(home, ['--state', state, '--no-devcontainers']).limits.copilot.month.pct;
  assert.equal(first, 40);
  // A newer cache reading 3 points lower, not yet confirmed: the collection keeps 40, and so
  // does the limits step, at the newer reading's time.
  put(cacheFile(home), cacheText([entry(iso(NOW - MIN), 63, RESETS)]));
  const col = run(home, ['--state', state, '--no-devcontainers']).limits.copilot;
  const r = spawnSync(process.execPath, [SCRIPT, '--home', home, '--now', String(NOW), '--state', state, '--limits', '--no-claude'], { encoding: 'utf8' });
  const step = JSON.parse(r.stdout).limits.copilot;
  assert.equal(col.month.pct, 40);
  assert.equal(step.pct, 40);
  assert.equal(step.at, NOW - MIN);
});

test('an unlimited plan keeps the earlier months shown', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-unl-state-'));
  fs.writeFileSync(path.join(state, 'copilot.json'), JSON.stringify({ v: 1, months: { [String(OLD_RESETS)]: [[OLD_RESETS - 2 * DAY, 88]] } }));
  const home = cacheHome([entry(iso(NOW - MIN), 100, RESETS, { unlimited: true, entitlement: 0 })]);
  const l = run(home, ['--state', state, '--no-devcontainers']).limits.copilot;
  assert.equal(l.unlimited, true);
  assert.deepEqual(l.months, [{ resets: OLD_RESETS, peak: 88 }]);
});

test('no Copilot reading at all: the earlier months still show, and none means no limits.copilot', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-none-state-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-none-'));
  assert.equal(run(home, ['--state', state, '--no-devcontainers']).limits.copilot, undefined);
  fs.writeFileSync(path.join(state, 'copilot.json'), JSON.stringify({ v: 1, months: { [String(OLD_RESETS)]: [[OLD_RESETS - 2 * DAY, 88]] } }));
  const l = run(home, ['--state', state, '--no-devcontainers']).limits.copilot;
  assert.equal(l.at, null);
  assert.deepEqual(l.months, [{ resets: OLD_RESETS, peak: 88 }]);
  // Off: nothing of it.
  assert.equal(run(home, ['--state', state, '--no-devcontainers', '--no-copilot']).limits.copilot, undefined);
});

test('Copilot\'s user cache: unreadable, unlimited, or off', () => {
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-cache-'));
  put(cacheFile(bad), '// x\n{ not json');
  assert.equal(run(bad, ['--no-state', '--no-devcontainers']).limits.copilot, undefined);
  assert.equal(limitsStep(bad).copilot, null);
  const unl = cacheHome([entry(iso(NOW - MIN), 100, RESETS, { unlimited: true, entitlement: 0 })]);
  const u = run(unl, ['--no-state', '--no-devcontainers']).limits.copilot;
  assert.equal(u.unlimited, true);
  assert.equal(u.month, null);
  const home = cacheHome([entry(iso(NOW - MIN), 70, RESETS)]);
  assert.equal(run(home, ['--no-state', '--no-devcontainers', '--no-copilot']).limits.copilot, undefined);
  assert.equal(limitsStep(home, ['--no-copilot']).copilot, null);
  // The limits step leaves out a reading of a month that has ended.
  assert.equal(limitsStep(cacheHome([entry(iso(OLD_RESETS - DAY), 70, OLD_RESETS)])).copilot, null);
});

test('Copilot\'s user cache without --home: COPILOT_CACHE_HOME, else the platform\'s cache folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-cachehome-'));
  put(path.join(dir, 'copilot-user-cache.json'), cacheText([entry(iso(NOW - MIN), 75, RESETS)]));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-nohome-'));
  const env = { HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CACHE_HOME: path.join(home, '.cache') };
  assert.equal(limitsStep(null, [], { ...env, COPILOT_CACHE_HOME: dir }).copilot.pct, 25);
  // Without it: LOCALAPPDATA or XDG_CACHE_HOME (here, under that home), or ~/Library/Caches.
  put(cacheFile(home), cacheText([entry(iso(NOW - MIN), 80, RESETS)]));
  assert.equal(limitsStep(null, [], env).copilot.pct, 20);
});

test('the agent switches: --no-<agent> reads nothing of it, and prints the agents left out', () => {
  const off = run(fx.home, ['--no-state', '--no-devcontainers', '--no-copilot']);
  assert.equal(cop(off).length, 0);
  assert.equal(off.limits.copilot, undefined);
  assert.deepEqual(off.off, ['copilot']);
  assert.ok(!off.took.sources.some((s) => s.agent === 'copilot'));
  // Without Copilot, the rest is what a home without Copilot's folder gives.
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-bare-'));
  fs.cpSync(fx.home, bare, { recursive: true, preserveTimestamps: true });
  fs.rmSync(path.join(bare, '.copilot'), { recursive: true });
  const none = run(bare, ['--no-state', '--no-devcontainers']);
  const norm = (d) => JSON.parse(JSON.stringify({ ...stable(d), off: undefined }).split(JSON.stringify(bare).slice(1, -1)).join('H').split(JSON.stringify(fx.home).slice(1, -1)).join('H'));
  assert.equal(none.off, undefined);
  assert.equal(none.limits.copilot, undefined);
  assert.deepEqual(norm(off), norm(none));
  // Claude and Codex off: only Copilot.
  const only = run(fx.home, ['--no-state', '--no-devcontainers', '--no-claude', '--no-codex']);
  assert.deepEqual(only.off, ['claude', 'codex']);
  assert.deepEqual([...new Set(only.rows.map((r) => r.agent))], ['copilot']);
  assert.equal(only.limits.claude, null);
  assert.equal(only.limits.codex, null);
  assert.deepEqual(only.older, { activity: [], tokens: [] });
  // The widget's limits step reads no Claude while it is off.
  const r = spawnSync(process.execPath, [SCRIPT, '--home', fx.home, '--now', String(NOW), '--no-state', '--limits', '--no-claude'], { encoding: 'utf8' });
  assert.equal(JSON.parse(r.stdout).limits.claude, null);
});

test('history of an agent turned off stays kept, out of the answer', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-keep-'));
  run(fx.home, ['--state', state, '--no-devcontainers']);
  const off = run(fx.home, ['--state', state, '--no-devcontainers', '--no-copilot']);
  assert.equal(cop(off).length, 0);
  const hist = JSON.parse(fs.readFileSync(path.join(state, 'history.json'), 'utf8'));
  assert.ok(hist.rows.some((r) => r.agent === 'copilot'));
});

// ------------------------------------------------------------------ reduce.js

const docs = (d) => [{ machine: null, doc: d }];
const withoutCopilot = (d) => ({ ...d, rows: d.rows.filter((r) => r.agent !== 'copilot'), sessions: d.sessions.filter((s) => s.agent !== 'copilot'),
  top: d.top.filter((s) => s.agent !== 'copilot'), recent: d.recent.filter((x) => x.agent !== 'copilot'), limits: { claude: d.limits.claude, codex: d.limits.codex } });

test('Copilot rows change nothing of Claude\'s and Codex\'s figures', () => {
  const a = prepare(docs(doc), NOW), b = prepare(docs(withoutCopilot(doc)), NOW);
  for (const agent of ['claude', 'codex']) assert.deepEqual(weekView(a, NOW, agent), weekView(b, NOW, agent), agent);
  const ba = burning(a.recent, 3), bb = burning(b.recent, 3);
  assert.deepEqual(ba, bb);
  assert.deepEqual(Object.keys(ba), ['claude', 'codex']);
  for (const r of RANGES) {
    const x = rangeView(a, r.id, null, NOW, []), y = rangeView(b, r.id, null, NOW, []);
    for (const k of ['claude', 'codex', 'cgroup', 'xgroup']) assert.deepEqual(x[k], y[k].map ? y[k].map((m) => ({ ...m, share: x[k].find((o) => o.id === m.id).share })) : y[k], `${r.id} ${k}`);
    assert.equal(y.copilot, undefined);
    assert.equal(y.pgroup, undefined);
  }
  assert.equal(b.copilot, undefined);
  assert.deepEqual(a.models, b.models); // Power Tools Settings' list: Claude's and Codex's models only
});

test('Copilot in reduce.js: its own agent and group, its requests; BYOK an other model of Copilot\'s', () => {
  const data = prepare(docs(doc), NOW);
  assert.equal(data.copilot.entitlement, 300);
  const byok = data.rows.filter((r) => r.from === 'copilot' && r.a === 'other');
  assert.equal(byok.length, 1);
  assert.equal(byok[0].pr, undefined);
  assert.equal(byok[0].cost, 0);
  const rv = rangeView(data, 'month', null, NOW, []);
  assert.deepEqual(rv.copilot.map((m) => m.id).sort(), ['claude-opus-5.5', 'gpt-6-luna']);
  assert.equal(rv.pgroup.pr, 31);
  assert.equal(rv.copilot.find((m) => m.id === 'claude-opus-5.5').pr, 30);
  assert.equal(rv.copilot.find((m) => m.id === 'claude-opus-5.5').name, 'Opus 5.5');
  const other = rv.other.find((m) => m.id === 'my-local-model');
  assert.equal(other.from, 'copilot');
  assert.equal(other.priced, false);
  // Burning now: Copilot's own, with its requests of the hour; the BYOK call is no one's.
  const b = burning(data.recent, 3, ['claude', 'codex', 'copilot']);
  assert.deepEqual(b.copilot.rows.map((x) => x.pr60).sort((x, y) => x - y), [1, 15]);
  assert.ok(b.copilot.rows.every((x) => x.agent === 'copilot'));
  assert.ok(data.recent.some((x) => x.agent === 'other'));
  assert.equal(modelName('claude-sonnet-4.5'), 'Sonnet 4.5');
});

test('Copilot\'s biggest sessions: one mostly on the person\'s own key is an other model\'s', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-copilot-byok-'));
  put(path.join(home, '.copilot', 'session-state', 'b', 'events.jsonl'), jl(
    start(NOW - H, '/work/code/byok'),
    call(NOW - 30 * MIN, 'b1', 'my-local-model', { in: 5000, out: 500, cost: 0 }, { isByok: true }),
    call(NOW - 20 * MIN, 'b2', 'gpt-6-luna', { in: 10, out: 5, cost: 1 }),
  ));
  const d = run(home, ['--no-state', '--no-devcontainers']);
  assert.equal(d.top[0].byokTok, 5500);
  const data = prepare(docs(d), NOW);
  assert.equal(data.top.find((s) => s.from === 'copilot').agent, 'other');
  // A paid session stays Copilot's.
  assert.equal(prepare(docs(doc), NOW).top.filter((s) => s.from === 'copilot').every((s) => s.agent === 'copilot'), true);
});

test('Copilot\'s month: a day a slot from its start, by premium requests, BYOK left out', () => {
  const data = prepare(docs(doc), NOW);
  const w = weekView(data, NOW, 'copilot');
  assert.equal(w.none, false);
  assert.equal(w.month, true);
  assert.equal(w.start, START);
  assert.equal(w.end, RESETS);
  assert.equal(w.pct, 45.2);
  assert.equal(w.entitlement, 300);
  assert.equal(w.pr, 31);
  assert.equal(w.times[1] - w.times[0], DAY);
  assert.equal(w.times.length, Math.ceil((NOW - START) / DAY) + 1);
  // Points by requests: alpha's old call 15, beta's 15, gamma's 1.
  const pts = Object.fromEntries(w.pts);
  const key = (p) => Object.keys(data.projects).find((k) => data.projects[k].path === `/work/code/${p}`);
  assert.ok(Math.abs(pts[key('alpha')] - 45.2 * 15 / 31) < 0.01);
  assert.ok(Math.abs(pts[key('gamma')] - 45.2 * 1 / 31) < 0.01);
  // The pace over the month's usable days.
  assert.equal(w.pace.state, 'ok');
  assert.ok(w.even.length > 2 * 29);
  assert.ok(Math.abs(w.even[w.even.length - 1][1] - 100) < 1e-9);
  // A reading of an ended month is stale: no month shown, its usage still is.
  const late = weekView(data, RESETS + H, 'copilot');
  assert.equal(late.none, true);
  assert.equal(late.stale, RESETS);
});

// ------------------------------------------------------------------ limits.js, pace.js

test('pace over a month: the week\'s results unchanged, the month counted to its end', () => {
  // From a local midnight to the one 30 calendar days on: 30 usable days in any time zone, clock
  // changes included (Nov 1 in New York), since none falls between 08:00 and midnight.
  const from = new Date(2026, 10, 1).getTime();
  assert.equal(usableMsBetween(from, new Date(2026, 11, 1).getTime(), MONTH_MAX_DAYS), 30 * USABLE_DAY_MS);
  // The week's loops stop at 10 days, as the statusline's do.
  assert.ok(usableMsBetween(from, from + 30 * DAY) <= 10 * USABLE_DAY_MS);
  assert.deepEqual(pace(40, NOW + 3 * DAY, NOW), pace(40, NOW + 3 * DAY, NOW, WEEK_MS));
  const p = pace(45, RESETS, NOW, RESETS - START, MONTH_MAX_DAYS);
  assert.equal(p.state, 'ok');
  assert.ok(p.projected > 45 && p.projected < 70, String(p.projected));
});

test('the month\'s words: "Copilot\'s month is dry", using % a day over its days', () => {
  const b = limitBlock(100, RESETS, RESETS - START, NOW);
  assert.equal(verdict('Copilot', b, null, NOW).one, "Copilot's month is dry.");
  const c = limitBlock(45.2, RESETS, RESETS - START, NOW);
  assert.match(verdict('Copilot', c, null, NOW).two, /^Using \d+(\.\d)?% a day\./);
  const w = limitBlock(40, NOW + 3 * DAY, WEEK_MS, NOW);
  assert.equal(verdict('Claude', { ...w, pace: { state: 'out' } }, null, NOW).one, "Claude's week is dry.");
});

test('the widget: Copilot\'s reading from the limits step, its row, old after 6 hours, all three will last', () => {
  const home = cacheHome([entry('2026-11-24T03:41:00.000-08:00', 54.8, RESETS)]);
  const r = limitsStep(home).copilot;
  assert.deepEqual(r, { at: NOW - 19 * MIN, unlimited: false, resets: RESETS, start: START, pct: 45.2, entitlement: 300 });
  const claude = { at: NOW - MIN, pct: 10, resets: NOW + 6 * DAY, samples: [] };
  const codex = { week: { pct: 10, resets: NOW + 6 * DAY, windowMs: WEEK_MS, samples: [] }, short: null };
  const rows = widgetRows(claude, codex, NOW, { ...r, pct: 10 });
  assert.deepEqual(rows.map((x) => x.agent), ['claude', 'codex', 'copilot']);
  const cp = rows[2];
  assert.equal(cp.month, true);
  assert.equal(cp.weekly, false);
  assert.equal(widgetForecast(rows, null).words, 'all will last');
  assert.equal(widgetForecast(rows.slice(0, 2), null).words, 'both will last');
  const old = widgetRows(null, null, NOW + 7 * H, r)[0];
  assert.equal(old.old, true);
  assert.match(old.words, /^as of /);
  // Without Copilot, the rows are the two of before.
  assert.deepEqual(widgetRows(claude, codex, NOW), widgetRows(claude, codex, NOW, null));
});

test('usage-agents.js: Claude, Codex, Copilot, each on unless its switch is false', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'codex', 'copilot']);
  for (const a of AGENTS) for (const k of ['id', 'name', 'long', 'icon', 'files', 'limit', 'window', 'cost']) assert.ok(a[k], `${a.id} ${k}`);
  const store = { [agentKey('codex')]: false, [agentKey('claude')]: true };
  const shared = (k) => store[k];
  assert.equal(agentOn(shared, 'claude'), true);
  assert.equal(agentOn(shared, 'codex'), false);
  assert.equal(agentOn(shared, 'copilot'), true);
  assert.deepEqual(agentsOn(shared), ['claude', 'copilot']);
});
