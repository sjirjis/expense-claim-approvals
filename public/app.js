import { actionsFor, CATEGORIES, LIMIT_CENTS, money, PEOPLE, RECEIPTS, REMIND_AFTER_DAYS, STATUS, VIEWERS } from './shared.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const clockTime = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
const nameOf = (id) => (id === 'system' ? 'System' : PEOPLE[id]?.name || 'Nobody (closed)');
const firstName = (id) => PEOPLE[id].name.split(' ')[0];

let me = VIEWERS.includes(sessionStorage.getItem('as')) ? sessionStorage.getItem('as') : 'maya';
let state = null;
let openNo = null; // the claim shown expanded
let nextStep = null; // the person the visitor should switch to next
let queue = Promise.resolve(); // one request at a time from this screen, in the order clicked
const waiting = new Set(); // requests not answered yet, so a double click counts once
let form = null; // what's typed in the new-claim form, kept across repaints
let expired = false;

const tab = () => (['inbox', 'summary', 'how'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'claims');
const freshForm = (receipt = 'market') => {
  const r = RECEIPTS[receipt] || RECEIPTS.market;
  return { receipt, title: r.title, amount: (r.cents / 100).toFixed(2), category: r.category, spent_on: new Date().toLocaleDateString('en-CA') };
};

async function api(path, body, as = me) {
  const res = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Person': as, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) expired = true;
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

function say(message, bad = false) {
  const n = $('#notice');
  n.className = message ? (bad ? 'show bad' : 'show') : '';
  const go = !bad && nextStep && nextStep !== me ? `<button type="button" class="btn btn-small btn-solid" data-as="${nextStep}">Switch to ${esc(PEOPLE[nextStep].job.toLowerCase())}: ${esc(firstName(nextStep))}</button>` : '';
  n.innerHTML = message ? `<span>${esc(message)}</span>${go}` : '';
}

const inTurn = (job) => (queue = queue.then(job, job));
const load = () => inTurn(loadNow);

async function loadNow() {
  const as = me;
  try {
    const data = await api('/api/state', undefined, as);
    if (as !== me) return;
    state = data;
    paint();
  } catch (e) { say(e.message, true); }
}

async function send(path, body) {
  const as = me;
  const key = JSON.stringify([as, path, body]);
  if (waiting.has(key)) return;
  waiting.add(key);
  return inTurn(() => sendNow(path, body, as)).finally(() => waiting.delete(key));
}

async function sendNow(path, body, as) {
  try {
    const data = await api(path, body, as);
    if (as !== me) return data; // the visitor has switched person; that view loads next
    state = data.state;
    const claim = data.no && state.claims.find((c) => c.no === data.no);
    nextStep = claim && claim.owner && claim.owner !== me && VIEWERS.includes(claim.owner) ? claim.owner : null;
    if (data.ok && data.no) openNo = data.no;
    paint();
    say(data.message || '', data.ok === false);
    return data;
  } catch (e) {
    say(e.message, true);
    if (!expired) await loadNow();
  }
}

// Two requests leave at the same instant, as if from two screens.
async function race(no) {
  const c = state.claims.find((x) => x.no === no);
  const calls = c.status === 'approved' ? [['pay', {}], ['pay', {}]] : [['approve', {}], ['reject', { text: 'Sent from the second screen' }]];
  const label = { pay: 'Mark as paid', approve: 'Approve', reject: 'Reject' };
  try {
    const results = await Promise.all(calls.map(([action, extra]) => api(`/api/claims/${no}/${action}`, { version: c.version, ...extra })));
    await load();
    nextStep = null;
    const won = results.findIndex((r) => r.ok);
    const lostOne = results.find((r) => !r.ok);
    say(`Two screens pressed at once ("${label[calls[0][0]]}" and "${label[calls[1][0]]}"). Only one counted: ${won < 0 ? 'neither' : `screen ${won + 1}, "${label[calls[won][0]]}"`}. The other was told: ${lostOne?.message || ''}`);
  } catch (e) { say(e.message, true); }
}

function stamp(status) { return `<span class="stamp st-${status}">${esc(STATUS[status])}</span>`; }

function actionArea(c) {
  const acts = actionsFor(c, PEOPLE[me]);
  if (!acts.length) return '';
  if (acts.includes('answer')) {
    const asked = [...c.history].reverse().find((h) => h.what === 'Asked a question');
    return `<form class="actions" data-answer="${c.no}">
      <p class="quote"><b>${esc(nameOf(asked?.who))} asks:</b> ${esc(asked?.note)}</p>
      <label>Your answer<textarea name="text" rows="2" maxlength="200">Yes, it was for the client event. Details are on the receipt.</textarea></label>
      <label>Receipt<select name="receipt">${receiptOptions(c.receipt)}</select></label>
      <button class="btn btn-solid" type="submit">Answer and send back</button>
    </form>`;
  }
  if (acts.includes('pay')) {
    return `<div class="actions">
      <div class="buttons"><button class="btn btn-go" data-act="pay" data-no="${c.no}" type="button">Mark as paid</button><span class="sim">Simulated: no money moves</span></div>
      <button class="linkbtn" data-race="${c.no}" type="button">Test: press "Mark as paid" on two screens at once</button>
    </div>`;
  }
  const own = c.who === me;
  return `<div class="actions">
    ${own ? '<p class="quote">This is your own claim. Press Approve and see what the rules do.</p>' : ''}
    <label>Reason or question (needed to reject or ask)<textarea data-text="${c.no}" rows="2" maxlength="200" placeholder="For example: which event was this for?"></textarea></label>
    <div class="buttons">
      <button class="btn btn-go" data-act="approve" data-no="${c.no}" type="button">${c.status === 'second' ? 'Give second approval' : 'Approve'}</button>
      <button class="btn" data-act="ask" data-no="${c.no}" type="button">Ask a question</button>
      <button class="btn btn-stop" data-act="reject" data-no="${c.no}" type="button">Reject</button>
    </div>
    ${own ? '' : `<button class="linkbtn" data-race="${c.no}" type="button">Test: approve and reject from two screens at once</button>`}
  </div>`;
}

function claimCard(c) {
  const open = openNo === c.no;
  const flags = c.flags.map((f) => `<li class="flag flag-${f.kind}">${esc(f.text)}</li>`).join('')
    + (me === 'dana' && c.who === me && c.status === 'waiting' ? '<li class="flag flag-own">Your own claim: open it and try to approve it</li>' : '');
  const withWho = c.owner ? `With <b>${esc(c.owner === me ? 'you' : nameOf(c.owner))}</b>` : 'Closed';
  return `<li class="claim${open ? ' open' : ''}" data-claim="${c.no}">
    <button class="claim-head" type="button" aria-expanded="${open}" data-open="${c.no}">
      <span class="what"><b>${esc(c.title)}</b><small>#${c.no} &middot; ${esc(nameOf(c.who))} &middot; ${esc(c.category)}</small></span>
      <span class="amt">${money(c.cents)}</span>
      <span class="state">${stamp(c.status)}<small>${withWho}</small></span>
      <span class="chev" aria-hidden="true"></span>
    </button>
    ${flags ? `<ul class="flags">${flags}</ul>` : ''}
    ${open ? `<div class="detail">
      <figure>${c.receipt ? `<img src="receipts/${c.receipt}.svg" alt="Sample receipt: ${esc(RECEIPTS[c.receipt].label)}" width="220" height="289">` : '<div class="noreceipt">No receipt attached</div>'}<figcaption>Spent ${esc(c.spent_on)}</figcaption></figure>
      <div>
        ${actionArea(c)}
        <h4>History <small>can't be edited</small></h4>
        <ol class="history">${c.history.map((h) => `<li class="${h.who === 'system' ? 'sys' : ''}"><time>${when(h.at)}</time><span><b>${esc(nameOf(h.who))}</b> ${esc(h.what)}${h.note ? `<em>${esc(h.note)}</em>` : ''}</span></li>`).join('')}</ol>
      </div>
    </div>` : ''}
  </li>`;
}

const receiptOptions = (selected) => Object.entries(RECEIPTS).map(([id, r]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${esc(r.label)}, ${money(r.cents)}</option>`).join('') + `<option value=""${selected === '' ? ' selected' : ''}>No receipt</option>`;

function newClaimForm() {
  form ||= freshForm();
  const tiles = [...Object.entries(RECEIPTS), ['', { label: 'No receipt', hint: 'gets flagged' }]].map(([id, r]) => `
    <label class="tile"><input type="radio" name="receipt" value="${id}"${form.receipt === id ? ' checked' : ''}>
      ${id ? `<img src="receipts/${id}.svg" alt="" width="74" height="97">` : '<span class="blank" aria-hidden="true">?</span>'}
      <span><b>${esc(r.label)}</b><small>${esc(r.hint)}</small></span></label>`).join('');
  return `<form id="newClaim" class="card newclaim" novalidate>
    <h2>New claim</h2>
    <p class="hint">Already filled in. Pick a receipt and press send.</p>
    <fieldset class="tiles"><legend>Receipt <small>Samples only. A real version takes your own photos or files.</small></legend>${tiles}</fieldset>
    <div class="fields">
      <label class="wide">What was it for?<input name="title" maxlength="80" value="${esc(form.title)}"></label>
      <label>Amount (USD)<input name="amount" inputmode="decimal" value="${esc(form.amount)}"></label>
      <label>Date spent<input name="spent_on" type="date" value="${esc(form.spent_on)}"></label>
      <label class="wide">Category<select name="category">${CATEGORIES.map((c) => `<option${c === form.category ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
    </div>
    <button class="btn btn-solid btn-big" type="submit">Send claim</button>
  </form>`;
}

const list = (title, claims, empty) => `<section class="group"><h2>${title} <span class="count">${claims.length}</span></h2>${claims.length ? `<ul class="claims">${claims.map(claimCard).join('')}</ul>` : `<p class="empty">${empty}</p>`}</section>`;

function claimsView() {
  if (me === 'maya') return `<div class="two">${newClaimForm()}${list('My claims', state.claims, 'No claims yet.')}</div>`;
  const mine = state.claims.filter((c) => c.owner === me);
  const rest = state.claims.filter((c) => !mine.includes(c));
  return list('Needs you', mine, 'Nothing is waiting on you.') + list(me === 'dana' ? 'Everyone else’s turn, or done' : 'Already handled', rest, 'Nothing here yet.');
}

function inboxView() {
  return `<section class="card"><h2>${esc(nameOf(me))}'s inbox <span class="sim">Simulated: no real email is sent</span></h2>
    ${state.inbox.length ? `<ul class="mail">${state.inbox.map((m) => `<li><div><b>${esc(m.subject)}</b><time>${when(m.sent_at)}</time></div><p>${esc(m.body)}</p><button class="linkbtn" type="button" data-goto="${m.no}">Open claim #${m.no}</button></li>`).join('')}</ul>` : '<p class="empty">No messages yet. They arrive when a claim needs you or something happens to yours.</p>'}
  </section>`;
}

function summaryView() {
  const s = state.summary;
  const tile = (label, v) => `<div class="tilestat"><b>${v.count}</b><span>${label}</span><small>${money(v.cents)}</small></div>`;
  return `<section class="card"><h2>Summary</h2>
    <p class="hint">${me === 'maya' ? 'Your own claims only.' : me === 'sam' ? 'Claims that have reached finance.' : 'All team claims.'}</p>
    <div class="stats">${tile('waiting', s.waiting)}${tile('approved, not paid', s.approved)}${tile('paid', s.paid)}
      <div class="tilestat"><b>${s.avgDays ?? '-'}</b><span>average days to decide</span><small>${s.rejected.count} rejected</small></div></div>
    <button id="csvBtn" class="btn btn-solid" type="button">Download CSV for Excel</button>
  </section>`;
}

function howView() {
  return `<section class="card how"><h2>How it works</h2>
    <h3>The rules run by themselves</h3>
    <ul>
      <li><b>Over ${money(LIMIT_CENTS)}</b> needs two approvals: the manager, then finance.</li>
      <li><b>No receipt</b>, or a receipt already on another claim, is flagged for whoever decides.</li>
      <li><b>Nobody approves their own claim.</b> A manager's claim goes to finance.</li>
      <li><b>Waiting ${REMIND_AFTER_DAYS} days</b> sends a reminder to the person holding it.</li>
    </ul>
    <h3>When things go wrong</h3>
    <ul>
      <li>If email fails, the decision still counts. The message waits, and Retry sends it once.</li>
      <li>If two people act on one claim at once, one result is kept and the other person is told.</li>
    </ul>
    <h3>Real here, and not</h3>
    <ul>
      <li><b>Real:</b> the claims, rules, roles, history and download. The server checks every action, not just the page.</li>
      <li><b>Simulated:</b> emails (on-screen inbox) and payment (no money moves).</li>
      <li><b>Different in a real version:</b> people sign in (the role switch is for the demo), upload their own receipts, and get real email.</li>
    </ul>
    <details><summary>Technical detail</summary><p>A Cloudflare Worker with a D1 database. Each visitor gets a private copy that expires after a day unused. Each claim carries a version number, so only one of two simultaneous changes can apply. The database refuses edits to history rows.</p></details>
  </section>`;
}

function paint() {
  if (!state) return;
  const focused = document.activeElement;
  const key = focused && $('#main').contains(focused) ? ['open', 'act', 'race'].map((k) => focused.dataset[k] && `[data-${k}="${focused.dataset[k]}"]${focused.dataset.no ? `[data-no="${focused.dataset.no}"]` : ''}`).find(Boolean) : null;
  const typed = new Map([...document.querySelectorAll('textarea[data-text]')].map((t) => [t.dataset.text, t.value]));

  $('#homeLink').href = state.links.home;
  $('#upworkLink').href = $('#upworkFoot').href = state.links.upwork;
  $('#roles').innerHTML = VIEWERS.map((id) => {
    const p = PEOPLE[id];
    const n = state.me === id ? state.claims.filter((c) => c.owner === id).length : 0;
    return `<label class="role"><input type="radio" name="as" value="${id}"${id === me ? ' checked' : ''}><span><b>${p.job}</b><small>${p.name}, ${p.what}</small>${n ? `<i>${n} with you</i>` : ''}</span></label>`;
  }).join('');
  $('#clock').textContent = `Demo date: ${new Date(state.now).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}${state.skippedDays ? ` (${state.skippedDays} days ahead)` : ''}`;
  $('#failSwitch').checked = state.failEmail;
  $('#inboxCount').textContent = state.inbox.length;
  for (const a of document.querySelectorAll('.tabs a')) a.toggleAttribute('aria-current', a.dataset.tab === tab());
  $('#main').innerHTML = { claims: claimsView, inbox: inboxView, summary: summaryView, how: howView }[tab()]();
  for (const t of document.querySelectorAll('textarea[data-text]')) if (typed.has(t.dataset.text)) t.value = typed.get(t.dataset.text);
  if (key) $(key, $('#main'))?.focus({ preventScroll: true });

  const w = state.waitingEmails;
  const waitingText = `${w.length} email${w.length === 1 ? ' is' : 's are'} waiting to be sent.`;
  $('#alert').innerHTML = w.length ? `<span><b>${waitingText}</b> Your claims and decisions are saved.</span><button class="btn btn-small" type="button" data-retry>Retry</button>` : '';
  $('#outbox').innerHTML = w.length ? `<div class="outbox"><h3>Waiting to be sent</h3><ul>${w.map((m) => `<li><b>${esc(nameOf(m.to_id))}</b> ${esc(m.subject)}</li>`).join('')}</ul><button class="btn btn-solid" type="button" data-retry>Retry</button></div>` : '';
  $('#log').innerHTML = state.events.map((e) => `<li class="${e.level}"><time>${clockTime(e.at)}</time><span>${esc(e.msg)}</span></li>`).join('');
}

function openPanel(open) {
  $('#panel').hidden = !open;
  $('#panelBtn').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open', open);
  if (open) $('#panelClose').focus({ preventScroll: true });
}

function switchTo(id) {
  me = id;
  sessionStorage.setItem('as', id);
  nextStep = null;
  say('');
  if (location.hash !== '#claims') history.replaceState(null, '', '#claims');
  load();
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.open) { openNo = openNo === Number(d.open) ? null : Number(d.open); paint(); }
  else if (d.act) {
    const c = state.claims.find((x) => x.no === Number(d.no));
    const text = $(`textarea[data-text="${d.no}"]`)?.value || '';
    const res = await send(`/api/claims/${d.no}/${d.act}`, { version: c.version, text });
    if (!res?.ok && ['reject', 'ask'].includes(d.act) && !text) $(`textarea[data-text="${d.no}"]`)?.focus();
  } else if (d.race) race(Number(d.race));
  else if (d.retry !== undefined) send('/api/email/retry', {});
  else if (d.as) switchTo(d.as);
  else if (d.goto) { openNo = Number(d.goto); location.hash = 'claims'; }
  else if (b.id === 'csvBtn') {
    const res = await fetch('/api/export.csv', { headers: { 'X-Person': me } });
    if (!res.ok) return say('The download failed. Reload the page and try again.', true);
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: 'expense-claims.csv' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    say('Downloaded expense-claims.csv. It opens in Excel.');
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'as') switchTo(t.value);
  else if (t.id === 'failSwitch') send('/api/email/fail', { on: t.checked });
  else if (t.form?.id === 'newClaim' && t.name === 'receipt') {
    form = t.value ? freshForm(t.value) : { ...form, receipt: '' };
    paint();
    $(`#newClaim input[value="${t.value}"]`).focus({ preventScroll: true });
  }
});
document.addEventListener('input', (e) => { if (e.target.form?.id === 'newClaim' && e.target.name !== 'receipt') form[e.target.name] = e.target.value; });

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'newClaim') {
    const res = await send('/api/claims', Object.fromEntries(new FormData(f)));
    if (res?.ok) {
      form = null;
      paint();
      $(`[data-claim="${res.no}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  } else if (f.dataset.answer) {
    const c = state.claims.find((x) => x.no === Number(f.dataset.answer));
    await send(`/api/claims/${c.no}/answer`, { version: c.version, text: f.elements.text.value, receipt: f.elements.receipt.value });
  }
});

$('#skipBtn').onclick = () => send('/api/skip', {});
$('#resetBtn').onclick = async () => { if (await send('/api/reset', {})) { form = null; openNo = null; nextStep = null; paint(); window.scrollTo(0, 0); } };
$('#panelBtn').onclick = () => openPanel($('#panel').hidden);
$('#panelClose').onclick = () => { openPanel(false); $('#panelBtn').focus(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#panel').hidden) { openPanel(false); $('#panelBtn').focus(); } });
window.addEventListener('hashchange', () => { paint(); });
// Coming back to this tab: show what others have done meanwhile.
document.addEventListener('visibilitychange', () => { if (!document.hidden && !waiting.size && !expired) load(); });

load();
