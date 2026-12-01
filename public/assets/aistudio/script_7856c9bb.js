/* ==========================================================
   DemoBank - script.js
   Client-side demo banking logic. All data is FAKE and is kept
   in this browser's localStorage. Not secure; never use real data.
   Demo customer : demo@example.com / Demo@1234 / PIN 1234
   Owner panel   : owner / Owner@123 / code 123456
   ========================================================== */
(() => {
'use strict';

const KEY = 'demobank_v1';
const OWNER = { user: 'owner', pass: 'Owner@123', code: '123456' };

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const money = n => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const now = () => new Date().toISOString();
const hash = s => { // simple demo hash (NOT secure)
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return 'h' + (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};
const rnd = n => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

function toast(msg, type = 'ok', ms = 4500) {
  let box = $('#toast');
  if (!box) { box = document.createElement('div'); box.id = 'toast'; box.setAttribute('role', 'status'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg; box.append(t);
  setTimeout(() => t.remove(), ms);
}

/* ---------- data store ---------- */
let db = null;
db = load();
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.users) return d; } catch (e) { /* ignore */ }
  return seed();
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* storage blocked */ } }
function seed() {
  db = { users: [], tx: [], reqs: [], audit: [], support: [], staff: [], n: 0, tn: 0,
    set: { bonus: 1000, max: 10000, daily: 25000, reg: true, maint: false, freeze: false } };
  mkUser({ first: 'Demo', last: 'User', email: 'demo@example.com', pass: 'Demo@1234', pin: '1234', no1: '1000000001', no2: '1000000002' });
  mkUser({ first: 'Demo', last: 'Friend', email: 'friend@example.com', pass: 'Friend@1234', pin: '4321', no1: '2000000001', no2: '2000000002' });
  db.users[0].bens.push({ name: 'Demo Friend', acct: '2000000001' });
  save();
  return db;
}
function newNo() { let n; do { n = '10' + rnd(8); } while (findAcct(n)); return n; }
function mkUser(f) {
  const u = {
    id: 'u' + (++db.n), first: f.first, last: f.last, email: f.email.toLowerCase(), phone: f.phone || '', dob: f.dob || '',
    pass: hash(f.pass), pin: hash(f.pin), status: 'active', created: now(),
    accounts: [
      { no: f.no1 || newNo(), name: 'Main Account', type: f.type || 'checking', bal: 0 },
      { no: f.no2 || newNo(), name: 'Savings Account', type: 'savings', bal: 0 }
    ],
    card: { last4: rnd(4), exp: '12/30', online: true, intl: false, limit: 2000, frozen: false },
    notify: { email: true, low: false }, bens: []
  };
  db.users.push(u);
  if (db.set.bonus > 0) move(null, u.accounts[0].no, db.set.bonus, 'Welcome bonus', 'Deposit');
  return u;
}
const findAcct = no => { for (const u of db.users) for (const a of u.accounts) if (a.no === no) return { a, u }; return null; };
const nameOf = no => { const x = findAcct(no); return x ? x.u.first + ' ' + x.u.last : 'DemoBank'; };
function move(from, to, amt, desc, type) {
  const F = from && findAcct(from), T = to && findAcct(to);
  if (F) F.a.bal = r2(F.a.bal - amt);
  if (T) T.a.bal = r2(T.a.bal + amt);
  const t = { id: 'TXN' + String(++db.tn).padStart(7, '0'), date: now(), from: from || 'SYSTEM', to: to || 'SYSTEM',
    amt, desc, type, status: 'Completed', fb: F ? F.a.bal : null, tb: T ? T.a.bal : null };
  db.tx.push(t); save();
  return t;
}
function audit(actor, action, details) {
  db.audit.push({ t: now(), actor, action, details }); db.audit = db.audit.slice(-200); save();
}

/* ---------- sessions ---------- */
const store = r => { try { return r ? localStorage : sessionStorage; } catch (e) { return sessionStorage; } };
const me = () => { const id = sessionStorage.getItem('dbs') || localStorage.getItem('dbs'); return db.users.find(u => u.id === id); };
function setSession(id, remember) { sessionStorage.removeItem('dbs'); localStorage.removeItem('dbs'); store(remember).setItem('dbs', id); }
function endSession() { sessionStorage.removeItem('dbs'); localStorage.removeItem('dbs'); }
let ownerOn = sessionStorage.getItem('dbo') === '1';

/* ---------- routing & navigation ---------- */
const PROTECTED = ['dashboard', 'send-money', 'transfer-own', 'receive-money', 'transactions', 'cards', 'profile'];
function route() {
  const h = location.hash.slice(1);
  if (PROTECTED.includes(h) && !me()) { toast('Please login to continue.', 'err'); location.hash = '#login'; return; }
  if ((h === 'owner-panel' || (h.startsWith('owner-') && h !== 'owner-login')) && !ownerOn) { toast('Owner login required.', 'err'); location.hash = '#owner-login'; return; }
  render();
}
function nav() {
  const u = me(), inn = ['dashboard', 'send-money', 'receive-money', 'transactions', 'cards', 'profile'];
  $$('header nav a').forEach(a => {
    const k = a.getAttribute('href').slice(1), li = a.parentElement;
    if (k === 'register') li.hidden = !!u;
    if (inn.includes(k)) li.hidden = !u;
    if (k === 'login') { a.textContent = u ? 'Logout' : 'Login'; if (u) a.dataset.logout = '1'; else delete a.dataset.logout; }
  });
  const dl = $('#dashboard > p:last-child a'); if (dl) dl.dataset.logout = '1';
  const ol = $('#owner-panel > p:last-child a'); if (ol) ol.dataset.ownerLogout = '1';
}
function render() {
  nav();
  const u = me(); if (u) userViews(u);
  if (ownerOn) ownerViews();
}

/* ---------- customer views ---------- */
function userTx(u, filtered) {
  const mine = new Set(u.accounts.map(a => a.no));
  let list = db.tx.filter(t => mine.has(t.from) || mine.has(t.to)).reverse().map(t => {
    const f = mine.has(t.from), o = mine.has(t.to);
    let type, sign, bal;
    if (f && o) { type = 'Transfer'; sign = 0; bal = null; }
    else if (f) { type = 'Sent'; sign = -1; bal = t.fb; }
    else { type = t.from === 'SYSTEM' ? 'Deposit' : 'Received'; sign = 1; bal = t.tb; }
    const who = type === 'Sent' ? ' to ' + nameOf(t.to) : type === 'Received' ? ' from ' + nameOf(t.from) : '';
    return { t, type, sign, bal, desc: t.desc + (t.to === 'SYSTEM' ? '' : who) };
  });
  if (filtered) {
    const f = Object.fromEntries(new FormData($('#filter-form'))), q = (f.q || '').toLowerCase();
    list = list.filter(v => (!f.type || f.type === 'all' || v.type.toLowerCase() === f.type) &&
      (!f.from_date || v.t.date.slice(0, 10) >= f.from_date) && (!f.to_date || v.t.date.slice(0, 10) <= f.to_date) &&
      (!q || (v.desc + v.t.id).toLowerCase().includes(q)));
  }
  return list;
}
function fillSelect(sel, u) {
  if (!sel) return;
  const v = sel.value;
  sel.innerHTML = u.accounts.map(a => `<option value="${a.no}">${esc(a.name)} - ${a.no} (${money(a.bal)})</option>`).join('');
  if (v && u.accounts.some(a => a.no === v)) sel.value = v;
}
function userViews(u) {
  const total = r2(u.accounts.reduce((s, a) => s + a.bal, 0));
  $('#dash-name').textContent = u.first + ' ' + u.last;
  $('#dashboard tbody').innerHTML = u.accounts.map(a => `<tr><td>${esc(a.name)}</td><td>${a.no}</td><td>${cap(a.type)}</td><td>${u.status === 'frozen' ? 'Frozen' : 'Active'}</td><td>${money(a.bal)}</td></tr>`).join('');
  $('#dashboard tfoot td').textContent = money(total);
  const rec = userTx(u).slice(0, 5);
  $$('#dashboard ul')[1].innerHTML = rec.length ? rec.map(v => `<li>${esc(v.desc)}: ${v.sign < 0 ? '-' : v.sign > 0 ? '+' : ''}${money(v.t.amt)}</li>`).join('') : '<li>No activity yet.</li>';

  ['send-from', 'own-from', 'own-to', 'dep-account'].forEach(id => fillSelect($('#' + id), u));
  if ($('#own-to').value === $('#own-from').value) $('#own-to').selectedIndex = 1;

  const dd = $$('#receive-money dd');
  dd[0].textContent = u.first + ' ' + u.last; dd[1].textContent = u.accounts[0].no; dd[2].textContent = 'DemoBank';
  $('#send-money table tbody').innerHTML = u.bens.length
    ? u.bens.map(b => `<tr><td>${esc(b.name)}</td><td>${b.acct}</td><td><a href="#send-money" data-fill="${b.acct}" data-name="${esc(b.name)}">Send</a></td></tr>`).join('')
    : '<tr><td colspan="3">No saved beneficiaries.</td></tr>';
  const inc = db.reqs.filter(r => r.from === u.id && r.status === 'pending');
  $('#receive-money table tbody').innerHTML = inc.length ? inc.map(r => {
    const rq = db.users.find(x => x.id === r.to);
    return `<tr><td>${esc(rq ? rq.first + ' ' + rq.last : 'Unknown')}</td><td>${money(r.amt)}</td><td>${esc(r.note || '-')}</td>
      <td><button type="button" data-req="${r.id}" data-do="pay">Pay</button><button type="button" value="delete" data-req="${r.id}" data-do="no">Decline</button></td></tr>`;
  }).join('') : '<tr><td colspan="4">No pending requests.</td></tr>';

  const list = userTx(u, true);
  $('#transactions tbody').innerHTML = list.length ? list.map(v => `<tr><td>${v.t.date.slice(0, 10)}</td><td>${v.t.id}</td><td>${esc(v.desc)}</td><td>${v.type}</td>
    <td>${v.sign < 0 ? '-' : v.sign > 0 ? '+' : ''}${money(v.t.amt)}</td><td>${v.bal == null ? '-' : money(v.bal)}</td><td>${v.t.status}</td></tr>`).join('')
    : '<tr><td colspan="7">No transactions found.</td></tr>';

  const c = u.card, cells = $$('#cards tbody td');
  cells[0].textContent = (u.first + ' ' + u.last).toUpperCase(); cells[1].textContent = '**** **** **** ' + c.last4;
  cells[2].textContent = c.exp; cells[3].textContent = c.frozen ? 'Frozen' : 'Active'; cells[4].textContent = money(c.limit);
  $('#card-online').checked = c.online; $('#card-intl').checked = c.intl; $('#card-limit').value = c.limit;
  $('#card-form button[value="freeze"]').textContent = c.frozen ? 'Unfreeze card' : 'Freeze card';

  if (document.activeElement.closest('#profile') === null) {
    $('#prof-name').value = u.first + ' ' + u.last; $('#prof-email').value = u.email; $('#prof-phone').value = u.phone;
    $('#n-email').checked = u.notify.email; $('#n-low').checked = u.notify.low;
  }
}

/* ---------- owner views ---------- */
function ownerViews() {
  const today = now().slice(0, 10), accts = db.users.flatMap(u => u.accounts.map(a => ({ a, u })));
  const v = [db.users.length, accts.filter(x => x.u.status === 'active').length, accts.filter(x => x.u.status === 'frozen').length,
    money(r2(accts.reduce((s, x) => s + x.a.bal, 0))), db.tx.filter(t => t.date.startsWith(today)).length, db.tx.filter(t => t.status === 'Flagged').length];
  $$('#owner-overview td').forEach((td, i) => td.textContent = v[i]);

  const q = ($('#user-search').value || '').toLowerCase();
  $('#owner-users tbody').innerHTML = db.users.filter(u => !q || (u.first + ' ' + u.last + u.email + u.accounts.map(a => a.no).join()).toLowerCase().includes(q)).map(u => `
    <tr><td>${esc(u.first + ' ' + u.last)}</td><td>${esc(u.email)}</td><td>${u.accounts[0].no}</td><td>${money(r2(u.accounts.reduce((s, a) => s + a.bal, 0)))}</td><td>${cap(u.status)}</td>
    <td><form data-uid="${u.id}"><button type="submit" value="view">View</button>
    <button type="submit" value="${u.status === 'frozen' ? 'unfreeze' : 'freeze'}">${u.status === 'frozen' ? 'Unfreeze' : 'Freeze'}</button>
    <button type="submit" value="reset_password">Reset password</button><button type="submit" value="delete">Delete</button></form></td></tr>`).join('')
    || '<tr><td colspan="6">No users found.</td></tr>';

  $('#owner-transactions tbody').innerHTML = db.tx.slice(-200).reverse().map(t => `
    <tr><td>${t.date.slice(0, 10)}</td><td>${t.id}</td><td>${t.from}</td><td>${t.to}</td><td>${money(t.amt)}</td><td>${t.status}</td>
    <td><form data-ref="${t.id}"><button type="submit" value="flag">${t.status === 'Flagged' ? 'Unflag' : 'Flag'}</button>${t.status === 'Reversed' || t.type === 'Reversal' ? '' : '<button type="submit" value="reverse">Reverse</button>'}</form></td></tr>`).join('');

  const s = db.set;
  if (document.activeElement.closest('#owner-settings') === null) {
    $('#set-bonus').value = s.bonus; $('#set-max').value = s.max; $('#set-daily').value = s.daily;
    $('#set-reg').checked = s.reg; $('#set-maint').checked = s.maint; $('#set-freeze').checked = s.freeze;
  }
  let sl = $('#staff-list');
  if (!sl) { sl = document.createElement('ul'); sl.id = 'staff-list'; $('#owner-staff-form').after(sl); }
  sl.innerHTML = db.staff.map(m => `<li>${esc(m.email)} - ${cap(m.role)} (${esc(m.perms.join(', ') || 'no permissions')})</li>`).join('');
  $('#owner-audit tbody').innerHTML = db.audit.slice().reverse().map(a => `<tr><td>${a.t.slice(0, 16).replace('T', ' ')}</td><td>${esc(a.actor)}</td><td>${esc(a.action)}</td><td>${esc(a.details)}</td></tr>`).join('')
    || '<tr><td colspan="4">No activity yet.</td></tr>';
}

/* ---------- form helper ---------- */
function form(id, fn) {
  const f = document.getElementById(id); if (!f) return;
  f.addEventListener('submit', e => { e.preventDefault(); fn(Object.fromEntries(new FormData(f)), f, e.submitter, new FormData(f)); });
}
function sendCheck(u, A, amt, pin) {
  if (db.set.freeze) return 'All transfers are temporarily frozen by the bank.';
  if (u.status === 'frozen') return 'Your account is frozen. Please contact support.';
  if (!A) return 'Select a valid source account.';
  if (!(amt > 0)) return 'Enter a valid amount.';
  if (pin !== undefined && u.pin !== hash(pin)) return 'Incorrect transaction PIN.';
  if (amt > A.bal) return 'Insufficient funds.';
  if (amt > db.set.max) return `Maximum single transfer is ${money(db.set.max)}.`;
  const today = now().slice(0, 10), mine = new Set(u.accounts.map(a => a.no));
  const spent = db.tx.filter(t => t.date.startsWith(today) && mine.has(t.from) && !mine.has(t.to) && t.status !== 'Reversed').reduce((s, t) => s + t.amt, 0);
  if (spent + amt > db.set.daily) return `Daily transfer limit of ${money(db.set.daily)} exceeded.`;
  return '';
}
const lowBal = (u, A) => { if (u.notify.low && A.bal < 100) toast(`Low balance warning: ${A.name} is at ${money(A.bal)}.`, 'warn'); };

/* ---------- customer actions ---------- */
form('register-form', (d, f) => {
  if (!db.set.reg) return toast('New registrations are currently closed.', 'err');
  if (d.password !== d.password_confirm) return toast('Passwords do not match.', 'err');
  if (db.users.some(u => u.email === d.email.trim().toLowerCase())) return toast('An account with this email already exists.', 'err');
  if ((Date.now() - new Date(d.dob)) / 31557600000 < 18) return toast('You must be 18 or older to open an account.', 'err');
  const u = mkUser({ first: d.first_name.trim(), last: d.last_name.trim(), email: d.email.trim(), phone: d.phone, dob: d.dob, pass: d.password, pin: d.pin, type: d.account_type });
  audit('System', 'Account created', `${u.first} ${u.last} (${u.accounts[0].no})`);
  setSession(u.id); f.reset();
  toast(`Welcome, ${u.first}! Your account number is ${u.accounts[0].no}.`);
  location.hash = '#dashboard'; render();
});

form('login-form', (d, f) => {
  const id = d.login_id.trim().toLowerCase();
  const u = db.users.find(x => x.email === id || x.accounts.some(a => a.no === id));
  if (!u || u.pass !== hash(d.password)) return toast('Invalid login details.', 'err');
  if (db.set.maint) return toast('Online banking is under maintenance. Please try again later.', 'err');
  setSession(u.id, !!d.remember); f.reset();
  toast(`Welcome back, ${u.first}!`);
  if (u.status === 'frozen') toast('Your account is frozen. You can view it but cannot send money.', 'warn');
  location.hash = '#dashboard'; render();
});

form('forgot-form', (d, f) => {
  const u = db.users.find(x => x.email === d.email.trim().toLowerCase());
  if (u) { const tmp = 'Tmp' + rnd(5) + '!'; u.pass = hash(tmp); save(); toast(`Demo mode: your temporary password is ${tmp}`, 'ok', 15000); }
  else toast('If that email exists, a reset link has been sent.');
  f.reset();
});

form('send-form', (d, f) => {
  const u = me(), A = u.accounts.find(a => a.no === d.from_account), amt = r2(parseFloat(d.amount)), R = findAcct(d.to_account);
  const bad = sendCheck(u, A, amt, d.pin); if (bad) return toast(bad, 'err');
  if (!R) return toast('Recipient account not found.', 'err');
  if (R.a.no === A.no) return toast('You cannot send money to the same account.', 'err');
  if (R.u.status === 'frozen') return toast('The recipient account cannot receive money right now.', 'err');
  if (!confirm(`Send ${money(amt)} to ${R.u.first} ${R.u.last} (${R.a.no})?`)) return;
  const t = move(A.no, R.a.no, amt, d.note || 'Transfer', 'Transfer');
  if (d.save_beneficiary && !u.bens.some(b => b.acct === R.a.no)) u.bens.push({ name: d.recipient_name || `${R.u.first} ${R.u.last}`, acct: R.a.no });
  save(); f.reset();
  toast(`${money(amt)} sent to ${R.u.first} ${R.u.last}. Reference ${t.id}`);
  lowBal(u, A); render();
});

form('own-transfer-form', (d, f) => {
  const u = me(), A = u.accounts.find(a => a.no === d.from_account), B = u.accounts.find(a => a.no === d.to_account), amt = r2(parseFloat(d.amount));
  if (!A || !B || A === B) return toast('Choose two different accounts.', 'err');
  const bad = sendCheck(u, A, amt); if (bad) return toast(bad, 'err');
  move(A.no, B.no, amt, 'Own account transfer', 'Transfer');
  f.reset(); toast(`${money(amt)} moved to ${B.name}.`); lowBal(u, A); render();
});

form('deposit-form', d => {
  const u = me(), A = u.accounts.find(a => a.no === d.account), amt = parseFloat(d.amount);
  if (u.status === 'frozen') return toast('Your account is frozen.', 'err');
  move(null, A.no, amt, 'Demo deposit', 'Deposit');
  toast(`${money(amt)} of demo money added to ${A.name}.`); render();
});

form('request-form', (d, f) => {
  const u = me(), key = d.from_user.trim().toLowerCase(), amt = r2(parseFloat(d.amount));
  const T = db.users.find(x => x.email === key || x.accounts.some(a => a.no === key));
  if (!T) return toast('No demo user found with those details.', 'err');
  if (T.id === u.id) return toast('You cannot request money from yourself.', 'err');
  if (!(amt > 0)) return toast('Enter a valid amount.', 'err');
  db.reqs.push({ id: 'r' + (++db.n), from: T.id, to: u.id, amt, note: d.note, status: 'pending', date: now() });
  save(); f.reset(); toast(`Request for ${money(amt)} sent to ${T.first} ${T.last}.`);
});

$('#receive-money').addEventListener('click', e => {
  const b = e.target.closest('[data-req]'); if (!b) return;
  const u = me(), r = db.reqs.find(x => x.id === b.dataset.req); if (!r || r.status !== 'pending') return;
  if (b.dataset.do === 'no') { r.status = 'declined'; save(); toast('Request declined.'); return render(); }
  const A = u.accounts[0], T = db.users.find(x => x.id === r.to);
  const bad = sendCheck(u, A, r.amt, prompt(`Pay ${money(r.amt)} to ${T.first} ${T.last}? Enter your 4-digit PIN:`) || ''); if (bad) return toast(bad, 'err');
  move(A.no, T.accounts[0].no, r.amt, r.note || 'Money request', 'Transfer'); r.status = 'paid'; save();
  toast(`Paid ${money(r.amt)} to ${T.first} ${T.last}.`); render();
});

$('#send-money').addEventListener('click', e => {
  const a = e.target.closest('[data-fill]'); if (!a) return;
  $('#send-to').value = a.dataset.fill; $('#send-name').value = a.dataset.name; setTimeout(() => $('#send-amount').focus(), 50);
});

$('#filter-form').addEventListener('submit', e => { e.preventDefault(); render(); });
$('#filter-form').addEventListener('reset', () => setTimeout(render));
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
$$('#transactions a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  if (a.textContent.includes('CSV')) {
    const rows = [['Date', 'Reference', 'Description', 'Type', 'Amount', 'Balance', 'Status']].concat(userTx(me(), true).map(v =>
      [v.t.date.slice(0, 10), v.t.id, v.desc, v.type, (v.sign < 0 ? -v.t.amt : v.t.amt).toFixed(2), v.bal == null ? '' : v.bal.toFixed(2), v.t.status]));
    download('statement.csv', rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n'));
  } else {
    document.body.classList.add('print-tx'); window.print(); setTimeout(() => document.body.classList.remove('print-tx'), 500);
  }
}));

form('card-form', (d, f, sub) => {
  const u = me(), c = u.card;
  if (sub && sub.value === 'freeze') { c.frozen = !c.frozen; toast(c.frozen ? 'Card frozen.' : 'Card unfrozen.', c.frozen ? 'warn' : 'ok'); }
  else { c.online = !!d.online_payments; c.intl = !!d.international; c.limit = Math.max(0, parseFloat(d.daily_limit) || 0); toast('Card settings saved.'); }
  save(); render();
});

form('profile-form', d => {
  const u = me(), parts = d.full_name.trim().split(/\s+/), email = d.email.trim().toLowerCase();
  if (parts.length < 2) return toast('Enter your first and last name.', 'err');
  if (db.users.some(x => x.id !== u.id && x.email === email)) return toast('That email is already in use.', 'err');
  u.first = parts[0]; u.last = parts.slice(1).join(' '); u.email = email; u.phone = d.phone; save();
  toast('Profile updated.'); render();
});
form('password-form', (d, f) => {
  const u = me();
  if (u.pass !== hash(d.current_password)) return toast('Current password is incorrect.', 'err');
  if (d.new_password !== d.confirm_password) return toast('New passwords do not match.', 'err');
  u.pass = hash(d.new_password); save(); f.reset(); toast('Password changed successfully.');
});
form('notify-form', d => { const u = me(); u.notify = { email: !!d.notify_email, low: !!d.notify_low_balance }; save(); toast('Preferences saved.'); });
form('delete-form', () => {
  const u = me();
  if (!confirm('Close your demo account? This permanently removes it and its balance.')) return;
  audit('System', 'Account closed', `${u.first} ${u.last}`);
  db.users = db.users.filter(x => x.id !== u.id); save(); endSession();
  toast('Your account has been closed.'); location.hash = '#home'; render();
});
form('support-form', (d, f) => {
  db.support.push({ ...d, date: now() }); audit('System', 'Support message', `${d.topic} from ${d.email}`);
  f.reset(); toast('Message sent. Our team will reply shortly.');
});

/* ---------- owner actions ---------- */
form('owner-login-form', (d, f) => {
  if (d.owner_username === OWNER.user && d.owner_password === OWNER.pass && d.owner_code === OWNER.code) {
    ownerOn = true; sessionStorage.setItem('dbo', '1'); audit('Owner', 'Owner login', ''); f.reset();
    toast('Owner access granted.'); location.hash = '#owner-overview'; render();
  } else toast('Invalid owner credentials.', 'err');
});

$('#owner-users').addEventListener('submit', e => {
  const f = e.target.closest('form[data-uid]'); if (!f) return;
  e.preventDefault();
  const u = db.users.find(x => x.id === f.dataset.uid), act = e.submitter.value; if (!u || !ownerOn) return;
  const nm = u.first + ' ' + u.last;
  if (act === 'view') alert(`${nm}\n${u.email}\nPhone: ${u.phone || '-'}\nStatus: ${u.status}\nJoined: ${u.created.slice(0, 10)}\n\n` + u.accounts.map(a => `${a.name} ${a.no}: ${money(a.bal)}`).join('\n'));
  else if (act === 'freeze' || act === 'unfreeze') { u.status = act === 'freeze' ? 'frozen' : 'active'; audit('Owner', cap(act) + ' user', nm); toast(`${nm} ${u.status === 'frozen' ? 'frozen' : 'unfrozen'}.`); }
  else if (act === 'reset_password') { const tmp = 'Tmp' + rnd(5) + '!'; u.pass = hash(tmp); audit('Owner', 'Reset password', nm); alert(`Temporary password for ${nm}:\n${tmp}`); }
  else if (act === 'delete' && confirm(`Delete ${nm} permanently?`)) { db.users = db.users.filter(x => x !== u); audit('Owner', 'Deleted user', nm); toast('User deleted.'); }
  save(); render();
});
$('#user-search-form').addEventListener('submit', e => { e.preventDefault(); render(); });
$('#user-search').addEventListener('input', render);

form('owner-funds-form', (d, f) => {
  if (!ownerOn) return;
  if (d.owner_password !== OWNER.pass) return toast('Owner password is incorrect.', 'err');
  const R = findAcct(d.account.trim()); if (!R) return toast('Account not found.', 'err');
  const amt = r2(parseFloat(d.amount)); if (isNaN(amt)) return toast('Enter a valid amount.', 'err');
  const delta = d.action === 'credit' ? amt : d.action === 'debit' ? -amt : r2(amt - R.a.bal);
  if (!delta) return toast('No change to apply.', 'err');
  if (R.a.bal + delta < 0) return toast('Debit exceeds the account balance.', 'err');
  const desc = 'Owner adjustment: ' + d.reason;
  if (delta > 0) move(null, R.a.no, delta, desc, 'Adjustment'); else move(R.a.no, null, -delta, desc, 'Adjustment');
  audit('Owner', 'Funds ' + d.action, `${R.a.no} ${money(delta)} - ${d.reason}`);
  f.reset(); toast('Adjustment applied.'); render();
});

$('#owner-transactions').addEventListener('submit', e => {
  const f = e.target.closest('form[data-ref]'); if (!f) return;
  e.preventDefault();
  const t = db.tx.find(x => x.id === f.dataset.ref), act = e.submitter.value; if (!t || !ownerOn) return;
  if (act === 'flag') { t.status = t.status === 'Flagged' ? 'Completed' : 'Flagged'; audit('Owner', 'Flag toggled', t.id); toast(`${t.id} marked ${t.status}.`); }
  else {
    const R = t.to === 'SYSTEM' ? null : findAcct(t.to);
    if (R && R.a.bal < t.amt) return toast('Recipient no longer has enough funds to reverse this.', 'err');
    move(t.to === 'SYSTEM' ? null : t.to, t.from === 'SYSTEM' ? null : t.from, t.amt, 'Reversal of ' + t.id, 'Reversal');
    t.status = 'Reversed'; audit('Owner', 'Reversed transaction', t.id); toast(`${t.id} reversed.`);
  }
  save(); render();
});

form('owner-settings-form', d => {
  db.set = { bonus: Math.max(0, +d.welcome_bonus || 0), max: Math.max(0, +d.max_transfer || 0), daily: Math.max(0, +d.daily_limit || 0),
    reg: !!d.allow_registration, maint: !!d.maintenance_mode, freeze: !!d.freeze_all_transfers };
  audit('Owner', 'Settings updated', JSON.stringify(db.set)); toast('Bank settings saved.'); render();
});
form('owner-staff-form', (d, f, s, fd) => {
  db.staff.push({ email: d.email.trim(), role: d.role, perms: fd.getAll('permissions') });
  audit('Owner', 'Staff added', `${d.email} (${d.role})`); f.reset(); toast('Staff member added.'); render();
});

/* ---------- global clicks, boot ---------- */
document.addEventListener('click', e => {
  const a = e.target.closest('a'); if (!a) return;
  if (a.dataset.logout) { endSession(); toast('You have been logged out safely.'); setTimeout(render); }
  if (a.dataset.ownerLogout) { ownerOn = false; sessionStorage.removeItem('dbo'); toast('Owner logged out.'); setTimeout(render); }
});
window.addEventListener('hashchange', route);
window.addEventListener('storage', () => { db = load(); render(); });
route();
})();