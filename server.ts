import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { CRYPTO_ASSETS, US_MINOR_BANKS } from './src/types.ts';
import {
  getEmailServiceStatus,
  issueAndSendKycVerificationCode,
  issueAndSendVerificationCode,
  testEmailServiceConnection,
  verifyEmailVerificationCode,
  verifyKycVerificationCode,
} from './server/emailVerificationService.ts';
import type { EmailVerificationEntry } from './server/emailVerificationService.ts';
import {
  applyEndpointCors,
  getAllowedOrigins,
  getPublicEndpointInfo,
} from './server/endpointConfig.ts';
import type {
  AuditEntry,
  BankSettings,
  BankTransaction,
  CryptoSymbol,
  CustomerSessionPayload,
  DirectoryEntry,
  KycAiReport,
  LinkedUsBank,
  MoneyRequest,
  OwnerStatePayload,
  PublicBankUser,
  StaffMember,
  SupportMessage,
  TransactionStatusUpdate,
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
  emailVerifications?: Record<string, EmailVerificationEntry>;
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

function appendTxStatus(
  t: BankTransaction,
  status: string,
  stage: string,
  actor: string,
  note: string,
  timestamp: string = now()
): void {
  if (!Array.isArray(t.statusHistory)) t.statusHistory = [];
  t.statusHistory.push({
    timestamp,
    status,
    stage,
    actor,
    note: note.slice(0, 240),
  });
  if (t.statusHistory.length > 40) {
    t.statusHistory = t.statusHistory.slice(-40);
  }
}

function moveTx(
  db: ServerBankDB,
  from: string | null,
  to: string | null,
  amt: number,
  desc: string,
  type: string,
  meta?: {
    channel?: string;
    actor?: string;
    initialNote?: string;
    settlementNote?: string;
  }
): BankTransaction {
  const F = from ? findAcct(db, from) : null;
  const T = to ? findAcct(db, to) : null;
  if (F) F.a.bal = r2(F.a.bal - amt);
  if (T) T.a.bal = r2(T.a.bal + amt);
  const ts = now();
  const actor = meta?.actor || (F ? `${F.u.first} ${F.u.last}` : 'System');
  const channel = meta?.channel || type;
  const t: BankTransaction = {
    id: 'TXN' + String(++db.tn).padStart(7, '0'),
    date: ts,
    from: from || 'SYSTEM',
    to: to || 'SYSTEM',
    amt,
    desc,
    type,
    status: 'Completed',
    fb: F ? F.a.bal : null,
    tb: T ? T.a.bal : null,
    internalChannel: channel,
    initiatedBy: actor,
    statusHistory: [
      {
        timestamp: ts,
        status: 'Initiated',
        stage: 'Intake',
        actor,
        note: meta?.initialNote || `${type} request received via ${channel} for $${amt.toFixed(2)}.`,
      },
      {
        timestamp: ts,
        status: 'Validation Passed',
        stage: 'Risk & Rules Check',
        actor: 'Ledger Engine',
        note: 'Account status, balance availability, and bank limits verified.',
      },
      {
        timestamp: ts,
        status: 'Completed',
        stage: 'Settlement',
        actor: 'Ledger Engine',
        note:
          meta?.settlementNote ||
          `Posted ${from || 'SYSTEM'} -> ${to || 'SYSTEM'} ($${amt.toFixed(2)}).`,
      },
    ],
  };
  db.tx.push(t);
  return t;
}

function recordRejectedTx(
  db: ServerBankDB,
  params: {
    from: string | null;
    to: string | null;
    amt: number;
    desc: string;
    type: string;
    channel: string;
    actor: string;
    reason: string;
    stage?: string;
    fb?: number | null;
  }
): BankTransaction {
  const ts = now();
  const safeAmt = Number.isFinite(params.amt) && params.amt > 0 ? r2(params.amt) : 0;
  const cleanReason = String(params.reason || 'Transaction rejected by validation rules.')
    .trim()
    .slice(0, 240);
  const t: BankTransaction = {
    id: 'TXN' + String(++db.tn).padStart(7, '0'),
    date: ts,
    from: params.from || 'SYSTEM',
    to: params.to || 'SYSTEM',
    amt: safeAmt,
    desc: params.desc.slice(0, 120),
    type: params.type,
    status: 'Rejected',
    fb: params.fb ?? null,
    tb: null,
    rejectionReason: cleanReason,
    internalChannel: params.channel,
    initiatedBy: params.actor,
    statusHistory: [
      {
        timestamp: ts,
        status: 'Initiated',
        stage: 'Intake',
        actor: params.actor,
        note: `${params.type} attempt received via ${params.channel}${
          safeAmt > 0 ? ` for $${safeAmt.toFixed(2)}` : ''
        }.`,
      },
      {
        timestamp: ts,
        status: 'Validation Failed',
        stage: params.stage || 'Risk & Rules Check',
        actor: 'Ledger Engine',
        note: cleanReason,
      },
      {
        timestamp: ts,
        status: 'Rejected',
        stage: 'Disposition',
        actor: 'Ledger Engine',
        note: `Rejected prior to settlement. Reason: ${cleanReason}`,
      },
    ],
  };
  db.tx.push(t);
  pushAudit(db, params.actor, 'Transaction rejected', `${t.id} (${params.channel}) — ${cleanReason}`);
  saveServerDb(db);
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
    issueDebit?: boolean;
    issueCredit?: boolean;
    creditTier?: 'Standard Blue' | 'Platinum Blue';
    creditLimit?: number;
  }
): StoredUser {
  const salt = crypto.randomBytes(16).toString('hex');
  const fullName = `${f.first} ${f.last}`.trim();
  const primaryNo = newAcctNo(db);
  const savingsNo = newAcctNo(db);
  const issueDebit = Boolean(f.issueDebit);
  const issueCredit = Boolean(f.issueCredit);
  const creditLimit = issueCredit ? Math.max(500, Math.min(25000, r2(f.creditLimit ?? 2500))) : 0;

  const u: StoredUser = {
    id: 'u' + (++db.n),
    first: f.first,
    last: f.last,
    email: f.email.toLowerCase(),
    emailVerified: false,
    phone: f.phone || '',
    dob: f.dob || '',
    salt,
    passHash: hashSecret(f.pass, salt),
    pinHash: hashSecret(f.pin, salt),
    status: 'active',
    created: now(),
    accounts: [
      { no: primaryNo, name: 'Main Checking', type: f.type || 'checking', bal: 0 },
      { no: savingsNo, name: 'Savings Account', type: 'savings', bal: 0 },
    ],
    card: {
      issued: issueDebit,
      last4: rnd(4),
      exp: '12/30',
      holderName: fullName,
      linkedAccount: primaryNo,
      registeredAt: issueDebit ? now() : undefined,
      online: true,
      intl: false,
      limit: 2000,
      frozen: false,
    },
    creditCard: {
      issued: issueCredit,
      last4: rnd(4),
      exp: '12/30',
      holderName: fullName,
      tier: f.creditTier === 'Platinum Blue' ? 'Platinum Blue' : 'Standard Blue',
      registeredAt: issueCredit ? now() : undefined,
      limit: creditLimit,
      balance: 0,
      online: true,
      intl: false,
      frozen: false,
    },
    cryptoWallets: {},
    linkedUsBanks: [],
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
    moveTx(db, null, u.accounts[0].no, db.set.bonus, 'Opening account credit', 'Deposit', {
      channel: 'Account Onboarding',
      actor: 'System',
    });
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
    emailVerifications: {},
  };
  pushAudit(db, 'System', 'Ledger initialized', 'Chase Online Premium Banking server database ready');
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
        if (!parsed.emailVerifications) parsed.emailVerifications = {};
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
  const ccTag = 'CC_' + user.id;
  const cryptoTag = 'CRYPTO_' + user.id;
  const userTx = db.tx.filter(
    t =>
      t.status !== 'Rejected' &&
      (mine.has(t.from) ||
        mine.has(t.to) ||
        t.from === ccTag ||
        t.from === cryptoTag ||
        t.to === cryptoTag)
  );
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
        t.status !== 'Reversed' &&
        t.status !== 'Rejected'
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
  app.set('trust proxy', 1);
  app.use('/api', applyEndpointCors);
  app.use(express.json({ limit: '12mb' }));

  let db = loadServerDb();

  app.get('/api', (req, res) => {
    res.json(getPublicEndpointInfo(req, PORT));
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'online',
      service: 'Chase Online Premium Banking API',
      timestamp: now(),
    });
  });

  app.get('/api/endpoint', (req, res) => {
    res.json(getPublicEndpointInfo(req, PORT));
  });

  app.get('/api/public/config', (_req, res) => {
    const emailStatus = getEmailServiceStatus();
    res.json({
      regOpen: db.set.reg,
      maint: db.set.maint,
      ownerClaimed: Boolean(process.env.OWNER_PASSWORD || db.ownerClaim),
      configuredViaEnv: Boolean(process.env.OWNER_PASSWORD),
      emailDeliveryConfigured: emailStatus.configured,
    });
  });

  /* ---------- Direct Email Verification ---------- */
  app.get('/api/auth/email-status', (_req, res) => {
    res.json(getEmailServiceStatus());
  });

  app.post('/api/auth/send-verification', async (req: AuthedRequest, res) => {
    const claims = verifyToken(getBearer(req));
    const loggedInUser =
      claims?.role === 'user' ? db.users.find(x => x.id === claims.uid) : undefined;
    const rawEmail = String(req.body?.email || loggedInUser?.email || '')
      .trim()
      .toLowerCase();

    if (!db.emailVerifications) db.emailVerifications = {};
    const result = await issueAndSendVerificationCode({
      email: rawEmail,
      recipientName: loggedInUser ? `${loggedInUser.first} ${loggedInUser.last}` : undefined,
      store: db.emailVerifications,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        ok: false,
        configured: result.configured,
        retryAfterSeconds: result.retryAfterSeconds,
        error: result.error || 'Unable to send verification email.',
      });
      return;
    }

    pushAudit(db, 'System', 'Verification email sent', `${rawEmail} via ${result.provider}`);
    saveServerDb(db);
    res.json({
      ok: true,
      delivered: true,
      provider: result.provider,
      message: result.message,
    });
  });

  app.post('/api/auth/verify-email', (req: AuthedRequest, res) => {
    const claims = verifyToken(getBearer(req));
    const loggedInUser =
      claims?.role === 'user' ? db.users.find(x => x.id === claims.uid) : undefined;
    const rawEmail = String(req.body?.email || loggedInUser?.email || '')
      .trim()
      .toLowerCase();
    const code = String(req.body?.code || '').trim();

    if (!db.emailVerifications) db.emailVerifications = {};
    const verification = verifyEmailVerificationCode({
      email: rawEmail,
      code,
      store: db.emailVerifications,
    });
    if (!verification.ok) {
      saveServerDb(db);
      res.status(verification.statusCode).json({ ok: false, error: verification.error });
      return;
    }

    const targetUser = loggedInUser || db.users.find(x => x.email === rawEmail);
    if (targetUser && targetUser.email === rawEmail) {
      targetUser.emailVerified = true;
      targetUser.emailVerifiedAt = now();
      pushAudit(db, `${targetUser.first} ${targetUser.last}`, 'Email verified', rawEmail);
    } else {
      pushAudit(db, 'System', 'Signup email verified', rawEmail);
    }
    saveServerDb(db);

    const emailVerificationToken = signToken(
      { role: 'user', uid: `email:${rawEmail}` },
      1000 * 60 * 30
    );
    res.json({
      ok: true,
      email: rawEmail,
      emailVerificationToken,
      ...(loggedInUser ? buildCustomerPayload(db, loggedInUser) : {}),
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

    const issueDebit = Boolean(b.register_debit);
    const issueCredit = Boolean(b.register_credit);
    const creditTier = b.credit_tier === 'Platinum Blue' ? 'Platinum Blue' : 'Standard Blue';
    const requestedCreditLimit = r2(parseFloat(String(b.requested_credit_limit || '2500'))) || 2500;

    const emailToken = String(b.email_verification_token || '').trim();
    const emailClaims = emailToken ? verifyToken(emailToken) : null;
    const isEmailPreVerified = Boolean(
      emailClaims && emailClaims.role === 'user' && emailClaims.uid === `email:${email}`
    );

    const u = createStoredUser(db, {
      first,
      last,
      email,
      phone,
      dob,
      pass: password,
      pin,
      type: accountType,
      issueDebit,
      issueCredit,
      creditTier,
      creditLimit: requestedCreditLimit,
    });
    if (isEmailPreVerified) {
      u.emailVerified = true;
      u.emailVerifiedAt = now();
    }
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
    const noteDesc = String(b.note || 'Transfer').slice(0, 100);
    const actor = `${u.first} ${u.last}`;

    const bad = sendCheckServer(db, u, fromAcct, amt, pin);
    if (bad) {
      recordRejectedTx(db, {
        from: fromAcct?.no || u.accounts[0]?.no || null,
        to: toNo || 'UNKNOWN',
        amt,
        desc: noteDesc,
        type: 'Transfer',
        channel: 'Peer / External Transfer',
        actor,
        reason: bad,
        fb: fromAcct?.bal ?? null,
      });
      res.status(400).json({ error: bad });
      return;
    }
    const R = findAcct(db, toNo);
    if (!R) {
      const reason = 'Recipient account not found.';
      recordRejectedTx(db, {
        from: fromAcct?.no || null,
        to: toNo || 'UNKNOWN',
        amt,
        desc: noteDesc,
        type: 'Transfer',
        channel: 'Peer / External Transfer',
        actor,
        reason,
        stage: 'Recipient Verification',
        fb: fromAcct?.bal ?? null,
      });
      res.status(404).json({ error: reason });
      return;
    }
    if (!fromAcct || R.a.no === fromAcct.no) {
      const reason = 'You cannot send money to the same account.';
      recordRejectedTx(db, {
        from: fromAcct?.no || null,
        to: R.a.no,
        amt,
        desc: noteDesc,
        type: 'Transfer',
        channel: 'Peer / External Transfer',
        actor,
        reason,
        stage: 'Routing Validation',
        fb: fromAcct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }
    if (R.u.status === 'frozen') {
      const reason = 'The recipient account cannot receive money right now.';
      recordRejectedTx(db, {
        from: fromAcct.no,
        to: R.a.no,
        amt,
        desc: noteDesc,
        type: 'Transfer',
        channel: 'Peer / External Transfer',
        actor,
        reason,
        stage: 'Compliance & Account Status Check',
        fb: fromAcct.bal,
      });
      res.status(400).json({ error: reason });
      return;
    }

    const t = moveTx(db, fromAcct.no, R.a.no, amt, noteDesc, 'Transfer', {
      channel: 'Peer / External Transfer',
      actor,
      settlementNote: `Transferred to ${R.u.first} ${R.u.last} (${R.a.no}).`,
    });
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
    const actor = `${u.first} ${u.last}`;
    if (!A || !B || A.no === B.no) {
      const reason = 'Choose two different accounts.';
      recordRejectedTx(db, {
        from: A?.no || String(b.from_account || 'UNKNOWN'),
        to: B?.no || String(b.to_account || 'UNKNOWN'),
        amt,
        desc: 'Own account transfer',
        type: 'Transfer',
        channel: 'Internal Own-Account Transfer',
        actor,
        reason,
        stage: 'Routing Validation',
        fb: A?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }
    const bad = sendCheckServer(db, u, A, amt);
    if (bad) {
      recordRejectedTx(db, {
        from: A.no,
        to: B.no,
        amt,
        desc: 'Own account transfer',
        type: 'Transfer',
        channel: 'Internal Own-Account Transfer',
        actor,
        reason: bad,
        fb: A.bal,
      });
      res.status(400).json({ error: bad });
      return;
    }
    moveTx(db, A.no, B.no, amt, 'Own account transfer', 'Transfer', {
      channel: 'Internal Own-Account Transfer',
      actor,
      settlementNote: `Moved funds internally from ${A.name} to ${B.name}.`,
    });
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
    const actor = `${u.first} ${u.last}`;
    if (!T) {
      const reason = 'Requester account not found.';
      recordRejectedTx(db, {
        from: A?.no || null,
        to: reqObj.to,
        amt: reqObj.amt,
        desc: reqObj.note || 'Money request',
        type: 'Transfer',
        channel: 'Money Request Settlement',
        actor,
        reason,
        stage: 'Recipient Verification',
        fb: A?.bal ?? null,
      });
      res.status(404).json({ error: reason });
      return;
    }
    const bad = sendCheckServer(db, u, A, reqObj.amt, String(req.body?.pin || ''));
    if (bad) {
      recordRejectedTx(db, {
        from: A?.no || null,
        to: T.accounts[0]?.no || T.id,
        amt: reqObj.amt,
        desc: reqObj.note || 'Money request',
        type: 'Transfer',
        channel: 'Money Request Settlement',
        actor,
        reason: bad,
        fb: A?.bal ?? null,
      });
      res.status(400).json({ error: bad });
      return;
    }
    moveTx(db, A.no, T.accounts[0].no, reqObj.amt, reqObj.note || 'Money request', 'Transfer', {
      channel: 'Money Request Settlement',
      actor,
      settlementNote: `Paid request ${reqObj.id} to ${T.first} ${T.last}.`,
    });
    reqObj.status = 'paid';
    saveServerDb(db);
    res.json({ paidTo: `${T.first} ${T.last}`, amt: reqObj.amt, ...buildCustomerPayload(db, u) });
  });

  /* ---------- Customer Debit & Credit Cards ---------- */
  app.post('/api/cards/debit/register', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (u.status === 'frozen') {
      res.status(400).json({ error: 'Your account is frozen.' });
      return;
    }
    const b = req.body ?? {};
    const pin = String(b.pin || '');
    if (!verifySecret(pin, u.salt, u.pinHash)) {
      res.status(400).json({ error: 'Invalid 4-digit PIN. Please verify your PIN to register.' });
      return;
    }
    const linkedNo = String(b.linked_account || u.accounts[0]?.no || '').trim();
    const linkedAcct = u.accounts.find(a => a.no === linkedNo) || u.accounts[0];
    if (!linkedAcct) {
      res.status(400).json({ error: 'No eligible bank account found to link.' });
      return;
    }
    const holderName = String(b.holder_name || `${u.first} ${u.last}`).trim().slice(0, 60);
    const limitVal = Math.max(100, Math.min(25000, r2(parseFloat(String(b.daily_limit || '2000'))) || 2000));

    u.card = {
      issued: true,
      last4: rnd(4),
      exp: '12/30',
      holderName: holderName || `${u.first} ${u.last}`,
      linkedAccount: linkedAcct.no,
      registeredAt: now(),
      online: b.online !== false,
      intl: Boolean(b.intl),
      limit: limitVal,
      frozen: false,
    };
    pushAudit(
      db,
      `${u.first} ${u.last}`,
      'Registered debit card',
      `**** ${u.card.last4} linked to ${linkedAcct.name} (${linkedAcct.no})`
    );
    saveServerDb(db);
    res.status(201).json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/credit/register', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (u.status === 'frozen') {
      res.status(400).json({ error: 'Your account is frozen.' });
      return;
    }
    const b = req.body ?? {};
    const pin = String(b.pin || '');
    if (!verifySecret(pin, u.salt, u.pinHash)) {
      res.status(400).json({ error: 'Invalid 4-digit PIN. Please verify your PIN to register.' });
      return;
    }
    const holderName = String(b.holder_name || `${u.first} ${u.last}`).trim().slice(0, 60);
    const tier = b.tier === 'Platinum Blue' ? 'Platinum Blue' : 'Standard Blue';
    const maxAllowed = tier === 'Platinum Blue' ? 25000 : 10000;
    const requestedLimit = Math.max(
      500,
      Math.min(maxAllowed, r2(parseFloat(String(b.requested_limit || '2500'))) || 2500)
    );

    u.creditCard = {
      issued: true,
      last4: rnd(4),
      exp: '12/30',
      holderName: holderName || `${u.first} ${u.last}`,
      tier,
      registeredAt: now(),
      limit: requestedLimit,
      balance: u.creditCard.balance || 0,
      online: b.online !== false,
      intl: Boolean(b.intl),
      frozen: false,
    };
    pushAudit(
      db,
      `${u.first} ${u.last}`,
      'Registered credit card',
      `**** ${u.creditCard.last4} (${tier}, limit $${requestedLimit.toFixed(2)})`
    );
    saveServerDb(db);
    res.status(201).json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/debit/settings', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (u.card.issued === false) {
      res.status(400).json({ error: 'Register for a Debit Card first.' });
      return;
    }
    const b = req.body ?? {};
    if (b.toggleFreeze) {
      u.card.frozen = !u.card.frozen;
    } else {
      u.card.online = Boolean(b.online);
      u.card.intl = Boolean(b.intl);
      u.card.limit = Math.max(0, Math.min(25000, Number(b.limit) || 0));
      if (b.linked_account && u.accounts.some(a => a.no === String(b.linked_account))) {
        u.card.linkedAccount = String(b.linked_account);
      }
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
    const channel = String(req.body?.channel || 'in_store');
    const linked = u.accounts.find(a => a.no === u.card.linkedAccount) || u.accounts[0];
    const channelTag =
      channel === 'online' ? ' (Online)' : channel === 'international' ? ' (Intl)' : '';
    const actor = `${u.first} ${u.last}`;
    const rejectDebit = (reason: string, stage = 'Card Authorization') => {
      recordRejectedTx(db, {
        from: linked?.no || u.accounts[0]?.no || null,
        to: 'CARD_SYSTEM',
        amt,
        desc: `Debit Card · ${merchant}${channelTag}`,
        type: 'Card',
        channel: `Debit Card (${channel})`,
        actor,
        reason,
        stage,
        fb: linked?.bal ?? null,
      });
      res.status(400).json({ error: reason });
    };

    if (u.card.issued === false) {
      rejectDebit('You must register for a Debit Card before using it.', 'Card Eligibility');
      return;
    }
    if (u.card.frozen) {
      rejectDebit('Your debit card is frozen.');
      return;
    }
    if (u.status === 'frozen') {
      rejectDebit('Your account is frozen.', 'Account Status Check');
      return;
    }
    if (channel === 'online' && !u.card.online) {
      rejectDebit('Online debit card payments are currently disabled in card controls.', 'Card Control Policy');
      return;
    }
    if (channel === 'international' && !u.card.intl) {
      rejectDebit('International debit card payments are currently disabled in card controls.', 'Card Control Policy');
      return;
    }
    if (!(amt > 0)) {
      rejectDebit('Enter a valid purchase amount.', 'Input Validation');
      return;
    }
    if (amt > u.card.limit) {
      rejectDebit(`Amount exceeds your debit card daily limit ($${u.card.limit.toFixed(2)}).`, 'Card Limit Check');
      return;
    }
    if (!linked || amt > linked.bal) {
      rejectDebit(`Insufficient funds in ${linked?.name || 'linked account'} for debit purchase.`, 'Balance Check');
      return;
    }
    moveTx(db, linked.no, 'CARD_SYSTEM', amt, `Debit Card · ${merchant}${channelTag}`, 'Card', {
      channel: `Debit Card (${channel})`,
      actor,
      settlementNote: `Authorized debit card ****${u.card.last4} purchase at ${merchant}.`,
    });
    pushAudit(db, actor, 'Debit card purchase', `${merchant}${channelTag} ($${amt.toFixed(2)})`);
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/cards/credit/settings', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (u.creditCard.issued === false) {
      res.status(400).json({ error: 'Register for a Credit Card first.' });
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
    const channel = String(req.body?.channel || 'in_store');
    const channelTag =
      channel === 'online' ? ' (Online)' : channel === 'international' ? ' (Intl)' : '';
    const actor = `${u.first} ${u.last}`;
    const rejectCreditCharge = (reason: string, stage = 'Credit Authorization') => {
      recordRejectedTx(db, {
        from: 'CC_' + u.id,
        to: 'CARD_SYSTEM',
        amt,
        desc: `Credit Card · ${merchant}${channelTag}`,
        type: 'Credit Card',
        channel: `Credit Card (${channel})`,
        actor,
        reason,
        stage,
        fb: u.creditCard.balance,
      });
      res.status(400).json({ error: reason });
    };

    if (u.creditCard.issued === false) {
      rejectCreditCharge('You must register for a Credit Card before using it.', 'Card Eligibility');
      return;
    }
    if (u.status === 'frozen') {
      rejectCreditCharge('Your account is frozen.', 'Account Status Check');
      return;
    }
    if (u.creditCard.frozen) {
      rejectCreditCharge('Your credit card is frozen.');
      return;
    }
    if (channel === 'online' && !u.creditCard.online) {
      rejectCreditCharge('Online credit card purchases are currently disabled in card controls.', 'Card Control Policy');
      return;
    }
    if (channel === 'international' && !u.creditCard.intl) {
      rejectCreditCharge('International credit card purchases are currently disabled in card controls.', 'Card Control Policy');
      return;
    }
    if (!(amt > 0)) {
      rejectCreditCharge('Enter a valid amount.', 'Input Validation');
      return;
    }
    const available = r2(u.creditCard.limit - u.creditCard.balance);
    if (amt > available) {
      rejectCreditCharge(`Purchase exceeds available credit ($${available.toFixed(2)}).`, 'Credit Limit Check');
      return;
    }
    u.creditCard.balance = r2(u.creditCard.balance + amt);
    const ts = now();
    const t: BankTransaction = {
      id: 'TXN' + String(++db.tn).padStart(7, '0'),
      date: ts,
      from: 'CC_' + u.id,
      to: 'CARD_SYSTEM',
      amt,
      desc: `Credit Card · ${merchant}${channelTag}`,
      type: 'Credit Card',
      status: 'Completed',
      fb: u.creditCard.balance,
      tb: null,
      internalChannel: `Credit Card (${channel})`,
      initiatedBy: actor,
      statusHistory: [
        {
          timestamp: ts,
          status: 'Initiated',
          stage: 'Intake',
          actor,
          note: `Credit card purchase at ${merchant} for $${amt.toFixed(2)}.`,
        },
        {
          timestamp: ts,
          status: 'Validation Passed',
          stage: 'Credit Line Check',
          actor: 'Ledger Engine',
          note: `Available credit verified ($${available.toFixed(2)} prior to charge).`,
        },
        {
          timestamp: ts,
          status: 'Completed',
          stage: 'Settlement',
          actor: 'Ledger Engine',
          note: `Charged ****${u.creditCard.last4}; new balance $${u.creditCard.balance.toFixed(2)}.`,
        },
      ],
    };
    db.tx.push(t);
    pushAudit(db, actor, 'Credit card charge', `${merchant}${channelTag} ($${amt.toFixed(2)})`);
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
    const fromAcctNo = String(req.body?.from_account || u.accounts[0]?.no || '').trim();
    const payFrom = u.accounts.find(a => a.no === fromAcctNo) || u.accounts[0];
    const actor = `${u.first} ${u.last}`;
    const rejectPay = (reason: string, stage = 'Repayment Validation') => {
      recordRejectedTx(db, {
        from: payFrom?.no || null,
        to: 'CARD_SYSTEM',
        amt,
        desc: `Credit card payment (${payFrom?.name || 'Account'})`,
        type: 'Card',
        channel: 'Credit Card Repayment',
        actor,
        reason,
        stage,
        fb: payFrom?.bal ?? null,
      });
      res.status(400).json({ error: reason });
    };

    if (u.creditCard.issued === false) {
      rejectPay('Register for a Credit Card first.', 'Card Eligibility');
      return;
    }
    if (u.status === 'frozen') {
      rejectPay('Your account is frozen.', 'Account Status Check');
      return;
    }
    if (!(amt > 0)) {
      rejectPay('Enter a valid payment amount.', 'Input Validation');
      return;
    }
    if (u.creditCard.balance <= 0) {
      rejectPay('Your credit card balance is already $0.00.');
      return;
    }
    const payAmt = Math.min(amt, u.creditCard.balance);
    if (!payFrom || payAmt > payFrom.bal) {
      rejectPay(
        `Insufficient funds in ${payFrom?.name || 'selected account'} to pay credit card balance.`,
        'Balance Check'
      );
      return;
    }
    moveTx(db, payFrom.no, 'CARD_SYSTEM', payAmt, `Credit card payment (${payFrom.name})`, 'Card', {
      channel: 'Credit Card Repayment',
      actor,
      settlementNote: `Applied $${payAmt.toFixed(2)} toward credit card ****${u.creditCard.last4}.`,
    });
    u.creditCard.balance = r2(Math.max(0, u.creditCard.balance - payAmt));
    pushAudit(db, actor, 'Credit card payment', `$${payAmt.toFixed(2)} from ${payFrom.name}`);
    saveServerDb(db);
    res.json({ paidAmt: payAmt, ...buildCustomerPayload(db, u) });
  });

  /* ---------- Customer KYC Email Verification Codes ---------- */
  app.post('/api/kyc/send-code', requireUser, async (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ ok: false, error: 'Account not found.' });
      return;
    }

    const rawEmail = String(req.body?.email || u.email || '')
      .trim()
      .toLowerCase();
    const recipientName = String(
      req.body?.recipientName || `${u.first} ${u.last}`
    )
      .trim()
      .slice(0, 80);
    const docType = String(req.body?.docType || u.kyc.docType || 'Identity Verification')
      .trim()
      .slice(0, 60);

    if (!db.emailVerifications) db.emailVerifications = {};
    const result = await issueAndSendKycVerificationCode({
      email: rawEmail,
      recipientName,
      docType,
      requestedBy: 'customer',
      store: db.emailVerifications,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        ok: false,
        configured: result.configured,
        retryAfterSeconds: result.retryAfterSeconds,
        error: result.error || 'Unable to send KYC verification email.',
      });
      return;
    }

    pushAudit(
      db,
      `${u.first} ${u.last}`,
      'KYC email code sent',
      `${rawEmail} via ${result.provider}`
    );
    saveServerDb(db);
    res.json({
      ok: true,
      delivered: true,
      email: rawEmail,
      provider: result.provider,
      message: result.message,
    });
  });

  app.post('/api/kyc/verify-code', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ ok: false, error: 'Account not found.' });
      return;
    }

    const rawEmail = String(req.body?.email || u.email || '')
      .trim()
      .toLowerCase();
    const code = String(req.body?.code || '').trim();

    if (!db.emailVerifications) db.emailVerifications = {};
    const verification = verifyKycVerificationCode({
      email: rawEmail,
      code,
      store: db.emailVerifications,
    });

    if (!verification.ok) {
      saveServerDb(db);
      res.status(verification.statusCode).json({ ok: false, error: verification.error });
      return;
    }

    const verifiedTimestamp = now();
    u.kyc.emailVerified = true;
    u.kyc.emailVerifiedAt = verifiedTimestamp;
    u.kyc.verifiedEmail = rawEmail;
    if (u.email === rawEmail && !u.emailVerified) {
      u.emailVerified = true;
      u.emailVerifiedAt = verifiedTimestamp;
    }

    pushAudit(db, `${u.first} ${u.last}`, 'KYC email verified', rawEmail);
    saveServerDb(db);

    res.json({
      ok: true,
      email: rawEmail,
      ...buildCustomerPayload(db, u),
    });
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
        'You are an automated KYC document and selfie verification engine for a simulated banking application (Chase Online Premium Banking).',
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
        emailVerified: u.kyc.emailVerified,
        emailVerifiedAt: u.kyc.emailVerifiedAt,
        verifiedEmail: u.kyc.verifiedEmail,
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
    if (u.email !== email) {
      u.emailVerified = false;
      u.emailVerifiedAt = undefined;
    }
    u.first = parts[0];
    u.last = parts.slice(1).join(' ');
    u.email = email;
    u.phone = phone;
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  /* ---------- Cryptocurrency Desk ---------- */
  app.get('/api/crypto/rates', (_req, res) => {
    res.json({ assets: CRYPTO_ASSETS, updatedAt: now() });
  });

  app.post('/api/crypto/buy', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const symbol = String(req.body?.symbol || '').toUpperCase() as CryptoSymbol;
    const asset = CRYPTO_ASSETS.find(a => a.symbol === symbol);
    const fromAcctNo = String(req.body?.from_account || u.accounts[0]?.no || '').trim();
    const acct = u.accounts.find(a => a.no === fromAcctNo);
    const amountUsd = r2(parseFloat(String(req.body?.amount_usd || '0')));
    const pin = String(req.body?.pin || '');
    const actor = `${u.first} ${u.last}`;

    if (!asset) {
      const reason = 'Select a supported cryptocurrency.';
      recordRejectedTx(db, {
        from: acct?.no || u.accounts[0]?.no || null,
        to: 'CRYPTO_DESK',
        amt: amountUsd,
        desc: `Buy ${symbol || 'CRYPTO'}`,
        type: 'Crypto',
        channel: 'Crypto Desk Buy',
        actor,
        reason,
        stage: 'Asset Validation',
        fb: acct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }

    const bad = sendCheckServer(db, u, acct, amountUsd, pin);
    if (bad || !acct) {
      const reason = bad || 'Select a valid bank account.';
      recordRejectedTx(db, {
        from: acct?.no || u.accounts[0]?.no || null,
        to: 'CRYPTO_DESK',
        amt: amountUsd,
        desc: `Buy ${asset.symbol}`,
        type: 'Crypto',
        channel: 'Crypto Desk Buy',
        actor,
        reason,
        fb: acct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }
    const qty = Number((amountUsd / asset.priceUsd).toFixed(8));
    if (!(qty > 0)) {
      const reason = 'Amount is too small for this cryptocurrency.';
      recordRejectedTx(db, {
        from: acct.no,
        to: 'CRYPTO_DESK',
        amt: amountUsd,
        desc: `Buy ${asset.symbol}`,
        type: 'Crypto',
        channel: 'Crypto Desk Buy',
        actor,
        reason,
        stage: 'Order Sizing Check',
        fb: acct.bal,
      });
      res.status(400).json({ error: reason });
      return;
    }

    if (!u.cryptoWallets) u.cryptoWallets = {};
    u.cryptoWallets[symbol] = Number(((u.cryptoWallets[symbol] || 0) + qty).toFixed(8));

    moveTx(
      db,
      acct.no,
      'CRYPTO_DESK',
      amountUsd,
      `Buy ${qty} ${asset.symbol} @ $${asset.priceUsd.toLocaleString('en-US')}`,
      'Crypto',
      {
        channel: 'Crypto Desk Buy',
        actor,
        settlementNote: `Credited ${qty} ${asset.symbol} to customer wallet.`,
      }
    );
    pushAudit(db, actor, 'Crypto buy', `${qty} ${asset.symbol} ($${amountUsd.toFixed(2)})`);
    saveServerDb(db);
    res.json({ boughtQty: qty, symbol: asset.symbol, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/crypto/sell', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const symbol = String(req.body?.symbol || '').toUpperCase() as CryptoSymbol;
    const asset = CRYPTO_ASSETS.find(a => a.symbol === symbol);
    const toAcctNo = String(req.body?.to_account || u.accounts[0]?.no || '').trim();
    const acct = u.accounts.find(a => a.no === toAcctNo);
    const amountCoin = Number(parseFloat(String(req.body?.amount_coin || '0')).toFixed(8));
    const pin = String(req.body?.pin || '');
    const actor = `${u.first} ${u.last}`;
    const estUsd = asset && amountCoin > 0 ? r2(amountCoin * asset.priceUsd) : 0;

    const rejectSell = (reason: string, stage = 'Crypto Order Validation') => {
      recordRejectedTx(db, {
        from: 'CRYPTO_DESK',
        to: acct?.no || u.accounts[0]?.no || null,
        amt: estUsd,
        desc: `Sell ${amountCoin > 0 ? amountCoin : ''} ${symbol || 'CRYPTO'}`.trim(),
        type: 'Crypto',
        channel: 'Crypto Desk Sell',
        actor,
        reason,
        stage,
        fb: acct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
    };

    if (u.status === 'frozen') {
      rejectSell('Your account is frozen.', 'Account Status Check');
      return;
    }
    if (!asset) {
      rejectSell('Select a supported cryptocurrency.', 'Asset Validation');
      return;
    }
    if (!acct) {
      rejectSell('Select a valid destination bank account.', 'Destination Validation');
      return;
    }
    if (!verifySecret(pin, u.salt, u.pinHash)) {
      rejectSell('Incorrect transaction PIN.', 'PIN Verification');
      return;
    }
    if (!(amountCoin > 0)) {
      rejectSell('Enter a valid coin quantity to sell.', 'Input Validation');
      return;
    }
    const held = u.cryptoWallets?.[symbol] || 0;
    if (amountCoin > held) {
      rejectSell(`Insufficient ${symbol} balance (holding ${held}).`, 'Wallet Balance Check');
      return;
    }
    const usdProceeds = r2(amountCoin * asset.priceUsd);
    if (!(usdProceeds >= 0.01)) {
      rejectSell('Sale proceeds must be at least $0.01.', 'Order Sizing Check');
      return;
    }

    if (!u.cryptoWallets) u.cryptoWallets = {};
    u.cryptoWallets[symbol] = Number(Math.max(0, held - amountCoin).toFixed(8));
    moveTx(
      db,
      'CRYPTO_DESK',
      acct.no,
      usdProceeds,
      `Sell ${amountCoin} ${asset.symbol} @ $${asset.priceUsd.toLocaleString('en-US')}`,
      'Crypto',
      {
        channel: 'Crypto Desk Sell',
        actor,
        settlementNote: `Settled $${usdProceeds.toFixed(2)} to ${acct.name} (${acct.no}).`,
      }
    );
    pushAudit(
      db,
      actor,
      'Crypto sell',
      `${amountCoin} ${asset.symbol} ($${usdProceeds.toFixed(2)})`
    );
    saveServerDb(db);
    res.json({ soldUsd: usdProceeds, symbol: asset.symbol, ...buildCustomerPayload(db, u) });
  });

  app.post('/api/crypto/send', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const symbol = String(req.body?.symbol || '').toUpperCase() as CryptoSymbol;
    const asset = CRYPTO_ASSETS.find(a => a.symbol === symbol);
    const dest = String(req.body?.destination || '').trim();
    const amountCoin = Number(parseFloat(String(req.body?.amount_coin || '0')).toFixed(8));
    const pin = String(req.body?.pin || '');
    const actor = `${u.first} ${u.last}`;
    const estUsd = asset && amountCoin > 0 ? r2(amountCoin * asset.priceUsd) : 0;

    const rejectCryptoSend = (reason: string, stage = 'Crypto Transfer Validation') => {
      recordRejectedTx(db, {
        from: 'CRYPTO_' + u.id,
        to: dest ? dest.slice(0, 32) : 'EXTERNAL_CRYPTO',
        amt: estUsd,
        desc: `Send ${amountCoin > 0 ? amountCoin : ''} ${symbol || 'CRYPTO'}`.trim(),
        type: 'Crypto',
        channel: 'Crypto Transfer',
        actor,
        reason,
        stage,
      });
      res.status(400).json({ error: reason });
    };

    if (u.status === 'frozen') {
      rejectCryptoSend('Your account is frozen.', 'Account Status Check');
      return;
    }
    if (!asset) {
      rejectCryptoSend('Select a supported cryptocurrency.', 'Asset Validation');
      return;
    }
    if (!dest || dest.length < 4) {
      rejectCryptoSend('Enter a recipient wallet address, email, or account number.', 'Destination Validation');
      return;
    }
    if (!verifySecret(pin, u.salt, u.pinHash)) {
      rejectCryptoSend('Incorrect transaction PIN.', 'PIN Verification');
      return;
    }
    if (!(amountCoin > 0)) {
      rejectCryptoSend('Enter a valid coin quantity.', 'Input Validation');
      return;
    }
    const held = u.cryptoWallets?.[symbol] || 0;
    if (amountCoin > held) {
      rejectCryptoSend(`Insufficient ${symbol} balance.`, 'Wallet Balance Check');
      return;
    }

    const destLower = dest.toLowerCase();
    const targetUser = db.users.find(
      x => x.id !== u.id && (x.email === destLower || x.accounts.some(a => a.no === dest))
    );

    if (!u.cryptoWallets) u.cryptoWallets = {};
    u.cryptoWallets[symbol] = Number(Math.max(0, held - amountCoin).toFixed(8));
    if (targetUser) {
      if (!targetUser.cryptoWallets) targetUser.cryptoWallets = {};
      targetUser.cryptoWallets[symbol] = Number(
        ((targetUser.cryptoWallets[symbol] || 0) + amountCoin).toFixed(8)
      );
    }

    const usdEq = r2(amountCoin * asset.priceUsd);
    const ts = now();
    const recipientLabel = targetUser ? `${targetUser.first} ${targetUser.last}` : dest.slice(0, 26);
    const t: BankTransaction = {
      id: 'TXN' + String(++db.tn).padStart(7, '0'),
      date: ts,
      from: 'CRYPTO_' + u.id,
      to: targetUser ? 'CRYPTO_' + targetUser.id : 'EXTERNAL_CRYPTO',
      amt: usdEq,
      desc: `Send ${amountCoin} ${symbol} to ${recipientLabel}`,
      type: 'Crypto',
      status: 'Completed',
      fb: null,
      tb: null,
      internalChannel: targetUser ? 'Internal Crypto Transfer' : 'External Crypto Transfer',
      initiatedBy: actor,
      statusHistory: [
        {
          timestamp: ts,
          status: 'Initiated',
          stage: 'Intake',
          actor,
          note: `Crypto transfer of ${amountCoin} ${symbol} (~$${usdEq.toFixed(2)}) requested.`,
        },
        {
          timestamp: ts,
          status: 'Validation Passed',
          stage: 'PIN & Wallet Balance Check',
          actor: 'Ledger Engine',
          note: `PIN verified and ${symbol} holdings confirmed.`,
        },
        {
          timestamp: ts,
          status: 'Completed',
          stage: 'Settlement',
          actor: 'Ledger Engine',
          note: `Transferred ${amountCoin} ${symbol} to ${recipientLabel}.`,
        },
      ],
    };
    db.tx.push(t);
    pushAudit(db, actor, 'Crypto transfer', `${amountCoin} ${symbol} -> ${dest}`);
    saveServerDb(db);
    res.json({ txId: t.id, ...buildCustomerPayload(db, u) });
  });

  /* ---------- U.S. Minor & Regional Banks ACH Network ---------- */
  app.get('/api/us-banks/directory', (_req, res) => {
    res.json({ banks: US_MINOR_BANKS });
  });

  app.post('/api/us-banks/link', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    const bankName = String(b.bank_name || '').trim().slice(0, 80);
    const routingNumber = String(b.routing_number || '').trim();
    const accountNumber = String(b.account_number || '').replace(/\s+/g, '');
    const accountType = b.account_type === 'savings' ? 'savings' : 'checking';
    const holderName = String(b.holder_name || `${u.first} ${u.last}`).trim().slice(0, 60);
    const cityState = String(b.city_state || 'United States').trim().slice(0, 60);

    if (!bankName) {
      res.status(400).json({ error: 'Select or enter a U.S. bank name.' });
      return;
    }
    if (!/^\d{9}$/.test(routingNumber)) {
      res.status(400).json({ error: 'Enter a valid 9-digit U.S. ABA routing number.' });
      return;
    }
    if (!/^\d{4,17}$/.test(accountNumber)) {
      res.status(400).json({ error: 'Enter a valid external account number (4–17 digits).' });
      return;
    }

    if (!u.linkedUsBanks) u.linkedUsBanks = [];
    const last4 = accountNumber.slice(-4);
    const dup = u.linkedUsBanks.some(
      x => x.routingNumber === routingNumber && x.accountLast4 === last4
    );
    if (dup) {
      res.status(409).json({ error: 'This external U.S. bank account is already linked.' });
      return;
    }

    const entry: LinkedUsBank = {
      id: 'usb_' + crypto.randomBytes(6).toString('hex'),
      bankName,
      routingNumber,
      accountLast4: last4,
      accountType,
      holderName: holderName || `${u.first} ${u.last}`,
      cityState: cityState || 'United States',
      linkedAt: now(),
    };
    u.linkedUsBanks.push(entry);
    pushAudit(
      db,
      `${u.first} ${u.last}`,
      'Linked U.S. bank',
      `${bankName} (ABA ${routingNumber}, ****${last4})`
    );
    saveServerDb(db);
    res.status(201).json(buildCustomerPayload(db, u));
  });

  app.delete('/api/us-banks/:bankId', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const before = u.linkedUsBanks?.length || 0;
    u.linkedUsBanks = (u.linkedUsBanks || []).filter(b => b.id !== req.params.bankId);
    if (u.linkedUsBanks.length === before) {
      res.status(404).json({ error: 'Linked U.S. bank not found.' });
      return;
    }
    saveServerDb(db);
    res.json(buildCustomerPayload(db, u));
  });

  app.post('/api/us-banks/transfer', requireUser, (req: AuthedRequest, res) => {
    const u = db.users.find(x => x.id === req.auth?.uid);
    if (!u) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const b = req.body ?? {};
    const fromAcctNo = String(b.from_account || u.accounts[0]?.no || '').trim();
    const acct = u.accounts.find(a => a.no === fromAcctNo);
    const bank = (u.linkedUsBanks || []).find(x => x.id === String(b.linked_bank_id || ''));
    const amt = r2(parseFloat(String(b.amount || '0')));
    const speedLabel = b.speed === 'same_day' ? 'Same-Day ACH' : 'Standard ACH';
    const memo = String(b.memo || '').trim().slice(0, 60);
    const pin = String(b.pin || '');
    const actor = `${u.first} ${u.last}`;

    if (!bank) {
      const reason = 'Select a linked U.S. regional or minor bank.';
      recordRejectedTx(db, {
        from: acct?.no || u.accounts[0]?.no || null,
        to: 'ACH_US_BANK',
        amt,
        desc: `${speedLabel} · Unlinked Destination`,
        type: 'ACH',
        channel: `US Bank ACH (${speedLabel})`,
        actor,
        reason,
        stage: 'Linked Bank Verification',
        fb: acct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }
    const bad = sendCheckServer(db, u, acct, amt, pin);
    if (bad || !acct) {
      const reason = bad || 'Select a valid source account.';
      recordRejectedTx(db, {
        from: acct?.no || u.accounts[0]?.no || null,
        to: 'ACH_US_BANK',
        amt,
        desc: `${speedLabel} · ${bank.bankName} (****${bank.accountLast4})${memo ? ` — ${memo}` : ''}`,
        type: 'ACH',
        channel: `US Bank ACH (${speedLabel})`,
        actor,
        reason,
        fb: acct?.bal ?? null,
      });
      res.status(400).json({ error: reason });
      return;
    }

    const t = moveTx(
      db,
      acct.no,
      'ACH_US_BANK',
      amt,
      `${speedLabel} · ${bank.bankName} (****${bank.accountLast4})${memo ? ` — ${memo}` : ''}`,
      'ACH',
      {
        channel: `US Bank ACH (${speedLabel})`,
        actor,
        settlementNote: `Dispatched ${speedLabel} to ${bank.bankName} (ABA ${bank.routingNumber}).`,
      }
    );
    pushAudit(
      db,
      actor,
      'U.S. bank ACH transfer',
      `${bank.bankName} (ABA ${bank.routingNumber}) · $${amt.toFixed(2)}`
    );
    saveServerDb(db);
    res.json({ txId: t.id, bankName: bank.bankName, ...buildCustomerPayload(db, u) });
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
    const u = createStoredUser(db, {
      first,
      last,
      email,
      pass: password,
      pin,
      type: accountType,
      issueDebit: true,
      issueCredit: true,
    });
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
    const rawAmt = r2(parseFloat(String(b.amount || '')));
    const action = String(b.action || '');
    const reason = String(b.reason || 'Owner funding adjustment').trim();
    if (!R) {
      const errReason = 'Account not found.';
      recordRejectedTx(db, {
        from: action === 'debit' ? acctNo || 'UNKNOWN' : null,
        to: action === 'credit' ? acctNo || 'UNKNOWN' : null,
        amt: Number.isNaN(rawAmt) ? 0 : rawAmt,
        desc: reason,
        type: 'Adjustment',
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        reason: errReason,
        stage: 'Account Lookup',
      });
      res.status(404).json({ error: errReason });
      return;
    }
    if (Number.isNaN(rawAmt) || rawAmt < 0) {
      const errReason = 'Enter a valid amount.';
      recordRejectedTx(db, {
        from: action === 'debit' ? R.a.no : null,
        to: action === 'credit' ? R.a.no : null,
        amt: 0,
        desc: reason,
        type: 'Adjustment',
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        reason: errReason,
        stage: 'Input Validation',
        fb: R.a.bal,
      });
      res.status(400).json({ error: errReason });
      return;
    }
    const delta = action === 'credit' ? rawAmt : action === 'debit' ? -rawAmt : r2(rawAmt - R.a.bal);
    if (!delta) {
      const errReason = 'No change to apply.';
      recordRejectedTx(db, {
        from: R.a.no,
        to: R.a.no,
        amt: 0,
        desc: reason,
        type: 'Adjustment',
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        reason: errReason,
        stage: 'Delta Check',
        fb: R.a.bal,
      });
      res.status(400).json({ error: errReason });
      return;
    }
    if (R.a.bal + delta < 0) {
      const errReason = 'Debit exceeds the account balance.';
      recordRejectedTx(db, {
        from: R.a.no,
        to: null,
        amt: Math.abs(delta),
        desc: reason,
        type: 'Adjustment',
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        reason: errReason,
        stage: 'Balance Check',
        fb: R.a.bal,
      });
      res.status(400).json({ error: errReason });
      return;
    }
    if (delta > 0) {
      moveTx(db, null, R.a.no, delta, reason, 'Adjustment', {
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        settlementNote: `Owner credited $${delta.toFixed(2)} to ${R.a.no}.`,
      });
    } else {
      moveTx(db, R.a.no, null, -delta, reason, 'Adjustment', {
        channel: 'Owner Adjustment',
        actor: 'Owner Control',
        settlementNote: `Owner debited $${(-delta).toFixed(2)} from ${R.a.no}.`,
      });
    }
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

  app.post('/api/owner/kyc/send-code', requireOwner, async (req, res) => {
    const b = req.body ?? {};
    const userId = String(b.user_id || '').trim();
    const targetUser = userId ? db.users.find(x => x.id === userId) : undefined;
    const rawEmail = String(b.email || targetUser?.email || '')
      .trim()
      .toLowerCase();
    const recipientName = String(
      b.recipient_name || (targetUser ? `${targetUser.first} ${targetUser.last}` : '')
    )
      .trim()
      .slice(0, 80);
    const docType = String(b.doc_type || targetUser?.kyc.docType || 'Identity Verification')
      .trim()
      .slice(0, 60);

    if (!db.emailVerifications) db.emailVerifications = {};
    const result = await issueAndSendKycVerificationCode({
      email: rawEmail,
      recipientName,
      docType,
      requestedBy: 'owner',
      store: db.emailVerifications,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        ok: false,
        configured: result.configured,
        retryAfterSeconds: result.retryAfterSeconds,
        error: result.error || 'Unable to send KYC verification email.',
      });
      return;
    }

    pushAudit(
      db,
      'Owner',
      'Sent client KYC code',
      `${rawEmail}${recipientName ? ` (${recipientName})` : ''} via ${result.provider}`
    );
    saveServerDb(db);
    res.json({
      ok: true,
      delivered: true,
      email: rawEmail,
      provider: result.provider,
      message: result.message,
      ownerState: buildOwnerPayload(db),
    });
  });

  app.post('/api/owner/kyc/verify-code', requireOwner, (req, res) => {
    const b = req.body ?? {};
    const userId = String(b.user_id || '').trim();
    const rawEmail = String(b.email || '')
      .trim()
      .toLowerCase();
    const code = String(b.code || '').trim();

    if (!db.emailVerifications) db.emailVerifications = {};
    const verification = verifyKycVerificationCode({
      email: rawEmail,
      code,
      store: db.emailVerifications,
    });

    if (!verification.ok) {
      saveServerDb(db);
      res.status(verification.statusCode).json({ ok: false, error: verification.error });
      return;
    }

    const targetUser =
      (userId ? db.users.find(x => x.id === userId) : undefined) ||
      db.users.find(x => x.email === rawEmail);
    if (targetUser) {
      const verifiedAt = now();
      targetUser.kyc.emailVerified = true;
      targetUser.kyc.emailVerifiedAt = verifiedAt;
      targetUser.kyc.verifiedEmail = rawEmail;
      if (targetUser.email === rawEmail && !targetUser.emailVerified) {
        targetUser.emailVerified = true;
        targetUser.emailVerifiedAt = verifiedAt;
      }
    }

    pushAudit(db, 'Owner', 'Verified client KYC email code', rawEmail);
    saveServerDb(db);
    res.json({
      ok: true,
      email: rawEmail,
      ownerState: buildOwnerPayload(db),
    });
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
    const customNote = String(req.body?.note || req.body?.reason || '').trim().slice(0, 240);
    const customStage = String(req.body?.stage || '').trim().slice(0, 60);

    if (act === 'flag') {
      if (t.status === 'Rejected') {
        res.status(400).json({ error: 'Rejected transactions cannot be flagged or unflagged.' });
        return;
      }
      t.status = t.status === 'Flagged' ? 'Completed' : 'Flagged';
      const statusNote =
        customNote ||
        (t.status === 'Flagged'
          ? 'Transaction flagged by Owner Control for compliance review.'
          : 'Compliance flag cleared by Owner Control.');
      appendTxStatus(t, t.status, customStage || 'Compliance Review', 'Owner Control', statusNote);
      pushAudit(db, 'Owner', 'Flag toggled', `${t.id} -> ${t.status}${customNote ? ` (${customNote})` : ''}`);
    } else if (act === 'reverse') {
      if (t.status === 'Rejected' || t.status === 'Reversed') {
        res.status(400).json({ error: `Cannot reverse a transaction in ${t.status} status.` });
        return;
      }
      const R = t.to === 'SYSTEM' || t.to === 'CARD_SYSTEM' ? null : findAcct(db, t.to);
      if (R && R.a.bal < t.amt) {
        const failReason = 'Recipient no longer has enough funds to reverse this.';
        appendTxStatus(t, 'Reversal Rejected', 'Reversal Check', 'Owner Control', failReason);
        recordRejectedTx(db, {
          from: t.to,
          to: t.from,
          amt: t.amt,
          desc: `Reversal attempt of ${t.id}`,
          type: 'Reversal',
          channel: 'Owner Reversal',
          actor: 'Owner Control',
          reason: failReason,
          stage: 'Recipient Balance Check',
          fb: R.a.bal,
        });
        res.status(400).json({ error: failReason });
        return;
      }
      const revTx = moveTx(
        db,
        t.to === 'SYSTEM' || t.to === 'CARD_SYSTEM' ? null : t.to,
        t.from === 'SYSTEM' ? null : t.from,
        t.amt,
        'Reversal of ' + t.id,
        'Reversal',
        {
          channel: 'Owner Reversal',
          actor: 'Owner Control',
          settlementNote: `Reversed original ledger entry ${t.id}${customNote ? ` — ${customNote}` : ''}.`,
        }
      );
      t.status = 'Reversed';
      if (customNote) {
        t.rejectionReason = customNote;
      }
      appendTxStatus(
        t,
        'Reversed',
        customStage || 'Settlement Reversal',
        'Owner Control',
        customNote ? `Reversed via ${revTx.id}: ${customNote}` : `Reversed via ${revTx.id}.`
      );
      pushAudit(db, 'Owner', 'Reversed transaction', `${t.id} -> ${revTx.id}`);
    } else if (act === 'log') {
      if (!customNote) {
        res.status(400).json({ error: 'Enter an internal status update note.' });
        return;
      }
      appendTxStatus(t, t.status, customStage || 'Internal Audit Note', 'Owner Control', customNote);
      pushAudit(db, 'Owner', 'Transaction status logged', `${t.id} — ${customNote}`);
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

  app.get('/api/owner/email/status', requireOwner, (_req, res) => {
    res.json(getEmailServiceStatus());
  });

  app.post('/api/owner/email/test', requireOwner, async (req, res) => {
    const testEmail = String(req.body?.test_email || '').trim().toLowerCase();
    if (testEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testEmail)) {
      res.status(400).json({ ok: false, error: 'Enter a valid recipient email address for the test.' });
      return;
    }
    try {
      const result = await testEmailServiceConnection(testEmail || undefined);
      if (result.ok) {
        pushAudit(
          db,
          'Owner',
          'Email service check',
          testEmail ? `Sent test email to ${testEmail} via ${result.providerLabel}` : result.message
        );
        saveServerDb(db);
      }
      res.status(result.ok || result.provider === 'unconfigured' ? 200 : 502).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? `Email connection test failed: ${err.message}` : 'Email connection test failed.',
      });
    }
  });

  app.get('/api/owner/endpoint', requireOwner, (req, res) => {
    const emailStatus = getEmailServiceStatus();
    res.json({
      ...getPublicEndpointInfo(req, PORT),
      allowedOrigins: getAllowedOrigins(req),
      configFlags: {
        hasAppUrl: Boolean((process.env.APP_URL || '').trim()),
        hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        emailDeliveryConfigured: emailStatus.configured,
      },
    });
  });

  app.post('/api/owner/reset', requireOwner, (_req, res) => {
    db = createFreshDb(db.ownerClaim);
    saveServerDb(db);
    res.json(buildOwnerPayload(db));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    const message =
      status === 400
        ? 'Invalid JSON request payload.'
        : status === 413
        ? 'Request payload is too large.'
        : status < 500 && err instanceof Error
        ? err.message
        : 'Unexpected server error.';
    res.status(status).json({ error: message });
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
      app.use(
        express.static(distPath, {
          maxAge: '7d',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (req, res) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API endpoint not found.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Chase Online Premium Banking server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
