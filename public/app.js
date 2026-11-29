// Halyard Freight quote desk: the page.
// Reads the pasted email with parser.js and keeps the queue with store.js.

import { FIELDS, parseQuoteEmail, pickupDatePassed } from './parser.js';
import { openQueueStore } from './store.js';
import { buildFollowUp } from './followup.js';
import { decidePhoneSubmit, TRAILERS } from './phone.js';

const $ = (id) => document.getElementById(id);
const els = {
  email: $('email'),
  fields: $('fields'),
  add: $('add'),
  clear: $('clear'),
  status: $('status'),
  banner: $('storage-banner'),
  list: $('queue-list'),
  empty: $('queue-empty'),
  count: $('queue-count'),
  note: $('queue-note'),
  undoBar: $('undo-bar'),
  undoText: $('undo-text'),
  undo: $('undo'),
};

const store = openQueueStore(() => window.localStorage);
let queue = store.load();
let parsed = null;
const edited = new Set(); // fields the broker typed over
let lastRemoved = null;

// ---------- storage messages ----------

const MESSAGES = {
  blocked: ['This browser is blocking storage for this page, so the queue can’t be saved.',
    'You can still read emails and build a queue, but it will be lost when you reload or close this tab. To keep it, allow site data (cookies and site storage) for localhost in your browser settings.'],
  unreadable: ['The queue saved in this browser couldn’t be read, so the desk started a fresh one.',
    'The unreadable copy was kept in browser storage, not deleted.'],
  full: ['The last change couldn’t be saved: browser storage is full.',
    'The queue on screen is still right, but it won’t survive a reload. Remove some old requests to free space.'],
};

function showStorageProblem(kind) {
  const msg = MESSAGES[kind];
  if (!msg) { els.banner.hidden = true; return; }
  els.banner.replaceChildren();
  const strong = document.createElement('strong');
  strong.textContent = msg[0];
  els.banner.append(strong, document.createTextNode(msg[1]));
  els.banner.hidden = false;
  els.note.textContent = kind === 'unreadable'
    ? 'Saved in this browser, oldest first.'
    : 'Not saved: this queue lasts only until you reload or close the tab.';
}

function persist() {
  const result = store.save(queue);
  if (!result.ok) showStorageProblem(result.reason === 'full' ? 'full' : 'blocked');
  else if (els.banner.dataset.kind === 'full') showStorageProblem(null);
  els.banner.dataset.kind = result.ok ? '' : result.reason;
  return result;
}

// ---------- the intake form ----------

function buildFieldRows() {
  for (const f of FIELDS) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.dataset.field = f.key;

    const head = document.createElement('div');
    head.className = 'field-head';
    const label = document.createElement('label');
    label.htmlFor = `f-${f.key}`;
    label.textContent = f.label;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.hidden = true;
    head.append(label, badge);

    const input = document.createElement('input');
    input.id = `f-${f.key}`;
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = '—';
    input.addEventListener('input', () => {
      edited.add(f.key);
      renderFieldStates();
    });

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.id = `h-${f.key}`;
    input.setAttribute('aria-describedby', hint.id);

    wrap.append(head, input, hint);
    els.fields.append(wrap);
  }
}

const inputFor = (key) => $(`f-${key}`);

function readEmail() {
  const text = els.email.value;
  parsed = text.trim() ? parseQuoteEmail(text) : null;
  for (const f of FIELDS) {
    if (edited.has(f.key)) continue;
    inputFor(f.key).value = parsed?.[f.key]?.value ?? '';
  }
  renderFieldStates();
}

function renderFieldStates() {
  const hasEmail = !!els.email.value.trim();
  for (const f of FIELDS) {
    const wrap = els.fields.querySelector(`[data-field="${f.key}"]`);
    const input = inputFor(f.key);
    const badge = wrap.querySelector('.badge');
    const hint = wrap.querySelector('.hint');
    const empty = !input.value.trim();
    const missing = hasEmail && empty;

    wrap.classList.toggle('is-missing', missing);
    input.placeholder = hasEmail ? 'Missing' : '—';
    input.setAttribute('aria-invalid', missing ? 'true' : 'false');

    if (missing) { badge.hidden = false; badge.className = 'badge missing'; badge.textContent = 'Missing'; }
    else if (edited.has(f.key) && hasEmail) { badge.hidden = false; badge.className = 'badge edited'; badge.textContent = 'Edited'; }
    else { badge.hidden = true; }

    hint.replaceChildren();
    if (!hasEmail) continue;
    const result = parsed?.[f.key];
    if (edited.has(f.key)) {
      hint.textContent = result?.value ? `You changed this. The email said: ${result.value}` : 'You typed this; it isn’t in the email.';
    } else if (result?.value) {
      hint.textContent = `From: “${result.source}”`;
      for (const n of result.notes) {
        const span = document.createElement('span');
        span.className = 'note';
        span.textContent = n;
        hint.append(span);
      }
    } else {
      hint.textContent = 'The email doesn’t say. Type it in if you know it.';
    }
  }
  els.add.disabled = !hasEmail;
}

function setStatus(text, tone = '') {
  els.status.textContent = text;
  els.status.className = `status ${tone}`.trim();
}

function clearIntake() {
  els.email.value = '';
  edited.clear();
  readEmail();
}

function addToQueue() {
  const email = els.email.value.trim();
  if (!email) { setStatus('Paste an email first.', 'warn'); return; }
  const dupe = queue.items.find((i) => i.email.trim() === email);
  if (dupe) { setStatus(`This email is already in the queue as #${dupe.no}.`, 'warn'); return; }

  const fields = {};
  for (const f of FIELDS) fields[f.key] = inputFor(f.key).value.trim() || null;
  const item = {
    id: (crypto.randomUUID && crypto.randomUUID()) || `q${Date.now()}`,
    no: queue.nextNo,
    addedAt: new Date().toISOString(),
    email,
    fields,
  };
  queue = { items: [...queue.items, item], nextNo: queue.nextNo + 1 };
  persist();
  renderQueue();
  clearIntake();
  const missing = FIELDS.filter((f) => !fields[f.key]).map((f) => f.label.toLowerCase());
  const problems = [];
  if (missing.length) problems.push(`Still missing: ${missing.join(', ')}.`);
  if (pickupDatePassed(fields.pickupDate)) problems.push('The pickup date has already passed.');
  setStatus(
    problems.length ? `Added #${item.no}. ${problems.join(' ')}` : `Added #${item.no} to the queue.`,
    problems.length ? 'warn' : 'ok',
  );
  els.email.focus();
}

// ---------- request by phone ----------

const phone = {
  form: $('phone-form'),
  status: $('phone-status'),
  trailer: $('p-trailer'),
  add: $('phone-add'),
  keys: ['pickupZip', 'deliveryZip', 'pickupDate'],
  confirmKey: null, // the request the broker was warned about; a second click adds exactly that
  addedAt: 0, // when the last request was added, to ignore a double tap
};
for (const t of TRAILERS) phone.trailer.append(new Option(t, t));

function showPhoneError(key, message) {
  const wrap = phone.form.querySelector(`[data-phone="${key}"]`);
  wrap.classList.toggle('is-invalid', !!message);
  $(`p-${key}`).setAttribute('aria-invalid', message ? 'true' : 'false');
  $(`e-${key}`).textContent = message || '';
}

function setPhoneStatus(lines, tone) {
  phone.status.replaceChildren(...lines.map((l) => el('span', 'status-line', l)));
  phone.status.className = `status ${tone || ''}`.trim();
}

// Any change after a warning means the broker is fixing it: ask again next time.
function clearPhoneConfirm() {
  if (!phone.confirmKey) return;
  phone.confirmKey = null;
  phone.add.textContent = 'Add to queue';
  setPhoneStatus([]);
}

function addPhoneRequest(e) {
  e.preventDefault(); // never sent anywhere: the request goes into this browser's queue
  if (Date.now() - phone.addedAt < 1000) return; // a double tap on "Add to queue"
  const dateInput = $('p-pickupDate');
  const input = {
    ...Object.fromEntries(new FormData(phone.form)),
    // A half-typed date reads as empty; the browser still knows it is unfinished.
    pickupDateIncomplete: !!(dateInput.validity && dateInput.validity.badInput),
  };
  const d = decidePhoneSubmit(input, { today: new Date(), items: queue.items, confirmedKey: phone.confirmKey });

  for (const key of phone.keys) showPhoneError(key, d.action === 'fix' ? d.errors[key] : '');
  if (d.action === 'fix') {
    clearPhoneConfirm();
    setPhoneStatus([]);
    $(`p-${phone.keys.find((k) => d.errors[k])}`).focus();
    return;
  }
  if (d.action === 'confirm') {
    phone.confirmKey = d.key;
    phone.add.textContent = 'Add anyway';
    setPhoneStatus([...d.warnings, 'Check with the shipper, then click Add anyway, or change the form.'], 'warn');
    return;
  }

  const item = {
    id: (crypto.randomUUID && crypto.randomUUID()) || `q${Date.now()}`,
    no: queue.nextNo,
    addedAt: new Date().toISOString(),
    email: '',
    source: 'phone',
    trailer: d.trailer,
    fields: d.fields,
  };
  queue = { items: [...queue.items, item], nextNo: queue.nextNo + 1 };
  const saved = persist();
  renderQueue();
  phone.form.reset();
  phone.addedAt = Date.now();
  clearPhoneConfirm();
  const missing = FIELDS.filter((f) => !d.fields[f.key]).map((f) => f.label.toLowerCase());
  const lines = [`Added #${item.no}. Still missing: ${missing.join(', ')}.`];
  if (!saved.ok) {
    lines.push(saved.reason === 'full'
      ? 'It is not saved: browser storage is full, so it will be lost on reload.'
      : 'It is not saved: this browser is blocking storage, so it will be lost on reload.');
  }
  setPhoneStatus(lines, 'warn');
  $('p-pickupZip').focus();
}

phone.form.addEventListener('submit', addPhoneRequest);
for (const key of phone.keys) $(`p-${key}`).addEventListener('input', () => { showPhoneError(key, ''); clearPhoneConfirm(); });
phone.trailer.addEventListener('change', clearPhoneConfirm);

// ---------- the queue ----------

const timeFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function valueNode(value) {
  return value ? el('dd', '', value) : el('dd', 'missing-text', 'Missing');
}

// What a broker still has to ask the customer about this request.
function openQuestions(item) {
  return {
    missing: FIELDS.filter((f) => !item.fields[f.key]),
    datePassed: pickupDatePassed(item.fields.pickupDate),
  };
}

function renderQueue() {
  const items = queue.items;
  els.list.replaceChildren();
  els.empty.hidden = items.length > 0;
  const needInfo = items.filter((i) => { const q = openQuestions(i); return q.missing.length || q.datePassed; }).length;
  els.count.textContent = `${items.length} waiting${needInfo ? ` · ${needInfo} need${needInfo === 1 ? 's' : ''} info` : ''}`;

  for (const item of items) {
    const { missing, datePassed } = openQuestions(item);
    const li = el('li', `ticket${missing.length || datePassed ? ' needs-info' : ''}`);

    const top = el('div', 'ticket-top');
    top.append(
      el('span', 'ticket-no', `#${item.no}`),
      el('span', 'ticket-lane', `${item.fields.pickup || 'Missing'} → ${item.fields.delivery || 'Missing'}`),
    );
    const added = new Date(item.addedAt);
    const time = el('time', 'ticket-time', Number.isNaN(added.getTime()) ? '' : `Added ${timeFmt.format(added)}`);
    time.dateTime = item.addedAt;
    top.append(time);

    const grid = el('dl', 'ticket-grid');
    for (const f of FIELDS) {
      const cell = el('div');
      const value = valueNode(item.fields[f.key]);
      if (f.key === 'pickupDate' && datePassed) {
        value.className = 'missing-text';
        value.append(el('span', 'passed-tag', 'Passed'));
      }
      cell.append(el('dt', '', f.label), value);
      grid.append(cell);
    }
    if (item.source === 'phone') {
      const cell = el('div');
      cell.append(el('dt', '', 'Trailer'), item.trailer ? el('dd', '', item.trailer) : el('dd', 'muted-text', 'Not given'));
      grid.append(cell);
    }

    li.append(top, grid);
    const asks = missing.map((f) => f.label.toLowerCase());
    if (datePassed) asks.push('a new pickup date (this one has passed)');
    if (asks.length) li.append(el('p', 'followup', `Ask the customer for: ${asks.join(', ')}`));

    const foot = el('div', 'ticket-foot');
    let details;
    if (item.source === 'phone') {
      details = el('p', 'taken-by', 'Taken by phone');
    } else {
      details = el('details');
      details.append(el('summary', '', 'Original email'), el('pre', '', item.email));
    }
    const remove = el('button', 'remove', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove request #${item.no}`);
    remove.addEventListener('click', () => removeItem(item.id));
    const actions = el('div', 'ticket-actions');
    const question = buildFollowUp(item.fields);
    if (question) actions.append(copyButton(item, question, li));
    actions.append(remove);
    foot.append(details, actions);
    li.append(foot);

    els.list.append(li);
  }
}

// Copies the question for the customer. Nothing is sent: the broker pastes it into their own reply.
function copyButton(item, question, card) {
  const btn = el('button', 'copy', 'Copy question');
  btn.type = 'button';
  btn.title = question;
  btn.setAttribute('aria-label', `Copy question for request #${item.no}`);
  let timer = null;
  btn.addEventListener('click', async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(question);
      copied = true;
    } catch { /* blocked or unavailable: show the text instead */ }
    if (copied) {
      btn.textContent = 'Copied ✓';
      clearTimeout(timer);
      timer = setTimeout(() => { btn.textContent = 'Copy question'; }, 2000);
      return;
    }
    let box = card.querySelector('.copy-fallback');
    if (!box) {
      box = el('label', 'copy-fallback', 'This browser blocked copying. Select this text and copy it:');
      const text = el('textarea');
      text.readOnly = true;
      text.rows = 2;
      text.value = question;
      box.append(text);
      card.querySelector('.ticket-foot').before(box);
    }
    const text = box.querySelector('textarea');
    text.focus();
    text.select();
  });
  return btn;
}

function removeItem(id) {
  const index = queue.items.findIndex((i) => i.id === id);
  if (index === -1) return;
  const [item] = queue.items.slice(index, index + 1);
  queue = { ...queue, items: queue.items.filter((i) => i.id !== id) };
  lastRemoved = { item, index };
  persist();
  renderQueue();
  els.undoText.textContent = `Removed #${item.no}.`;
  els.undoBar.hidden = false;
}

function undoRemove() {
  if (!lastRemoved) return;
  const items = [...queue.items];
  if (!items.some((i) => i.id === lastRemoved.item.id)) {
    items.splice(Math.min(lastRemoved.index, items.length), 0, lastRemoved.item);
  }
  queue = { ...queue, items };
  lastRemoved = null;
  persist();
  renderQueue();
  els.undoBar.hidden = true;
}

// ---------- wiring ----------

buildFieldRows();
showStorageProblem(store.problem);
readEmail();
renderQueue();

els.email.addEventListener('input', () => { setStatus(''); readEmail(); });
els.add.addEventListener('click', addToQueue);
els.clear.addEventListener('click', () => { clearIntake(); setStatus(''); els.email.focus(); });
els.undo.addEventListener('click', undoRemove);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && els.fields.closest('.intake').contains(document.activeElement)) {
    e.preventDefault();
    addToQueue();
  }
});

// Dates pass while the tab sits open: recheck them whenever the broker comes back to it.
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderQueue(); });

// Keep two open tabs in step.
window.addEventListener('storage', (e) => {
  if (e.key === store.key) { queue = store.load(); renderQueue(); }
});
