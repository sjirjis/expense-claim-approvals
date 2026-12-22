import { tourVideo } from './tour-video.js';
import { actionsFor, canSee, CATEGORIES, LIMIT_CENTS, money, PEOPLE, RECEIPTS, REMIND_AFTER_DAYS, STATUS, VIEWERS } from '../public/shared.js';
import { toCsv } from './csv.js';

const DAY = 86400000;
const MAX_SANDBOXES = 300;
const MAX_CLAIMS = 40;
const MAX_SKIPS = 15;
const TABLES = ['claims', 'history', 'emails', 'events'];
const OPEN = ['waiting', 'question', 'second', 'approved'];

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const cookieSid = (req) => /(?:^|;\s*)claims_sid=([0-9a-f-]{36})/.exec(req.headers.get('Cookie') || '')?.[1];
const nowFor = (sb) => Date.now() + sb.offset_ms;
const first = (p) => PEOPLE[p].name.split(' ')[0];

async function deleteSandboxes(env, where, ...binds) {
  await env.DB.batch([
    ...TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE sandbox_id IN (SELECT id FROM sandboxes WHERE ${where})`).bind(...binds)),
    env.DB.prepare(`DELETE FROM sandboxes WHERE ${where}`).bind(...binds),
  ]);
}

const event = (env, sid, at, level, msg) =>
  env.DB.prepare('INSERT INTO events (sandbox_id, at, level, msg) VALUES (?1, ?2, ?3, ?4)').bind(sid, at, level, msg);

// Sample claims, dated relative to today, so every visitor starts with something to look at.
async function createSandbox(env, sid) {
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM sandboxes').first('n');
  if (count >= MAX_SANDBOXES) await deleteSandboxes(env, 'id IN (SELECT id FROM sandboxes ORDER BY last_seen LIMIT 20)');
  const now = Date.now();
  const ago = (days) => Math.round(now - days * DAY);
  const day = (days) => new Date(ago(days)).toISOString().slice(0, 10);
  const claim = (no, who, receipt, extra) => {
    const c = { title: RECEIPTS[receipt]?.title, category: RECEIPTS[receipt]?.category, cents: RECEIPTS[receipt]?.cents, decided: null, finance: 0, ...extra };
    return env.DB.prepare(`INSERT INTO claims (sandbox_id, no, who, title, category, spent_on, cents, receipt, status, owner, reached_finance, submitted_at, waiting_since, decided_at)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)`)
      .bind(sid, no, who, c.title, c.category, day(c.sent + 0.5), c.cents, receipt, c.status, c.owner, c.finance, ago(c.sent), ago(c.since), c.decided === null ? null : ago(c.decided));
  };
  const past = (no, days, who, what, note = '') =>
    env.DB.prepare('INSERT INTO history (sandbox_id, no, at, who, what, note) VALUES (?1,?2,?3,?4,?5,?6)').bind(sid, no, ago(days), who, what, note);
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO sandboxes (id, last_seen) VALUES (?1, ?2)').bind(sid, now),
    claim(1001, 'maya', 'taxi', { sent: 6, since: 3, status: 'paid', owner: '', decided: 4.5, finance: 1 }),
    past(1001, 6, 'maya', 'Sent the claim'),
    past(1001, 4.5, 'dana', 'Approved'),
    past(1001, 3, 'sam', 'Marked as paid', 'Demo: no money moved.'),
    claim(1002, 'theo', 'parking', { sent: 2.2, since: 1, status: 'approved', owner: 'sam', decided: 1, finance: 1 }),
    past(1002, 2.2, 'theo', 'Sent the claim'),
    past(1002, 1, 'dana', 'Approved'),
    claim(1003, 'theo', '', { title: 'Replacement table linen after the gala', category: 'Event supplies', cents: 21275, sent: 1.1, since: 1.1, status: 'waiting', owner: 'dana' }),
    past(1003, 1.1, 'theo', 'Sent the claim'),
    past(1003, 1.1, 'system', 'Flagged: no receipt'),
    claim(1004, 'dana', 'lunch', { sent: 0.8, since: 0.8, status: 'waiting', owner: 'sam' }),
    past(1004, 0.8, 'dana', 'Sent the claim'),
    past(1004, 0.8, 'system', 'Sent to Sam Rivera, because nobody approves their own claim'),
    event(env, sid, now, 'info', 'Your private copy is ready, with four sample claims.'),
  ]);
}

// Flags are worked out from the data every time, so they can't go stale.
function flagsFor(c, all) {
  const flags = [];
  if (!c.receipt) flags.push({ kind: 'missing', text: 'No receipt attached' });
  else {
    const earlier = all.find((o) => o.no < c.no && o.receipt === c.receipt && o.status !== 'rejected');
    if (earlier) flags.push({ kind: 'duplicate', text: `Same receipt as claim #${earlier.no}` });
  }
  if (c.cents > LIMIT_CENTS) flags.push({ kind: 'limit', text: `Over ${money(LIMIT_CENTS)}: needs two approvals` });
  return flags;
}

async function allClaims(env, sid) {
  return (await env.DB.prepare('SELECT * FROM claims WHERE sandbox_id = ?1 ORDER BY no').bind(sid).all()).results;
}

function summaryFor(claims) {
  const sum = (statuses) => {
    const list = claims.filter((c) => statuses.includes(c.status));
    return { count: list.length, cents: list.reduce((n, c) => n + c.cents, 0) };
  };
  const decided = claims.filter((c) => c.decided_at);
  return {
    waiting: sum(['waiting', 'question', 'second']),
    approved: sum(['approved']),
    paid: sum(['paid']),
    rejected: sum(['rejected']),
    avgDays: decided.length ? Math.round((decided.reduce((n, c) => n + (c.decided_at - c.submitted_at), 0) / decided.length / DAY) * 10) / 10 : null,
  };
}

async function stateFor(env, sid, me) {
  const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
  const all = await allClaims(env, sid);
  const visible = all.filter((c) => canSee(c, me));
  const [history, inbox, waiting, events] = await env.DB.batch([
    env.DB.prepare('SELECT no, at, who, what, note FROM history WHERE sandbox_id = ?1 ORDER BY id').bind(sid),
    env.DB.prepare("SELECT id, no, at, sent_at, subject, body FROM emails WHERE sandbox_id = ?1 AND to_id = ?2 AND state = 'sent' ORDER BY sent_at DESC, id DESC").bind(sid, me.id),
    env.DB.prepare("SELECT id, no, at, to_id, subject FROM emails WHERE sandbox_id = ?1 AND state = 'waiting' ORDER BY id").bind(sid),
    env.DB.prepare('SELECT at, level, msg FROM events WHERE sandbox_id = ?1 ORDER BY id DESC LIMIT 60').bind(sid),
  ]);
  return {
    me: me.id,
    now: nowFor(sb),
    skippedDays: Math.round(sb.offset_ms / DAY),
    failEmail: !!sb.fail_email,
    claims: visible.reverse().map((c) => ({
      no: c.no, who: c.who, title: c.title, category: c.category, spent_on: c.spent_on, cents: c.cents, receipt: c.receipt,
      status: c.status, owner: c.owner, version: c.version, reached_finance: c.reached_finance,
      submitted_at: c.submitted_at, waiting_since: c.waiting_since,
      flags: flagsFor(c, all),
      history: history.results.filter((h) => h.no === c.no),
    })),
    inbox: inbox.results,
    waitingEmails: waiting.results,
    events: events.results,
    summary: summaryFor(visible),
    links: { home: env.HOMEPAGE_URL, upwork: env.UPWORK_URL },
  };
}

// Writes the history, event and email rows for one change. Each row is written only if
// the claim's last_op is ours, so a losing request leaves nothing behind.
function records(env, sid, no, op, at, { history = [], events = [], emails = [] }) {
  const mine = 'WHERE EXISTS (SELECT 1 FROM claims WHERE sandbox_id = ?1 AND no = ?2 AND last_op = ?3)';
  return [
    ...history.map(([who, what, note]) => env.DB.prepare(`INSERT INTO history (sandbox_id, no, at, who, what, note) SELECT ?1, ?2, ?4, ?5, ?6, ?7 ${mine}`).bind(sid, no, op, at, who, what, note || '')),
    ...events.map(([level, msg]) => env.DB.prepare(`INSERT INTO events (sandbox_id, at, level, msg) SELECT ?1, ?4, ?5, ?6 ${mine}`).bind(sid, no, op, at, level, msg)),
    ...emails.map(([to, subject, body]) => env.DB.prepare(`INSERT INTO emails (sandbox_id, no, at, to_id, subject, body, op) SELECT ?1, ?2, ?4, ?5, ?6, ?7, ?3 ${mine}`).bind(sid, no, op, at, to, subject, body)),
  ];
}

// The decision is already saved by now. Sending the email is a separate step that can fail on its own.
async function deliver(env, sid, op) {
  const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
  const { results } = await env.DB.prepare("SELECT to_id FROM emails WHERE sandbox_id = ?1 AND op = ?2 AND state = 'waiting' ORDER BY id").bind(sid, op).all();
  if (!results.length) return;
  const at = nowFor(sb);
  const names = [...new Set(results.map((r) => PEOPLE[r.to_id].name))].join(' and ');
  if (sb.fail_email) {
    await event(env, sid, at, 'bad', `Email to ${names} failed (test switch is on). The message is waiting. The claim itself is saved.`).run();
    return;
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE emails SET state = 'sent', sent_at = ?3 WHERE sandbox_id = ?1 AND op = ?2 AND state = 'waiting'").bind(sid, op, at),
    event(env, sid, at, 'good', `Email sent to ${names} (simulated).`),
  ]);
}

function readText(value, max = 200) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, max);
}

function readClaimFields(body) {
  const title = readText(body.title, 80);
  const cents = Math.round(Number(body.amount) * 100);
  const receipt = body.receipt === '' ? '' : Object.hasOwn(RECEIPTS, body.receipt) ? body.receipt : null;
  if (!title) return { error: 'Say what the money was for.' };
  if (!Number.isFinite(cents) || cents < 1 || cents > 1000000) return { error: 'Enter an amount between $0.01 and $10,000.' };
  if (!CATEGORIES.includes(body.category)) return { error: 'Pick a category.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.spent_on) || Number.isNaN(Date.parse(body.spent_on))) return { error: 'Pick the date you spent it.' };
  if (receipt === null) return { error: 'Pick one of the sample receipts, or no receipt.' };
  return { title, cents, receipt, category: body.category, spent_on: body.spent_on };
}

async function submit(env, sid, me, body) {
  if (me.role !== 'employee') return json({ error: 'Only the employee view sends claims in this demo.' }, 403);
  const f = readClaimFields(body);
  if (f.error) return json({ ok: false, message: f.error });
  const sb = await env.DB.prepare('UPDATE sandboxes SET next_no = next_no + 1 WHERE id = ?1 AND next_no < ?2 RETURNING *').bind(sid, 1001 + MAX_CLAIMS).first();
  if (!sb) return json({ ok: false, message: 'This demo copy is full. Press "Reset this demo" to start again.' });
  const no = sb.next_no - 1;
  const at = nowFor(sb);
  const op = crypto.randomUUID();
  const flags = flagsFor({ ...f, no }, await allClaims(env, sid));
  const warn = flags.filter((x) => x.kind !== 'limit');
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO claims (sandbox_id, no, who, title, category, spent_on, cents, receipt, status, owner, submitted_at, waiting_since, last_op)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'waiting','dana',?9,?9,?10)`).bind(sid, no, me.id, f.title, f.category, f.spent_on, f.cents, f.receipt, at, op),
    ...records(env, sid, no, op, at, {
      history: [[me.id, 'Sent the claim'], ...warn.map((x) => ['system', `Flagged: ${x.text.charAt(0).toLowerCase() + x.text.slice(1)}`]),
        ...(f.cents > LIMIT_CENTS ? [['system', `Over ${money(LIMIT_CENTS)}: a second approval will be needed`]] : [])],
      events: [
        ['info', `Claim #${no} saved: ${money(f.cents)}.`],
        warn.length ? ['warn', `Receipt check: ${warn.map((x) => x.text.toLowerCase()).join(', ')}. Flagged for the manager.`] : ['good', 'Receipt check: attached, and not used before.'],
        ['info', f.cents > LIMIT_CENTS ? `Amount check: over ${money(LIMIT_CENTS)}, so two approvals.` : `Amount check: ${money(LIMIT_CENTS)} or less, so one approval.`],
        ['info', `Claim #${no} is now with Dana Whitfield.`],
      ],
      emails: [['dana', `Claim #${no} from ${me.name}: ${money(f.cents)}`, `${me.name} sent a claim for "${f.title}".${warn.length ? ' Please note: ' + warn.map((x) => x.text).join('; ') + '.' : ''} It is waiting for your decision.`]],
    }),
  ]);
  await deliver(env, sid, op);
  return { no, message: `Claim #${no} sent. It is now with Dana Whitfield.` };
}

async function lost(env, sid, no, me, at) {
  const last = await env.DB.prepare("SELECT who, what FROM history WHERE sandbox_id = ?1 AND no = ?2 AND who != 'system' ORDER BY id DESC LIMIT 1").bind(sid, no).first();
  const c = await env.DB.prepare('SELECT status FROM claims WHERE sandbox_id = ?1 AND no = ?2').bind(sid, no).first();
  await event(env, sid, at, 'warn', `A second action on claim #${no} arrived too late and was refused. Nothing changed twice.`).run();
  const by = last ? `${PEOPLE[last.who].name} got there first (${last.what.toLowerCase()}). ` : '';
  return json({ ok: false, conflict: true, message: `Someone else acted on claim #${no} a moment before you. ${by}It now says "${STATUS[c.status]}". Your action was not applied.`, state: await stateFor(env, sid, me) });
}

async function act(env, sid, me, no, action, body) {
  const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
  const at = nowFor(sb);
  const c = await env.DB.prepare('SELECT * FROM claims WHERE sandbox_id = ?1 AND no = ?2').bind(sid, no).first();
  if (!c || !canSee(c, me)) return json({ error: 'You can’t see that claim.' }, 404);
  const refuse = async (message) => json({ ok: false, message, state: await stateFor(env, sid, me) });

  if (action !== 'answer' && c.who === me.id) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO history (sandbox_id, no, at, who, what) VALUES (?1,?2,?3,?4,?5)').bind(sid, no, at, me.id, 'Tried to decide their own claim. Blocked by the rules.'),
      event(env, sid, at, 'warn', `Blocked: ${me.name} tried to decide their own claim #${no}.`),
    ]);
    return refuse(`You can't approve your own claim. It stays with ${PEOPLE[c.owner]?.name || 'someone else'}.`);
  }
  if (Number(body.version) !== c.version) return lost(env, sid, no, me, at);
  if (!actionsFor(c, me).includes(action)) return json({ error: 'Your role can’t do that to this claim.' }, 403);

  const text = readText(body.text);
  if (action === 'reject' && !text) return refuse('Give a reason, so the person knows why.');
  if (action === 'ask' && !text) return refuse('Type your question first.');
  if (action === 'answer' && !text) return refuse('Type your answer first.');

  const op = crypto.randomUUID();
  const next = { status: c.status, owner: c.owner, reached: c.reached_finance, decided: c.decided_at, cents: c.cents, receipt: c.receipt, title: c.title };
  const out = { history: [], events: [], emails: [] };
  const who = PEOPLE[c.who].name;
  const about = `Your claim #${no} for "${c.title}" (${money(c.cents)})`;
  const approver = c.who === 'dana' ? 'sam' : 'dana';
  let message;

  if (action === 'approve' && c.status === 'waiting' && c.cents > LIMIT_CENTS) {
    Object.assign(next, { status: 'second', owner: 'sam', reached: 1 });
    out.history.push([me.id, 'Gave the first approval']);
    out.emails.push(['sam', `Claim #${no} needs a second approval`, `${me.name} approved ${who}'s claim for ${money(c.cents)}. It is over ${money(LIMIT_CENTS)}, so it needs your approval too.`]);
    out.emails.push([c.who, `Claim #${no}: first approval done`, `${about} was approved by ${me.name}. It now needs a second approval.`]);
    message = `First approval saved. Claim #${no} is now with Sam Rivera for the second one.`;
  } else if (action === 'approve') {
    Object.assign(next, { status: 'approved', owner: 'sam', reached: 1, decided: at });
    out.history.push([me.id, c.status === 'second' ? 'Gave the second approval' : 'Approved']);
    out.emails.push([c.who, `Claim #${no} approved`, `${about} is approved. Finance will pay it next.`]);
    if (me.id !== 'sam') out.emails.push(['sam', `Claim #${no} is ready to pay`, `${me.name} approved ${who}'s claim for ${money(c.cents)}.`]);
    message = `Approved. Claim #${no} is now with Sam Rivera to pay.`;
  } else if (action === 'reject') {
    Object.assign(next, { status: 'rejected', owner: '', decided: at });
    out.history.push([me.id, 'Rejected', text]);
    out.emails.push([c.who, `Claim #${no} rejected`, `${about} was rejected by ${me.name}. Reason: ${text}`]);
    message = `Rejected. ${who} has been told why.`;
  } else if (action === 'ask') {
    Object.assign(next, { status: 'question', owner: c.who });
    out.history.push([me.id, 'Asked a question', text]);
    out.emails.push([c.who, `A question about claim #${no}`, `${me.name} asks: ${text}`]);
    message = `Question sent. Claim #${no} is now with ${who}.`;
  } else if (action === 'answer') {
    if (body.receipt !== undefined && body.receipt !== c.receipt) {
      if (body.receipt !== '' && !Object.hasOwn(RECEIPTS, body.receipt)) return refuse('Pick one of the sample receipts, or no receipt.');
      next.receipt = body.receipt;
      out.history.push([me.id, body.receipt ? `Attached a receipt: ${RECEIPTS[body.receipt].label.toLowerCase()}` : 'Removed the receipt']);
    }
    Object.assign(next, { status: 'waiting', owner: approver });
    out.history.push([me.id, 'Answered and sent it back', text]);
    out.emails.push([approver, `Claim #${no}: ${who} answered`, `${who} says: ${text}. The claim is waiting for your decision again.`]);
    message = `Sent back. Claim #${no} is now with ${PEOPLE[approver].name}.`;
  } else {
    Object.assign(next, { status: 'paid', owner: '' });
    out.history.push([me.id, 'Marked as paid', 'Demo: no money moved.']);
    out.emails.push([c.who, `Claim #${no} paid`, `${about} was marked as paid. (Demo: no money moved.)`]);
    message = `Marked as paid. No money moved: this is a demo.`;
  }
  out.events.push([next.status === 'rejected' ? 'warn' : 'good', `${me.name}: ${out.history.at(-1)[1].toLowerCase()} on claim #${no}.`]);
  out.events.push(['info', next.owner ? `Claim #${no} now says "${STATUS[next.status]}" and is with ${PEOPLE[next.owner].name}.` : `Claim #${no} now says "${STATUS[next.status]}". Closed.`]);

  // The version check is what makes two clicks at once safe: only one update can match.
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE claims SET status = ?4, owner = ?5, reached_finance = ?6, decided_at = ?7, receipt = ?8, waiting_since = ?9, reminded_at = NULL, version = version + 1, last_op = ?10
      WHERE sandbox_id = ?1 AND no = ?2 AND version = ?3 RETURNING no`)
      .bind(sid, no, c.version, next.status, next.owner, next.reached, next.decided, next.receipt, at, op),
    ...records(env, sid, no, op, at, out),
  ]);
  if (!results[0].results.length) return lost(env, sid, no, me, at);
  await deliver(env, sid, op);
  return { no, message };
}

// Anything waiting two days or more gets a reminder to whoever holds it, at most once every two days.
async function sendReminders(env, sid) {
  const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
  const at = nowFor(sb);
  const cutoff = at - REMIND_AFTER_DAYS * DAY;
  const due = (await allClaims(env, sid)).filter((c) => OPEN.includes(c.status) && (c.reminded_at ?? c.waiting_since) <= cutoff);
  if (!due.length) return 0;
  // One batch for all of them, so a busy copy doesn't run dozens of separate database calls.
  const op = crypto.randomUUID();
  await env.DB.batch(due.flatMap((c) => {
    const days = Math.floor((at - c.waiting_since) / DAY);
    return [
      env.DB.prepare('UPDATE claims SET reminded_at = ?3, last_op = ?4 WHERE sandbox_id = ?1 AND no = ?2 AND reminded_at IS ?5 AND version = ?6').bind(sid, c.no, at, op, c.reminded_at, c.version),
      ...records(env, sid, c.no, op, at, {
        history: [['system', `Reminder to ${PEOPLE[c.owner].name}: waiting ${days} days`]],
        events: [['warn', `Claim #${c.no} has waited ${days} days. Reminder for ${PEOPLE[c.owner].name}.`]],
        emails: [[c.owner, `Reminder: claim #${c.no} is still waiting`, `${PEOPLE[c.who].name}'s claim for ${money(c.cents)} has been "${STATUS[c.status]}" for ${days} days. It is with you.`]],
      }),
    ];
  }));
  await deliver(env, sid, op);
  return due.length;
}

async function exportCsv(env, sid, me) {
  const all = await allClaims(env, sid);
  const date = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
  const rows = [['Claim', 'Employee', 'What for', 'Category', 'Spent on', 'Amount (USD)', 'Status', 'With', 'Sent', 'Decided', 'Flags']];
  for (const c of all.filter((x) => canSee(x, me))) {
    rows.push([c.no, PEOPLE[c.who].name, c.title, c.category, c.spent_on, c.cents / 100, STATUS[c.status], PEOPLE[c.owner]?.name || 'Closed',
      date(c.submitted_at), date(c.decided_at), flagsFor(c, all).map((f) => f.text).join('; ')]);
  }
  return new Response(toCsv(rows), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="expense-claims.csv"', 'Cache-Control': 'no-store' } });
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const personId = request.headers.get('X-Person') || 'maya';
  if (!VIEWERS.includes(personId)) return json({ error: 'Unknown person.' }, 400);
  // Stands in for sign-in: a real version takes this from the login, not from the page.
  const me = PEOPLE[personId];

  let sid = cookieSid(request);
  const ttl = Number(env.SANDBOX_TTL_SECONDS) * 1000;
  const known = sid && (await env.DB.prepare('UPDATE sandboxes SET last_seen = ?2 WHERE id = ?1 AND last_seen >= ?3 RETURNING id').bind(sid, Date.now(), Date.now() - ttl).first());
  let headers = {};
  const isLoad = request.method === 'GET' && url.pathname === '/api/state';
  if (!known) {
    if (sid) await deleteSandboxes(env, 'id = ?1', sid);
    // Only loading the screen creates a private copy. Anything else must already have one.
    if (!isLoad) return json({ error: 'Your demo copy expired. Reload the page to get a fresh one.' }, 401);
    sid = crypto.randomUUID();
    await createSandbox(env, sid);
    // Each new visitor also clears out copies nobody has used for a day.
    ctx?.waitUntil(deleteSandboxes(env, 'last_seen < ?1', Date.now() - ttl).catch(console.error));
    headers = { 'Set-Cookie': `claims_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${url.protocol === 'https:' ? '; Secure' : ''}` };
  }

  if (isLoad) {
    await sendReminders(env, sid);
    return json(await stateFor(env, sid, me), 200, headers);
  }
  if (request.method === 'GET' && url.pathname === '/api/export.csv') return exportCsv(env, sid, me);
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404);

  // Changes must come from this site's own pages.
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Not allowed' }, 403);
  const body = (await request.json().catch(() => null)) || {};
  const done = async (extra) => json({ ok: true, ...extra, state: await stateFor(env, sid, me) });

  const match = /^\/api\/claims\/(\d+)\/(approve|reject|ask|answer|pay)$/.exec(url.pathname);
  if (match) {
    const res = await act(env, sid, me, Number(match[1]), match[2], body);
    return res instanceof Response ? res : done(res);
  }
  switch (url.pathname) {
    case '/api/claims': {
      const res = await submit(env, sid, me, body);
      return res instanceof Response ? res : done(res);
    }
    case '/api/email/fail': {
      await env.DB.prepare('UPDATE sandboxes SET fail_email = ?2 WHERE id = ?1').bind(sid, body.on ? 1 : 0).run();
      const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
      await event(env, sid, nowFor(sb), body.on ? 'warn' : 'info', body.on ? 'Test switch ON: email will now fail.' : 'Test switch OFF: email works again. Press Retry to send what is waiting.').run();
      return done();
    }
    case '/api/email/retry': {
      const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
      const at = nowFor(sb);
      if (sb.fail_email) {
        await event(env, sid, at, 'bad', 'Retry failed: email is still switched to fail. Nothing was lost.').run();
        return done({ ok: false, message: 'Email is still failing. Turn off "Make email fail", then press Retry.' });
      }
      // One statement claims and sends the waiting messages, so two retries can't send one twice.
      const { results } = await env.DB.prepare("UPDATE emails SET state = 'sent', sent_at = ?2 WHERE sandbox_id = ?1 AND state = 'waiting' RETURNING id").bind(sid, at).all();
      const n = results.length;
      if (!n) return done({ message: 'Nothing is waiting. Each message is only sent once.' });
      await event(env, sid, at, 'good', `Retry: sent ${n} waiting email${n === 1 ? '' : 's'}, once each (simulated).`).run();
      return done({ sent: n, message: `Sent ${n} waiting message${n === 1 ? '' : 's'}, once.` });
    }
    case '/api/skip': {
      const sb = await env.DB.prepare('UPDATE sandboxes SET offset_ms = offset_ms + ?2 WHERE id = ?1 AND offset_ms < ?3 RETURNING *').bind(sid, REMIND_AFTER_DAYS * DAY, MAX_SKIPS * REMIND_AFTER_DAYS * DAY).first();
      if (!sb) return done({ ok: false, message: 'That is far enough. Press "Reset this demo" to start again.' });
      await event(env, sid, nowFor(sb), 'info', 'Demo clock moved ahead two days.').run();
      const n = await sendReminders(env, sid);
      return done({ message: n ? `Two days later: ${n} reminder${n === 1 ? '' : 's'} went out.` : 'Two days later: nothing was waiting, so no reminders.' });
    }
    case '/api/reset':
      await deleteSandboxes(env, 'id = ?1', sid);
      await createSandbox(env, sid);
      return done({ message: 'Demo reset to the four sample claims.' });
    default:
      return json({ error: 'Not found' }, 404);
  }
}

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === '/tour.mp4') return tourVideo(request, env.ASSETS);
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await handle(request, env, ctx);
    } catch (err) {
      console.error(err);
      return json({ error: 'Something went wrong in the demo. Try again.' }, 500);
    }
  },
};
