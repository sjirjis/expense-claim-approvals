// Starts one local server on port 4360 (throwaway database), runs the groups side by side in one
// browser, each with its own visitor copy, saves screenshots, then stops the server.
import { spawn, execSync } from 'node:child_process';
import { rmSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { toCsv } from '../src/csv.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'out');
const shots = join(root, 'screenshots');
const LIVE = !!process.env.TEST_URL; // TEST_URL = check the published site (skips what needs the local server)
const BASE = (process.env.TEST_URL || 'http://localhost:4360').replace(/\/$/, '');
const TTL = 40;
const started = Date.now();

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(shots, { recursive: true });
if (!LIVE) try { await fetch(BASE); throw new Error('Port 4360 is already in use. Stop that server first.'); } catch (e) { if (e.message.startsWith('Port')) throw e; }

const env = { ...process.env, PERSIST_TO: join(out, 'state'), WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
if (!LIVE) execSync('node scripts/setup.mjs', { cwd: root, env, stdio: 'inherit' });
const server = LIVE ? null : spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--port', '4360', '--test-scheduled', '--persist-to', join(out, 'state'), '--var', `SANDBOX_TTL_SECONDS:${TTL}`], { cwd: root, env });
let serverLog = '';
server?.stdout.on('data', (d) => (serverLog += d));
server?.stderr.on('data', (d) => (serverLog += d));
const stop = () => { try { process.platform === 'win32' ? execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: 'ignore' }) : server.kill(); } catch {} };

let passed = 0;
const ok = (name) => { passed++; console.log('PASS', name); };
const consoleErrors = [];
let browser;

const open = async (viewport = { width: 1440, height: 900 }) => {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  context.setDefaultTimeout(15000);
  const newPage = async () => {
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${m.text()} ${m.location().url}`));
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    await page.goto(BASE);
    await page.waitForSelector('.claim');
    return page;
  };
  return { context, page: await newPage(), newPage };
};
const api = async (context, as, path, body, headers = {}) => {
  const res = await context.request.fetch(BASE + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Person': as, ...headers }, data: body });
  const type = res.headers()['content-type'] || '';
  if (res.status() >= 500) console.error('SERVER', res.status(), path, (await res.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 300));
  return { status: res.status(), data: type.includes('json') ? await res.json() : await res.body() };
};
const stateOf = async (context, as) => (await api(context, as, '/api/state')).data;
const claimOf = async (context, no, as = 'dana') => (await stateOf(context, as)).claims.find((c) => c.no === no);
const settle = (page, text) => page.waitForSelector(`#notice:has-text("${text}")`);
const viewAs = async (page, id) => {
  await page.locator(`.role:has(input[value="${id}"])`).click();
  await page.waitForFunction((n) => document.querySelector('#main h2')?.textContent.includes(n), { maya: 'New claim', dana: 'Needs you', sam: 'Needs you' }[id]);
  if (id !== 'maya') await page.waitForFunction((id) => document.querySelectorAll('#main h2').length === 2 && document.querySelector(`input[value="${id}"]`).checked, id);
  await page.waitForTimeout(150);
};
const tab = (page, name) => page.click(`.tabs a[data-tab="${name}"]`);
const openClaim = async (page, no) => {
  const head = page.locator(`[data-open="${no}"]`);
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
};
const send = async (page, receipt, extra = {}) => {
  // Clear the last message so we wait for this send, not the one before.
  await page.evaluate(() => (document.querySelector('#notice').textContent = ''));
  if (receipt !== undefined) await page.locator(`.tile:has(input[value="${receipt}"])`).click();
  for (const [name, value] of Object.entries(extra)) await page.fill(`#newClaim [name="${name}"]`, value);
  await page.click('#newClaim button[type="submit"]');
  await settle(page, 'sent. It is now with Dana');
  await page.waitForFunction(() => document.querySelector('#newClaim [name="amount"]').value === '186.25');
};
const act = async (page, no, action, text) => {
  await openClaim(page, no);
  if (text !== undefined) await page.fill(`textarea[data-text="${no}"]`, text);
  await page.click(`[data-act="${action}"][data-no="${no}"]`);
};
const noSideScroll = async (page, label) => {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert(w[0] <= w[1], `${label}: page is ${w[0]}px wide in a ${w[1]}px window`);
};

async function mainFlow() {
  const { context, page } = await open();
  await page.screenshot({ path: join(shots, 'desktop.png') });
  assert.equal(await page.inputValue('[name="amount"]'), '186.25');
  await page.focus('#newClaim button[type="submit"]');
  await page.keyboard.press('Enter');
  await settle(page, 'Claim #1005 sent. It is now with Dana Whitfield.');
  await page.click('#panelBtn');
  await page.screenshot({ path: join(shots, 'panel.png') });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#panel').isVisible(), false);

  await page.click('#notice button'); // "Switch to manager"
  await page.waitForSelector('h2:has-text("Needs you")');
  await act(page, 1005, 'ask', '');
  await settle(page, 'Type your question first');
  await act(page, 1005, 'ask', 'Which event was this for?');
  await settle(page, 'Question sent');
  await viewAs(page, 'maya');
  await openClaim(page, 1005);
  await page.fill('[data-answer="1005"] textarea', 'The Alder family dinner.');
  await page.click('[data-answer="1005"] button[type="submit"]');
  await settle(page, 'Sent back');
  await viewAs(page, 'dana');
  await act(page, 1005, 'approve');
  await settle(page, 'Approved. Claim #1005');
  await viewAs(page, 'sam');
  await openClaim(page, 1005);
  await page.screenshot({ path: join(out, 'finance.png'), fullPage: true });
  await page.click('[data-act="pay"][data-no="1005"]');
  await settle(page, 'No money moved');
  const c = await claimOf(context, 1005);
  assert.equal(c.status, 'paid');
  assert.equal(c.owner, '');
  assert.deepEqual(c.history.map((h) => h.what), ['Sent the claim', 'Asked a question', 'Answered and sent it back', 'Approved', 'Marked as paid']);
  assert.deepEqual(c.history.map((h) => h.who), ['maya', 'dana', 'maya', 'dana', 'sam']);
  ok('submit (by keyboard), question, answer, approve, pay: one status, one owner, full history');

  await viewAs(page, 'maya');
  await tab(page, 'inbox');
  const mail = await page.locator('.mail').innerText();
  for (const t of ['A question about claim #1005', 'Claim #1005 approved', 'Claim #1005 paid']) assert(mail.includes(t), t);
  assert(!mail.includes('from Maya Ortiz'), 'maya sees the manager’s mail');
  await page.screenshot({ path: join(out, 'inbox.png'), fullPage: true });
  await page.click('[data-goto="1005"]');
  await page.waitForSelector('[data-claim="1005"].open');
  await tab(page, 'how');
  assert.match(await page.locator('.how').innerText(), /Nobody approves their own claim/);
  ok('each person’s on-screen inbox holds their own notices and links back to the claim');
  await context.close();
}

async function rules() {
  const { context, page } = await open();
  await send(page, 'hotel');
  await send(page, 'parking');
  await send(page, '');
  const [hotel, dup, none] = [await claimOf(context, 1005), await claimOf(context, 1006), await claimOf(context, 1007)];
  assert.deepEqual(hotel.flags.map((f) => f.kind), ['limit']);
  assert.deepEqual(dup.flags.map((f) => f.text), ['Same receipt as claim #1002']);
  assert.deepEqual(none.flags.map((f) => f.kind), ['missing']);
  ok('over-limit, duplicate receipt and missing receipt are flagged');

  await viewAs(page, 'dana');
  await act(page, 1005, 'approve');
  await settle(page, 'First approval saved');
  assert.equal((await claimOf(context, 1005)).status, 'second');
  assert.equal((await claimOf(context, 1005)).owner, 'sam');
  await act(page, 1004, 'approve');
  await settle(page, 'You can\'t approve your own claim');
  let own = await claimOf(context, 1004);
  assert.equal(own.status, 'waiting');
  assert(own.history.some((h) => h.what.includes('Blocked')));
  await page.screenshot({ path: join(out, 'manager.png'), fullPage: true });
  await act(page, 1006, 'reject', '');
  await settle(page, 'Give a reason');
  await act(page, 1006, 'reject', 'This parking stub was already claimed.');
  await settle(page, 'Rejected');
  assert.equal((await claimOf(context, 1006)).owner, '');
  await viewAs(page, 'sam');
  await act(page, 1005, 'approve');
  await settle(page, 'Approved. Claim #1005');
  assert.equal((await claimOf(context, 1005)).status, 'approved');
  await act(page, 1004, 'approve');
  await settle(page, 'Approved. Claim #1004');
  ok('over the limit takes two people; own claim is refused and goes to finance; rejection needs a reason');

  const maya = await stateOf(context, 'maya');
  assert(maya.claims.length && maya.claims.every((c) => c.who === 'maya'));
  assert.equal(maya.summary.paid.count, 1);
  const sam = await stateOf(context, 'sam');
  assert(!sam.claims.some((c) => [1003, 1006, 1007].includes(c.no)), 'finance sees claims not yet approved');
  const v = (no) => ({ version: no.version, text: 'x' });
  const c1003 = await claimOf(context, 1003);
  const c1007 = await claimOf(context, 1007);
  assert.equal((await api(context, 'maya', '/api/claims/1003/approve', v(c1003))).status, 404);
  assert.equal((await api(context, 'sam', '/api/claims/1003/approve', v(c1003))).status, 404);
  assert.equal((await api(context, 'maya', '/api/claims/1007/approve', v(c1007))).data.ok, false, 'approved own claim');
  assert.equal((await api(context, 'maya', '/api/claims/1007/pay', v(c1007))).data.ok, false);
  assert.equal((await api(context, 'dana', '/api/claims/1005/pay', v(await claimOf(context, 1005)))).status, 403);
  assert.equal((await api(context, 'dana', '/api/claims', { title: 'x', amount: '1', category: 'Other', spent_on: '2026-01-01', receipt: '' })).status, 403);
  assert.equal((await api(context, 'theo', '/api/state')).status, 400);
  assert.equal((await api(context, 'maya', '/api/claims', { title: 'x', amount: '-5', category: 'Other', spent_on: '2026-01-01', receipt: '' })).data.ok, false);
  assert.equal((await api(context, 'maya', '/api/claims', { title: 'x', amount: '5', category: 'Other', spent_on: '2026-01-01', receipt: '../x' })).data.ok, false);
  assert.equal((await claimOf(context, 1007)).status, 'waiting');
  ok('the server itself refuses what a role may not see or do');
  await context.close();
}

async function failures() {
  const { context, page, newPage } = await open();
  await page.check('#failSwitch');
  await page.waitForSelector('#log:has-text("email will now fail")', { state: 'attached' });
  await send(page);
  await page.waitForSelector('#alert:has-text("1 email is waiting")');
  assert.equal((await claimOf(context, 1005)).owner, 'dana');
  assert.equal((await stateOf(context, 'dana')).inbox.length, 0);
  await page.click('#panelBtn');
  await page.screenshot({ path: join(out, 'panel-failed.png') });
  await page.click('#outbox [data-retry]');
  await settle(page, 'still failing');
  await page.click('#panelClose');
  await viewAs(page, 'dana');
  await act(page, 1005, 'approve');
  await settle(page, 'Approved');
  assert.equal((await claimOf(context, 1005)).status, 'approved', 'decision must count while email fails');
  await page.uncheck('#failSwitch');
  await page.waitForSelector('#log:has-text("email works again")', { state: 'attached' });
  const before = (await stateOf(context, 'dana')).waitingEmails.length;
  assert.equal(before, 3);
  const retries = await Promise.all([api(context, 'dana', '/api/email/retry', {}), api(context, 'dana', '/api/email/retry', {})]);
  assert.equal(retries.reduce((n, r) => n + (r.data.sent || 0), 0), before, 'sent more or less than once');
  const after = await stateOf(context, 'dana');
  assert.equal(after.waitingEmails.length, 0);
  assert.equal(after.inbox.filter((m) => m.no === 1005).length, 1);
  await api(context, 'dana', '/api/email/retry', {});
  assert.equal((await stateOf(context, 'dana')).inbox.filter((m) => m.no === 1005).length, 1);
  ok('email failure: decision counts, message waits, Retry (even twice at once) sends it once');

  // Retry button in the red bar. No wait after the switch: on a slow connection the next click must still count.
  await page.route('**/api/**', async (r) => { await new Promise((d) => setTimeout(d, 500)); await r.continue(); });
  await page.reload();
  await page.waitForSelector('.claim');
  assert.equal(await page.locator('#alert').innerText(), '');
  await page.check('#failSwitch');
  await act(page, 1003, 'ask', 'Do you have the receipt?');
  await page.waitForSelector('#alert [data-retry]');
  await page.uncheck('#failSwitch');
  await page.waitForSelector('#failSwitch:not(:checked)');
  await page.waitForTimeout(300);
  await page.click('#alert [data-retry]');
  await settle(page, 'Sent 1 waiting message, once');
  // Click, then switch person before the reply: the new person's screen must win.
  await page.click('#failSwitch');
  await page.click('#failSwitch');
  await viewAs(page, 'maya');
  await page.waitForTimeout(1200);
  assert(await page.locator('#newClaim').isVisible());
  assert.equal((await stateOf(context, 'maya')).failEmail, false);
  await page.unroute('**/api/**');
  await page.reload();
  await page.waitForSelector('.claim');
  ok('on a slow connection no click is lost and the right person stays on screen');
  assert.equal(await page.locator('#alert').innerText(), '');

  // Two screens, same claim, same moment: the on-page test button.
  await viewAs(page, 'maya');
  await send(page, 'train');
  await viewAs(page, 'dana');
  await openClaim(page, 1006);
  await page.click('[data-race="1006"]');
  await settle(page, 'Only one counted');
  let c = await claimOf(context, 1006);
  assert(['approved', 'rejected'].includes(c.status));
  assert.equal(c.history.filter((h) => ['Approved', 'Rejected'].includes(h.what)).length, 1);
  assert.equal((await stateOf(context, 'maya')).inbox.filter((m) => m.no === 1006).length, 1);
  await page.screenshot({ path: join(out, 'two-at-once.png') });

  // Two real tabs: the second one is out of date and is told so.
  await viewAs(page, 'maya');
  await send(page, 'market');
  await viewAs(page, 'dana');
  const other = await newPage();
  await viewAs(other, 'dana');
  await openClaim(other, 1007);
  await page.bringToFront();
  await act(page, 1007, 'approve');
  await settle(page, 'Approved');
  // A hidden headless tab never reloads by itself here, so its button is still the old one.
  await other.click('[data-act="reject"][data-no="1007"]', { trial: true }).catch(() => {});
  await other.fill('textarea[data-text="1007"]', 'Too late');
  await other.click('[data-act="reject"][data-no="1007"]');
  await settle(other, 'Someone else acted on claim #1007');
  assert.equal((await claimOf(context, 1007)).status, 'approved');
  await viewAs(page, 'sam');
  await openClaim(page, 1007);
  await page.click('[data-race="1007"]');
  await settle(page, 'Only one counted');
  c = await claimOf(context, 1007);
  assert.equal(c.history.filter((h) => h.what === 'Marked as paid').length, 1);
  ok('two actions on one claim at once: one result, and the other person is told');
  await context.close();
}

async function remindersSummaryCsv() {
  const { context, page } = await open();
  await send(page, 'train', { title: '=HYPERLINK("http://x","click"), with "quotes"' });
  assert.equal((await stateOf(context, 'dana')).claims.some((c) => c.history.some((h) => h.what.startsWith('Reminder'))), false);
  await page.click('#skipBtn');
  await settle(page, '4 reminders went out');
  assert.match(await page.locator('#clock').innerText(), /2 days ahead/);
  let s = await stateOf(context, 'dana');
  assert(s.inbox.some((m) => m.subject.includes('Reminder: claim #1003')));
  assert(s.claims.find((c) => c.no === 1005).history.some((h) => h.what === 'Reminder to Dana Whitfield: waiting 2 days'));
  await stateOf(context, 'dana');
  assert.equal((await stateOf(context, 'dana')).inbox.filter((m) => m.no === 1003 && m.subject.startsWith('Reminder')).length, 1, 'reminder repeated on reload');
  ok('skipping ahead two days sends one reminder per waiting claim, to whoever holds it');

  await viewAs(page, 'dana');
  await act(page, 1003, 'approve');
  await settle(page, 'Approved');
  await tab(page, 'summary');
  s = await stateOf(context, 'dana');
  const decided = s.claims.filter((c) => ['paid', 'approved'].includes(c.status));
  assert.equal(s.summary.waiting.count, 2);
  assert.equal(s.summary.approved.count, 2);
  assert.equal(s.summary.paid.count, 1);
  assert.equal(decided.length, 3);
  assert(s.summary.avgDays > 1 && s.summary.avgDays < 3, `average ${s.summary.avgDays}`);
  assert.match(await page.locator('.stats').innerText(), new RegExp(String(s.summary.avgDays)));
  await page.screenshot({ path: join(out, 'summary.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#csvBtn')]);
  assert.equal(download.suggestedFilename(), 'expense-claims.csv');
  const file = join(out, 'claims.csv');
  await download.saveAs(file);
  const bytes = readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const rows = bytes.toString('utf8').slice(1).trimEnd().split('\r\n').map((line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].slice(0, 11).map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));
  assert.equal(rows.length, 6);
  assert(rows.every((r) => r.length === 11));
  const evil = rows.find((r) => r[0] === '1005');
  assert.equal(evil[2], '\'=HYPERLINK("http://x","click"), with "quotes"');
  assert.equal(evil[5], '57');
  for (const bad of ['=1', '+1', '-1', '@a', '  =1', '\tx']) assert(toCsv([[bad]]).includes(`"'${bad}"`), bad);
  const mine = (await api(context, 'maya', '/api/export.csv')).data.toString();
  assert(!mine.includes('Theo'), 'employee download holds other people’s claims');
  ok('summary adds up; CSV has a BOM, parses column by column, and formulas are disarmed');

  await page.click('#resetBtn');
  await settle(page, 'Demo reset');
  s = await stateOf(context, 'dana');
  assert.deepEqual(s.claims.map((c) => c.no).sort(), [1001, 1002, 1003, 1004]);
  assert.equal(s.skippedDays, 0);
  ok('reset brings back the four sample claims');
  await context.close();
}

async function expiry() {
  const a = await open();
  const b = await open();
  await send(a.page);
  assert.equal((await stateOf(b.context, 'dana')).claims.length, 4);
  assert.equal((await api(b.context, 'dana', '/api/claims/1005/approve', { version: 1 })).status, 404);
  assert.equal((await api(a.context, 'dana', '/api/reset', {}, { Origin: 'http://elsewhere.example' })).status, 403);
  ok('visitors are separate, and other websites cannot post');
  await new Promise((r) => setTimeout(r, (TTL + 2) * 1000));
  assert.equal((await api(a.context, 'dana', '/api/claims/1005/approve', { version: 1 })).status, 401);
  assert.equal((await stateOf(a.context, 'dana')).claims.length, 4, 'expired copy came back');
  // That fresh copy also triggers the clean-up of everyone else's expired copies.
  const sid = (await b.context.cookies()).find((c) => c.name === 'claims_sid').value;
  const dir = join(out, 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const db = new DatabaseSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')), { readOnly: true });
  const left = () => db.prepare('SELECT count(*) n FROM sandboxes WHERE id = ?').get(sid).n;
  for (let i = 0; left() && i < 20; i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal(left(), 0, 'an expired copy was not cleaned up');
  db.close();
  ok('an unused visitor copy expires and a fresh one replaces it');
  await a.context.close();
  await b.context.close();
}

async function phone() {
  const { context, page } = await open({ width: 390, height: 844 });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
  await page.screenshot({ path: join(shots, 'mobile.png') });
  await page.screenshot({ path: join(out, 'mobile-full.png'), fullPage: true });
  await noSideScroll(page, 'employee');
  await send(page, 'hotel');
  await noSideScroll(page, 'after sending');
  await page.screenshot({ path: join(out, 'mobile-sent.png') });
  // Keyboard: arrow keys move between roles.
  await page.focus('input[name="as"][value="maya"]');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('h2:has-text("Needs you")');
  await openClaim(page, 1005);
  await noSideScroll(page, 'manager');
  await page.screenshot({ path: join(out, 'mobile-manager.png'), fullPage: true });
  for (const t of ['inbox', 'summary', 'how']) {
    await tab(page, t);
    await page.waitForTimeout(150);
    await noSideScroll(page, t);
    await page.screenshot({ path: join(out, `mobile-${t}.png`), fullPage: true });
  }
  await page.click('#panelBtn');
  await noSideScroll(page, 'panel');
  await page.screenshot({ path: join(out, 'mobile-panel.png') });
  await page.keyboard.press('Escape');
  const receipts = await page.evaluate(() => Promise.all(['market', 'hotel', 'train', 'parking', 'taxi', 'lunch'].map((r) => new Promise((res) => { const i = new Image(); i.onload = () => res(true); i.onerror = () => res(false); i.src = `receipts/${r}.svg`; }))));
  assert(receipts.every(Boolean), 'a receipt drawing is broken');
  ok('390px: no sideways scrolling on any screen; keyboard switches role and closes the panel');
  await context.close();
}

function historyIsLocked() {
  const dir = join(out, 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const db = new DatabaseSync(join(dir, file));
  assert.throws(() => db.exec("UPDATE history SET note = 'changed'"), /history cannot be edited/);
  db.close();
  ok('the database refuses to edit history rows');
}

try {
  for (let i = 0; ; i++) { try { await fetch(BASE); break; } catch { assert(i < 90, 'server did not start'); await new Promise((r) => setTimeout(r, 1000)); } }
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }));
  const results = await Promise.allSettled([mainFlow(), rules(), failures(), remindersSummaryCsv(), ...(LIVE ? [] : [expiry()]), phone()]);
  const bad = results.filter((r) => r.status === 'rejected');
  if (bad.length) throw new AggregateError(bad.map((r) => r.reason), `${bad.length} group(s) failed`);
  // The only expected one would be from an expired copy, and those checks don't go through a page.
  assert.deepEqual(consoleErrors, []);
  ok('no console errors');
  await browser.close();
  stop();
  await new Promise((r) => setTimeout(r, 1500));
  if (!LIVE) historyIsLocked();
  else console.log('SKIP old-copy cleanup and the direct database check (local only)');
  console.log(`\nAll ${passed} checks passed in ${Math.round((Date.now() - started) / 1000)}s.`);
} catch (e) {
  console.error(e);
  console.error(serverLog.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  stop();
}
