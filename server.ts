import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  AuditEntry,
  BankSettings,
  BankTransaction,
  CustomerSessionPayload,
  DirectoryEntry,
  KycAiReport,
  MoneyRequest,
  OwnerStatePayload,
  PublicBankUser,
  StaffMember,
  SupportMessage,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.resolve(DATA_DIR, 'bank-db.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredUser extends PublicBankUser {
  salt: string;
  passHash: string;
  pinHash: string;
}

interface OwnerClaim {
  username: string;
  salt: string;
  passHash: string;
  codeHash: string;
  claimedAt: string;
}

interface ServerBankDB {
  users: StoredUser[];
  tx: BankTransaction[];
  reqs: MoneyRequest[];
  audit: AuditEntry[];
  support: SupportMessage[];
  staff: StaffMember[];
  n: number;
  tn: number;
  set: BankSettings;
  ownerClaim?: OwnerClaim;
}

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const now = (): string => new Date().toISOString();
const rnd = (n: number): string =>
  Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

function hashSecret(secret: string, salt: string): string {
  return crypto.scryptSync(secret, salt, 64).toString('hex');
}

function verifySecret(secret: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(secret, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function safeStrEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

interface TokenClaims {
  role: 'user' | 'owner';
  uid?: string;
  exp: number;
}

function signToken(claims: Omit<TokenClaims, 'exp'>, ttlMs = 1000 * 60 * 60 * 24): string {
  const payload: TokenClaims = { ...claims, exp: Date.now() + ttlMs };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string | undefined): TokenClaims | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.', 2);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!safeStrEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenClaims;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function findAcct(db: ServerBankDB, no: string) {
  for (const u of db.users) {
    for (const a of u.accounts) {
      if (a.no === no) return { a, u };
    }
  }
  return null;
}

function newAcctNo(db: ServerBankDB): string {
  let n = '';
  do {
    n = '10' + rnd(8);
  } while (findAcct(db, n));
  return n;
}

function moveTx(
  db: ServerBankDB,
  from: string | null,
  to: string | null,
  amt: number,
  desc: string,
  type: string
): BankTransaction {
  const F = from ? findAcct(db, from) : null;
  const T = to ? findAcct(db, to) : null;
  if (F) F.a.bal = r2(F.a.bal - amt);
  if (T) T.a.bal = r2(T.a.bal + amt);
  const t: BankTransaction = {
    id: 'TXN' + String(++db.tn).padStart(7, '0'),
    date: now(),
    from: from || 'SYSTEM',
    to: to || 'SYSTEM',
    amt,
    desc,
    type,
    status: 'Completed',
    fb: F ? F.a.bal : null,
    tb: T ? T.a.bal : null,
  };
  db.tx.push(t);
  return t;
}

function pushAudit(db: ServerBankDB, actor: string, action: string, details: string): void {
  db.audit.push({ t: now(), actor, action, details });
  db.audit = db.audit.slice(-300);
}

function createStoredUser(
  db: ServerBankDB,
  f: {
    first: string;
    last: string;
    email: string;
    pass: string;
    pin: string;
    phone?: string;
    dob?: string;
    type?: string;
  }
): StoredUser {
  const salt = crypto.randomBytes(16).toString('hex');
  const fullName = `${f.first} ${f.last}`.trim();
  const u: StoredUser = {
    id: 'u' + (++db.n),
    first: f.first,
    last: f.last,
    email: f.email.toLowerCase(),
    phone: f.phone || '',
    dob: f.dob || '',
    salt,
    passHash: hashSecret(f.pass, salt),
    pinHash: hashSecret(f.pin, salt),
    status: 'active',
    created: now(),
    accounts: [
      { no: newAcctNo(db), name: 'Main Checking', type: f.type || 'checking', bal: 0 },
      { no: newAcctNo(db), name: 'Savings Account', type: 'savings', bal: 0 },
    ],
    card: { last4: rnd(4), exp: '12/30', online: true, intl: false, limit: 2000, frozen: false },
    creditCard: {
      last4: rnd(4),
      exp: '12/30',
      limit: 2500,
      balance: 0,
      online: true,
      intl: false,
      frozen: false,
    },
    notify: { email: true, low: false },
    bens: [],
    kyc: {
      status: 'unverified',
      docType: 'National ID',
      docNumber: '',
      country: 'United States',
      fullName,
      dob: f.dob || '',
      submittedAt: '',
    },
  };
  db.users.push(u);
  if (db.set.bonus > 0) {
    moveTx(db, null, u.accounts[0].no, db.set.bonus, 'Opening account credit', 'Deposit');
  }
  return u;
}

function createFreshDb(existingClaim?: OwnerClaim): ServerBankDB {
  const db: ServerBankDB = {
    users: [],
    tx: [],
    reqs: [],
    audit: [],
    support: [],
    staff: [],
    n: 0,
    tn: 0,
    set: {
      bonus: 0,
      max: 10000,
      daily: 25000,
      reg: true,
      maint: false,
      freeze: false,
      autoApproveKyc: true,
    },
    ownerClaim: existingClaim,
  };
  pushAudit(db, 'System', 'Ledger initialized', 'YourNextDoor Online Bank server database ready');
  return db;
}

function loadServerDb(): ServerBankDB {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as ServerBankDB;
      if (parsed && Array.isArray(parsed.users)) {
        return parsed;
      }
    }
  } catch {
    /* ignore and recreate */
  }
  const fresh = createFreshDb();
  saveServerDb(fresh);
  return fresh;
}

function saveServerDb(db: ServerBankDB): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

function sanitizeUser(u: StoredUser): PublicBankUser {
  const { salt: _s, passHash: _p, pinHash: _pin, ...pub } = u;
  return pub;
}

function buildDirectory(db: ServerBankDB): DirectoryEntry[] {
  return db.users.map(u => ({
    id: u.id,
    name: `${u.first} ${u.last}`,
    accounts: u.accounts.map(a => a.no),
  }));
}

function buildCustomerPayload(db: ServerBankDB, user: StoredUser): CustomerSessionPayload {
  const mine = new Set(user.accounts.map(a => a.no));
  const userTx = db.tx.filter(t => mine.has(t.from) || mine.has(t.to));
  const userReqs = db.reqs.filter(r => r.from === user.id || r.to === user.id);
  return {
    user: sanitizeUser(user),
    tx: userTx,
    reqs: userReqs,
    directory: buildDirectory(db),
    settings: db.set,
  };
}

function buildOwnerPayload(db: ServerBankDB): OwnerStatePayload {
  return {
    users: db.users.map(sanitizeUser),
    tx: db.tx,
    reqs: db.reqs,
    audit: db.audit,
    support: db.support,
    staff: db.staff,
    set: db.set,
  };
}

function verifyOwnerCredentials(
  db: ServerBankDB,
  username: string,
  password: string,
  code: string
): boolean {
  const envPass = process.env.OWNER_PASSWORD;
  if (envPass) {
    const envUser = process.env.OWNER_USERNAME || 'owner';
    const envCode = process.env.OWNER_SECURITY_CODE || '123456';
    return (
      safeStrEqual(username.trim(), envUser) &&
      safeStrEqual(password, envPass) &&
      safeStrEqual(code.trim(), envCode)
    );
  }
  if (!db.ownerClaim) return false;
  return (
    safeStrEqual(username.trim().toLowerCase(), db.ownerClaim.username.toLowerCase()) &&
    verifySecret(password, db.ownerClaim.salt, db.ownerClaim.passHash) &&
    verifySecret(code.trim(), db.ownerClaim.salt, db.ownerClaim.codeHash)
  );
}

function verifyOwnerPasswordOnly(db: ServerBankDB, password: string): boolean {
  const envPass = process.env.OWNER_PASSWORD;
  if (envPass) {
    return safeStrEqual(password, envPass);
  }
  if (!db.ownerClaim) return false;
  return verifySecret(password, db.ownerClaim.salt, db.ownerClaim.passHash);
}

function sendCheckServer(
  db: ServerBankDB,
  u: StoredUser,
  acct: { bal: number } | undefined,
  amt: number,
  pin?: string
): string {
  if (db.set.freeze) return 'All transfers are temporarily frozen by the bank.';
  if (u.status === 'frozen') return 'Your account is frozen. Please contact support.';
  if (!acct) return 'Select a valid source account.';
  if (!(amt > 0)) return 'Enter a valid amount.';
  if (pin !== undefined && !verifySecret(pin, u.salt, u.pinHash)) {
    return 'Incorrect transaction PIN.';
  }
  if (amt > acct.bal) return 'Insufficient funds.';
  if (amt > db.set.max) return `Maximum single transfer is $${db.set.max.toFixed(2)}.`;
  const today = now().slice(0, 10);
  const mine = new Set(u.accounts.map(a => a.no));
  const spent = db.tx
    .filter(
      t =>
        t.date.startsWith(today) &&
        mine.has(t.from) &&
        !mine.has(t.to) &&
        t.status !== 'Reversed'
    )
    .reduce((s, t) => s + t.amt, 0);
  if (spent + amt > db.set.daily) return `Daily transfer limit of $${db.set.daily.toFixed(2)} exceeded.`;
  return '';
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(input: string, fallbackMime: string): { mimeType: string; data: string } {
  const trimmed = input.trim();
  const match = /^data:([^;]+);base64,(.+)$/i.exec(trimmed);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: fallbackMime, data: trimmed };
}

interface AuthedRequest extends Request {
  auth?: TokenClaims;
}

function getBearer(req: Request): string | undefined {
  const hdr = req.headers.authorization;
  if (typeof hdr === 'string' && hdr.startsWith('Bearer ')) {
    return hdr.slice(7).trim();
  }
  return undefined;
}

function requireUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const claims = verifyToken(getBearer(req));
  if (!claims || claims.role !== 'user' || !claims.uid) {
    res.status(401).json({ error: 'Customer authentication required.' });
    return;
  }
  req.auth = claims;
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  const claims = verifyToken(getBearer(req));
  if (!claims || claims.role !== 'owner') {
    res.status(401).json({ error: 'Owner authentication required.' });
    return;
  }
  req.auth = claims;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  let db = loadServerDb();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/public/config', (_req, res) => {
    res.json({
      regOpen: db.set.reg,
      maint: db.set.maint,
      ownerClaimed: Boolean(process.env.OWNER_PASSWORD || db.ownerClaim),
      configuredViaEnv: Boolean(process.env.OWNER_PASSWORD),
    });
  });

  /* ---------- Customer Auth ---------- */
  app.post('/api/auth/register', (req, res) => {
    const b = req.body ?? {};
    if (!db.set.reg) {
      res.status(403).json({ error: 'New registrations are currently closed.' });
      return;
    }
    const first = String(b.first_name || '').trim();
    const last = String(b.last_name || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const pin = String(b.pin || '');
    const dob = String(b.dob || '');
    const phone = String(b.phone || '').trim();
    const accountType = b.account_type === 'savings' ? 'savings' : 'checking';

    if (!first || !last || !email || password.length < 8 || !/^\d{4}$/.test(pin) || !dob) {
      res.status(400).json({ error: 'Please complete all required registration fields.' });
      return;
    }
    if ((Date.now() - new Date(dob).getTime()) / 31557600000 < 18) {
      res.status(400).json({ error: 'You must be 18 or older to open an account.' });
      return;
    }
    if (db.users.some(u => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const u = createStoredUser(db, {
      first,
      last,
      email,
      phone,
      dob,
      pass: password,
      pin,
      type: accountType,
    });
    pushAudit(db, 'System', 'Account created', `${u.first} ${u.last} (${u.accounts[0].no})`);
    saveServerDb(db);

    const token = signToken({ role: 'user', uid: u.id });
    res.status(201).json({ token, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/auth/login', (req, res) => {
    const b = req.body ?? {};
    const loginId = String(b.login_id || '').trim().toLowerCase();
    const password = String(b.password || '');
    const u = db.users.find(
      x => x.email === loginId || x.accounts.some(a => a.no === loginId)
    );
    if (!u || !verifySecret(password, u.salt, u.passHash)) {
      res.status(401).json({ error: 'Invalid login details.' });
      return;
    }
    if (db.set.maint) {
      res.status(503).json({ error: 'Online banking is under maintenance. Please try again later.' });
      return;
    }
    const token = signToken({ role: 'user', uid: u.id });
    res.json({ token, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/auth/forgot', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const u = db.users.find(x => x.email === email);
    if (!u) {
      res.json({ message: 'If that email exists, a reset instruction has been generated.' });
      return;
    }
    const tmp = 'Tmp' + rnd(5) + '!';
    u.passHash = hashSecret(tmp, u.salt);
    pushAudit(db, 'System', 'Password reset', u.email);
    saveServerDb(db);
    res.json({
      message: `Temporary password issued: ${tmp}`,
      temporaryPassword: tmp,
    });
  });

  app.get('/api/me', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json(buildCustomerPayload(db, u));
  });

  /* ---------- Customer Transfers & Requests ---------- */
  app.post('/api/transfers/send', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    const fromAcct = u.accounts.find(a => a.no === String(b.from_account || ''));
    const toNo = String(b.to_account || '').trim();
    const amt = r2(parseFloat(String(b.amount || '0')));
    const pin = String(b.pin || '');

    const bad = sendCheckServer(db, u, fromAcct, amt, pin);
    if (bad) {
      res.status(400).json({ error: bad });
      return;
    }
    const R = findAcct(db, toNo);
    if (!R) {
      res.status(404).json({ error: 'Recipient account not found.' });
      return;
    }
    if (!fromAcct || R.a.no === fromAcct.no) {
      res.status(400).json({ error: 'You cannot send money to the same account.' });
      return;
    }
    if (R.u.status === 'frozen') {
      res.status(400).json({ error: 'The recipient account cannot receive money right now.' });
      return;
    }

    const t = moveTx(db, fromAcct.no, R.a.no, amt, String(b.note || 'Transfer').slice(0, 100), 'Transfer');
    if (b.save_beneficiary && !u.bens.some(ben => ben.acct === R.a.no)) {
      u.bens.push({
        name: String(b.recipient_name || `${R.u.first} ${R.u.last}`).trim(),
        acct: R.a.no,
      });
    }
    saveServerDb(db);
    res.json({
      txId: t.id,
      recipientName: `${R.u.first} ${R.u.last}`,
      ...buildCustomerPayload(db, u),
    });
  });

  app.post('/api/transfers/own', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    const A = u.accounts.find(a => a.no === String(b.from_account || ''));
    const B = u.accounts.find(a => a.no === String(b.to_account || ''));
    const amt = r2(parseFloat(String(b.amount || '0')));
    if (!A || !B || A.no === B.no) {
      res.status(400).json({ error: 'Choose two different accounts.' });
      return;
    }
    const bad = sendCheckServer(db, u, A, amt);
    if (bad) {
      res.status(400).json({ error: bad });
      return;
    }
    moveTx(db, A.no, B.no, amt, 'Own account transfer', 'Transfer');
    saveServerDb(db);
    res.json({ targetName: B.name, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/requests/create', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const key = String(req.body?.from_user || '').trim().toLowerCase();
    const amt = r2(parseFloat(String(req.body?.amount || '0')));
    const note = String(req.body?.note || '').slice(0, 200);
    const T = db.users.find(x => x.email === key || x.accounts.some(a => a.no === key));
    if (!T) {
      res.status(404).json({ error: 'No user found with those details.' });
      return;
    }
    if (T.id === u.id) {
      res.status(400).json({ error: 'You cannot request money from yourself.' });
      return;
    }
    if (!(amt > 0)) {
      res.status(400).json({ error: 'Enter a valid amount.' });
      return;
    }
    db.reqs.push({
      id: 'r' + (++db.n),
      from: T.id,
      to: u.id,
      amt,
      note,
      status: 'pending',
      date: now(),
    });
    saveServerDb(db);
    res.json({ targetName: `${T.first} ${T.last}`, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/requests/:id/respond', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const reqObj = db.reqs.find(r => r.id === req.params.id && r.from === u.id);
    if (!reqObj || reqObj.status !== 'pending') {
      res.status(404).json({ error: 'Pending request not found.' });
      return;
    }
    const action = req.body?.action;
    if (action === 'no') {
      reqObj.status = 'declined';
      saveServerDb(db);
      res.json(buildCustomerPayload(db, u));
      return;
    }
    const A = u.accounts[0];
    const T = db.users.find(x => x.id === reqObj.to);
    if (!T) {
      res.status(404).json({ error: 'Requester account not found.' });
      return;
    }
    const bad = sendCheckServer(db, u, A, reqObj.amt, String(req.body?.pin || ''));
    if (bad) {
      res.status(400).json({ error: bad });
      return;
    }
    moveTx(db, A.no, T.accounts[0].no, reqObj.amt, reqObj.note || 'Money request', 'Transfer');
    reqObj.status = 'paid';
    saveServerDb(db);
    res.json({ paidTo: `${T.first} ${T.last}`, amt: reqObj.amt, ...buildCustomerPayload(db, u) });
  });

  /* ---------- Customer Debit & Credit Cards ---------- */
  app.post('/api/cards/debit/settings', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    if (b.toggleFreeze) {
      u.card.frozen = !u.card.frozen;
    } else {
      u.card.online = Boolean(b.online);
      u.card.intl = Boolean(b.intl);
      u.card.limit = Math.max(0, Number(b.limit) || 0);
    }
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/debit/charge', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const amt = r2(parseFloat(String(req.body?.amount || '0')));
    const merchant = String(req.body?.merchant || 'Merchant Purchase').trim().slice(0, 80);
    const checking = u.accounts[0];
    if (u.card.frozen) {
      res.status(400).json({ error: 'Your debit card is frozen.' });
      return;
    }
    if (u.status === 'frozen') {
      res.status(400).json({ error: 'Your account is frozen.' });
      return;
    }
    if (!(amt > 0)) {
      res.status(400).json({ error: 'Enter a valid purchase amount.' });
      return;
    }
    if (amt > u.card.limit) {
      res.status(400).json({ error: `Amount exceeds your debit card daily limit ($${u.card.limit.toFixed(2)}).` });
      return;
    }
    if (!checking || amt > checking.bal) {
      res.status(400).json({ error: 'Insufficient checking funds for debit purchase.' });
      return;
    }
    moveTx(db, checking.no, 'CARD_SYSTEM', amt, `Debit Card · ${merchant}`, 'Card');
    pushAudit(db, `${u.first} ${u.last}`, 'Debit card purchase', `${merchant} ($${amt.toFixed(2)})`);
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/credit/settings', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    if (b.toggleFreeze) {
      u.creditCard.frozen = !u.creditCard.frozen;
    } else {
      u.creditCard.online = Boolean(b.online);
      u.creditCard.intl = Boolean(b.intl);
    }
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/credit/charge', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const amt = r2(parseFloat(String(req.body?.amount || '0')));
    const merchant = String(req.body?.merchant || 'Credit Card Charge').trim().slice(0, 80);
    if (u.creditCard.frozen) {
      res.status(400).json({ error: 'Your credit card is frozen.' });
      return;
    }
    if (!(amt > 0)) {
      res.status(400).json({ error: 'Enter a valid amount.' });
      return;
    }
    const available = r2(u.creditCard.limit - u.creditCard.balance);
    if (amt > available) {
      res.status(400).json({ error: `Purchase exceeds available credit ($${available.toFixed(2)}).` });
      return;
    }
    u.creditCard.balance = r2(u.creditCard.balance + amt);
    pushAudit(db, `${u.first} ${u.last}`, 'Credit card charge', `${merchant} ($${amt.toFixed(2)})`);
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/credit/pay', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const amt = r2(parseFloat(String(req.body?.amount || '0')));
    const checking = u.accounts[0];
    if (!(amt > 0)) {
      res.status(400).json({ error: 'Enter a valid payment amount.' });
      return;
    }
    if (u.creditCard.balance <= 0) {
      res.status(400).json({ error: 'Your credit card balance is already $0.00.' });
      return;
    }
    const payAmt = Math.min(amt, u.creditCard.balance);
    if (!checking || payAmt > checking.bal) {
      res.status(400).json({ error: 'Insufficient Main Checking funds to pay credit card balance.' });
      return;
    }
    moveTx(db, checking.no, 'CARD_SYSTEM', payAmt, 'Credit card balance payment', 'Card');
    u.creditCard.balance = r2(Math.max(0, u.creditCard.balance - payAmt));
    pushAudit(db, `${u.first} ${u.last}`, 'Credit card payment', `$${payAmt.toFixed(2)}`);
    saveServerDb(db);
    res.json({ paidAmt: payAmt, ...buildCustomerPayload(db, u) });
  });

  /* ---------- Customer KYC (Gemini AI) ---------- */
  app.post('/api/kyc/verify', requireUser, async (req: AuthedRequest, res) => {
    try {
      const u = db.users.find(x => x.id === req.auth?.uid);
      if (!u) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const {
        fullName,
        dob,
        docType,
        docNumber,
        country,
        idImageBase64,
        idMimeType,
        selfieImageBase64,
        selfieMimeType,
      } = req.body ?? {};

      if (!fullName || !docType || !docNumber || !idImageBase64 || !selfieImageBase64) {
        res.status(400).json({
          error: 'Missing required KYC fields or images (document front and selfie are required).',
        });
        return;
      }

      const ai = getAiClient();
      const idPartData = parseDataUrl(String(idImageBase64), String(idMimeType || 'image/png'));
      const selfiePartData = parseDataUrl(
        String(selfieImageBase64),
        String(selfieMimeType || 'image/png')
      );

      const prompt = [
        'You are an automated KYC document and selfie verification engine for a simulated banking application (YourNextDoor Online Bank).',
        'Examine the two provided images: Image 1 is the submitted identity document front; Image 2 is the live selfie capture.',
        `Declared applicant profile:`,
        `- Full Name: ${String(fullName)}`,
        `- Date of Birth: ${String(dob || 'Not provided')}`,
        `- Document Type: ${String(docType)}`,
        `- Document Number: ${String(docNumber)}`,
        `- Issuing Country: ${String(country || 'Not provided')}`,
        '',
        'Evaluate readability, whether a name is visible and matches the declared full name (case-insensitive), whether the face in Image 1 and Image 2 appear consistent (note: sample test ID illustrations should be evaluated fairly based on visual text clarity and portrait presence), and return a structured assessment.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: idPartData },
            { inlineData: selfiePartData },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction:
            'Return strict JSON matching the schema. Be concise, factual, and helpful for a banking compliance reviewer.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              documentReadable: { type: Type.BOOLEAN },
              documentTypeDetected: { type: Type.STRING },
              extractedName: { type: Type.STRING },
              nameMatchesProfile: { type: Type.BOOLEAN },
              faceMatchConfidence: { type: Type.INTEGER },
              livenessCheckPassed: { type: Type.BOOLEAN },
              riskFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedDecision: { type: Type.STRING },
              summary: { type: Type.STRING },
            },
            required: [
              'documentReadable',
              'documentTypeDetected',
              'extractedName',
              'nameMatchesProfile',
              'faceMatchConfidence',
              'livenessCheckPassed',
              'riskFlags',
              'recommendedDecision',
              'summary',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      const decision =
        parsed.recommendedDecision === 'Approve' ||
        parsed.recommendedDecision === 'Review' ||
        parsed.recommendedDecision === 'Reject'
          ? parsed.recommendedDecision
          : 'Review';

      const report: KycAiReport = {
        documentReadable: Boolean(parsed.documentReadable),
        documentTypeDetected: String(parsed.documentTypeDetected || docType),
        extractedName: String(parsed.extractedName || fullName),
        nameMatchesProfile: Boolean(parsed.nameMatchesProfile),
        faceMatchConfidence: Math.max(0, Math.min(100, Number(parsed.faceMatchConfidence) || 0)),
        livenessCheckPassed: Boolean(parsed.livenessCheckPassed),
        riskFlags: Array.isArray(parsed.riskFlags) ? parsed.riskFlags.map(String) : [],
        recommendedDecision: decision,
        summary: String(parsed.summary || 'AI verification check completed.'),
        analyzedAt: now(),
      };

      const shouldAutoApprove =
        db.set.autoApproveKyc &&
        report.recommendedDecision === 'Approve' &&
        report.faceMatchConfidence >= 70 &&
        report.documentReadable;

      const nextStatus = shouldAutoApprove
        ? 'verified'
        : report.recommendedDecision === 'Reject'
        ? 'rejected'
        : 'pending_review';

      u.kyc = {
        status: nextStatus,
        docType: String(docType),
        docNumber: String(docNumber).trim(),
        country: String(country || 'United States').trim(),
        fullName: String(fullName).trim(),
        dob: String(dob || ''),
        submittedAt: now(),
        reviewedAt: nextStatus === 'verified' ? now() : undefined,
        reviewedBy: nextStatus === 'verified' ? 'AI Verification Engine' : undefined,
        reviewNote: report.summary,
        idImagePreview: String(idImageBase64),
        selfiePreview: String(selfieImageBase64),
        aiReport: report,
      };
      pushAudit(
        db,
        `${u.first} ${u.last}`,
        'KYC AI verification',
        `${nextStatus} · Confidence ${report.faceMatchConfidence}% (${report.recommendedDecision})`
      );
      saveServerDb(db);

      res.json({ report, ...buildCustomerPayload(db, u) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'KYC AI verification failed.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  /* ---------- Customer Profile & Support ---------- */
  app.post('/api/profile/update', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const fullName = String(req.body?.full_name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const parts = fullName.split(/\s+/);
    if (parts.length < 2) {
      res.status(400).json({ error: 'Enter your first and last name.' });
      return;
    }
    if (db.users.some(x => x.id !== u.id && x.email === email)) {
      res.status(409).json({ error: 'That email is already in use.' });
      return;
    }
    u.first = parts[0];
    u.last = parts.slice(1).join(' ');
    u.email = email;
    u.phone = phone;
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/profile/password', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const currentPw = String(req.body?.current_password || '');
    const newPw = String(req.body?.new_password || '');
    if (!verifySecret(currentPw, u.salt, u.passHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPw.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    u.passHash = hashSecret(newPw, u.salt);
    saveServerDb(db);
    res.json({ ok: true });
  });

  app.post('/api/profile/notify', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    u.notify = {
      email: Boolean(req.body?.email),
      low: Boolean(req.body?.low),
    };
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/profile/close', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const fullName = `${u.first} ${u.last}`;
    db.users = db.users.filter(x => x.id !== u.id);
    pushAudit(db, 'System', 'Account closed', fullName);
    saveServerDb(db);
    res.json({ ok: true });
  });

  app.post('/api/support', (req, res) => {
    const b = req.body ?? {};
    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim();
    const topic = String(b.topic || 'General').trim();
    const message = String(b.message || '').trim();
    if (!name || !email || !message) {
      res.status(400).json({ error: 'Name, email, and message are required.' });
      return;
    }
    db.support.push({ name, email, topic, message, date: now(), resolved: false });
    pushAudit(db, 'System', 'Support message', `${topic} from ${email}`);
    saveServerDb(db);
    res.json({ ok: true });
  });

  /* ---------- Owner Authentication & Control Routes ---------- */
  app.post('/api/owner/setup', (req, res) => {
    if (process.env.OWNER_PASSWORD || db.ownerClaim) {
      res.status(409).json({ error: 'Owner credentials are already configured.' });
      return;
    }
    const username = String(req.body?.owner_username || '').trim();
    const password = String(req.body?.owner_password || '');
    const code = String(req.body?.owner_code || '').trim();
    if (username.length < 3 || password.length < 8 || !/^\d{6}$/.test(code)) {
      res.status(400).json({
        error: 'Provide a username (3+ chars), password (8+ chars), and a 6-digit security code.',
      });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    db.ownerClaim = {
      username,
      salt,
      passHash: hashSecret(password, salt),
      codeHash: hashSecret(code, salt),
      claimedAt: now(),
    };
    pushAudit(db, 'Owner', 'Owner claimed', `Owner account configured (${username})`);
    saveServerDb(db);

    const token = signToken({ role: 'owner' });
    res.status(201).json({ token, ownerState: buildOwnerPayload(db) });
  });

  app.post('/api/owner/login', (req, res) => {
    const username = String(req.body?.owner_username || '');
    const password = String(req.body?.owner_password || '');
    const code = String(req.body?.owner_code || '');
    if (!verifyOwnerCredentials(db, username, password, code)) {
      res.status(401).json({ error: 'Invalid owner credentials.' });
      return;
    }
    pushAudit(db, 'Owner', 'Owner login', 'Authenticated to Owner Control');
    saveServerDb(db);
    const token = signToken({ role: 'owner' });
    res.json({ token, ownerState: buildOwnerPayload(db) });
  });

  app.get('/api/owner/state', requireOwner, (_req, res) => {
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/users', requireOwner, (req, res) => {
    const b = req.body ?? {};
    const first = String(b.first || '').trim();
    const last = String(b.last || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const pin = String(b.pin || '1234');
    const accountType = b.account_type === 'savings' ? 'savings' : 'checking';
    if (!first || !last || !email || password.length < 8 || !/^\d{4}$/.test(pin)) {
      res.status(400).json({ error: 'Complete all fields (password 8+ chars, 4-digit PIN).' });
      return;
    }
    if (db.users.some(u => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const u = createStoredUser(db, { first, last, email, pass: password, pin, type: accountType });
    pushAudit(db, 'Owner', 'Provisioned user', `${u.first} ${u.last} (${u.accounts[0].no})`);
    saveServerDb(db);
    res.status(201).json(buildOwnerPayload(db));
  });

  app.post('/api/owner/users/:id/action', requireOwner, (req, res) => {
    const u = db.users.find(x => x.id === req.params.id);
    if (!u) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const act = String(req.body?.action || '');
    const nm = `${u.first} ${u.last}`;
    let tempPassword: string | undefined;

    if (act === 'freeze' || act === 'unfreeze') {
      u.status = act === 'freeze' ? 'frozen' : 'active';
      pushAudit(db, 'Owner', cap(act) + ' user', nm);
    } else if (act === 'reset_password') {
      tempPassword = 'Tmp' + rnd(5) + '!';
      u.passHash = hashSecret(tempPassword, u.salt);
      pushAudit(db, 'Owner', 'Reset password', nm);
    } else if (act === 'delete') {
      db.users = db.users.filter(x => x.id !== u.id);
      pushAudit(db, 'Owner', 'Deleted user', nm);
    } else {
      res.status(400).json({ error: 'Invalid user action.' });
      return;
    }

    saveServerDb(db);
    res.json({ tempPassword, ownerState: buildOwnerPayload(db) });
  });

  app.post('/api/owner/funds', requireOwner, (req, res) => {
    const b = req.body ?? {};
    const ownerPassword = String(b.owner_password || '');
    if (!verifyOwnerPasswordOnly(db, ownerPassword)) {
      res.status(401).json({ error: 'Owner password is incorrect.' });
      return;
    }
    const acctNo = String(b.account || '').trim();
    const R = findAcct(db, acctNo);
    if (!R) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const amt = r2(parseFloat(String(b.amount || '')));
    if (Number.isNaN(amt) || amt < 0) {
      res.status(400).json({ error: 'Enter a valid amount.' });
      return;
    }
    const action = String(b.action || '');
    const delta = action === 'credit' ? amt : action === 'debit' ? -amt : r2(amt - R.a.bal);
    if (!delta) {
      res.status(400).json({ error: 'No change to apply.' });
      return;
    }
    if (R.a.bal + delta < 0) {
      res.status(400).json({ error: 'Debit exceeds the account balance.' });
      return;
    }
    const reason = String(b.reason || 'Owner funding adjustment').trim();
    if (delta > 0) moveTx(db, null, R.a.no, delta, reason, 'Adjustment');
    else moveTx(db, R.a.no, null, -delta, reason, 'Adjustment');
    pushAudit(db, 'Owner', 'Funds ' + action, `${R.a.no} ($${delta.toFixed(2)}) - ${reason}`);
    saveServerDb(db);
    res.json({ delta, accountNo: R.a.no, ownerState: buildOwnerPayload(db) });
  });

  app.post('/api/owner/credit-limit', requireOwner, (req, res) => {
    const userId = String(req.body?.user_id || '');
    const limitVal = r2(parseFloat(String(req.body?.credit_limit || '')));
    const u = db.users.find(x => x.id === userId);
    if (!u) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    if (Number.isNaN(limitVal) || limitVal < 0) {
      res.status(400).json({ error: 'Enter a valid credit limit.' });
      return;
    }
    u.creditCard.limit = limitVal;
    pushAudit(db, 'Owner', 'Updated credit limit', `${u.first} ${u.last} -> $${limitVal.toFixed(2)}`);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/kyc/:id', requireOwner, (req, res) => {
    const u = db.users.find(x => x.id === req.params.id);
    if (!u) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const decision = String(req.body?.decision || '');
    if (decision !== 'verified' && decision !== 'rejected' && decision !== 'unverified') {
      res.status(400).json({ error: 'Invalid KYC decision.' });
      return;
    }
    const note = String(req.body?.note || '').trim() || `Updated by Owner Control (${decision}).`;
    u.kyc.status = decision;
    u.kyc.reviewedAt = now();
    u.kyc.reviewedBy = 'Owner';
    u.kyc.reviewNote = note;
    pushAudit(db, 'Owner', `KYC ${decision}`, `${u.first} ${u.last} — ${note}`);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/transactions/:id/action', requireOwner, (req, res) => {
    const t = db.tx.find(x => x.id === req.params.id);
    if (!t) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    const act = String(req.body?.action || '');
    if (act === 'flag') {
      t.status = t.status === 'Flagged' ? 'Completed' : 'Flagged';
      pushAudit(db, 'Owner', 'Flag toggled', `${t.id} -> ${t.status}`);
    } else if (act === 'reverse') {
      const R = t.to === 'SYSTEM' || t.to === 'CARD_SYSTEM' ? null : findAcct(db, t.to);
      if (R && R.a.bal < t.amt) {
        res.status(400).json({ error: 'Recipient no longer has enough funds to reverse this.' });
        return;
      }
      moveTx(
        db,
        t.to === 'SYSTEM' || t.to === 'CARD_SYSTEM' ? null : t.to,
        t.from === 'SYSTEM' ? null : t.from,
        t.amt,
        'Reversal of ' + t.id,
        'Reversal'
      );
      t.status = 'Reversed';
      pushAudit(db, 'Owner', 'Reversed transaction', t.id);
    } else {
      res.status(400).json({ error: 'Invalid transaction action.' });
      return;
    }
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/support/:index/toggle', requireOwner, (req, res) => {
    const idx = Number(req.params.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= db.support.length) {
      res.status(404).json({ error: 'Support message not found.' });
      return;
    }
    db.support[idx].resolved = !db.support[idx].resolved;
    pushAudit(db, 'Owner', 'Support ticket toggled', db.support[idx].email);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/settings', requireOwner, (req, res) => {
    const b = req.body ?? {};
    db.set = {
      bonus: Math.max(0, Number(b.bonus) || 0),
      max: Math.max(0, Number(b.max) || 0),
      daily: Math.max(0, Number(b.daily) || 0),
      reg: Boolean(b.reg),
      maint: Boolean(b.maint),
      freeze: Boolean(b.freeze),
      autoApproveKyc: Boolean(b.autoApproveKyc),
    };
    pushAudit(db, 'Owner', 'Settings updated', JSON.stringify(db.set));
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/staff', requireOwner, (req, res) => {
    const email = String(req.body?.email || '').trim();
    const role = String(req.body?.role || 'viewer').trim();
    const perms = Array.isArray(req.body?.perms) ? req.body.perms.map(String) : [];
    if (!email) {
      res.status(400).json({ error: 'Staff email is required.' });
      return;
    }
    db.staff.push({ email, role, perms });
    pushAudit(db, 'Owner', 'Staff added', `${email} (${role})`);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.delete('/api/owner/staff/:index', requireOwner, (req, res) => {
    const idx = Number(req.params.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= db.staff.length) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    const [removed] = db.staff.splice(idx, 1);
    pushAudit(db, 'Owner', 'Staff removed', removed.email);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.post('/api/owner/reset', requireOwner, (_req, res) => {
    db = createFreshDb(db.ownerClaim);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  /* ---------- Vite / Static Serving ---------- */
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`YourNextDoor Online Bank server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
