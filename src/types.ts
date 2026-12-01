export type KycStatus = 'unverified' | 'pending_review' | 'verified' | 'rejected';

export interface KycAiReport {
  documentReadable: boolean;
  documentTypeDetected: string;
  extractedName: string;
  nameMatchesProfile: boolean;
  faceMatchConfidence: number;
  livenessCheckPassed: boolean;
  riskFlags: string[];
  recommendedDecision: 'Approve' | 'Review' | 'Reject';
  summary: string;
  analyzedAt: string;
}

export interface KycRecord {
  status: KycStatus;
  docType: string;
  docNumber: string;
  country: string;
  fullName: string;
  dob: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
  idImagePreview?: string;
  selfiePreview?: string;
  aiReport?: KycAiReport;
}

export interface BankAccount {
  no: string;
  name: string;
  type: string;
  bal: number;
}

export interface DebitCard {
  last4: string;
  exp: string;
  online: boolean;
  intl: boolean;
  limit: number;
  frozen: boolean;
}

export interface CreditCard {
  last4: string;
  exp: string;
  limit: number;
  balance: number;
  online: boolean;
  intl: boolean;
  frozen: boolean;
}

export interface Beneficiary {
  name: string;
  acct: string;
}

export interface PublicBankUser {
  id: string;
  first: string;
  last: string;
  email: string;
  phone: string;
  dob: string;
  status: 'active' | 'frozen';
  created: string;
  accounts: BankAccount[];
  card: DebitCard;
  creditCard: CreditCard;
  notify: {
    email: boolean;
    low: boolean;
  };
  bens: Beneficiary[];
  kyc: KycRecord;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  accounts: string[];
}

export interface BankTransaction {
  id: string;
  date: string;
  from: string;
  to: string;
  amt: number;
  desc: string;
  type: string;
  status: 'Completed' | 'Flagged' | 'Reversed';
  fb: number | null;
  tb: number | null;
}

export interface MoneyRequest {
  id: string;
  from: string;
  to: string;
  amt: number;
  note: string;
  status: 'pending' | 'paid' | 'declined';
  date: string;
}

export interface AuditEntry {
  t: string;
  actor: string;
  action: string;
  details: string;
}

export interface SupportMessage {
  name: string;
  email: string;
  topic: string;
  message: string;
  date: string;
  resolved?: boolean;
}

export interface StaffMember {
  email: string;
  role: string;
  perms: string[];
}

export interface BankSettings {
  bonus: number;
  max: number;
  daily: number;
  reg: boolean;
  maint: boolean;
  freeze: boolean;
  autoApproveKyc: boolean;
}

export interface CustomerSessionPayload {
  user: PublicBankUser;
  tx: BankTransaction[];
  reqs: MoneyRequest[];
  directory: DirectoryEntry[];
  settings: BankSettings;
}

export interface OwnerStatePayload {
  users: PublicBankUser[];
  tx: BankTransaction[];
  reqs: MoneyRequest[];
  audit: AuditEntry[];
  support: SupportMessage[];
  staff: StaffMember[];
  set: BankSettings;
}

export interface UserTxView {
  t: BankTransaction;
  type: 'Transfer' | 'Sent' | 'Deposit' | 'Received' | 'Card';
  sign: number;
  bal: number | null;
  desc: string;
}

export interface TxFilter {
  type: string;
  from_date: string;
  to_date: string;
  q: string;
}

export const PROTECTED_ROUTES = [
  'dashboard',
  'send-money',
  'transfer-own',
  'receive-money',
  'transactions',
  'cards',
  'kyc',
  'profile',
];

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const money = (n: number): string =>
  (n < 0 ? '-' : '') +
  '$' +
  Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

export const kycLabel = (status: KycStatus): string => {
  switch (status) {
    case 'verified':
      return 'Verified';
    case 'pending_review':
      return 'Pending Review';
    case 'rejected':
      return 'Rejected';
    default:
      return 'Unverified';
  }
};

export function nameFromDirectory(directory: DirectoryEntry[], acctNo: string): string {
  const found = directory.find(d => d.accounts.includes(acctNo));
  return found ? found.name : 'YourNextDoor Online Bank';
}

export function getUserTx(
  txList: BankTransaction[],
  directory: DirectoryEntry[],
  u: PublicBankUser,
  filter?: TxFilter
): UserTxView[] {
  const mine = new Set(u.accounts.map(a => a.no));
  let list: UserTxView[] = txList
    .filter(t => mine.has(t.from) || mine.has(t.to))
    .slice()
    .reverse()
    .map(t => {
      const f = mine.has(t.from);
      const o = mine.has(t.to);
      let type: UserTxView['type'];
      let sign: number;
      let bal: number | null;
      if (f && o) {
        type = 'Transfer';
        sign = 0;
        bal = null;
      } else if (f) {
        type = t.to === 'CARD_SYSTEM' ? 'Card' : 'Sent';
        sign = -1;
        bal = t.fb;
      } else {
        type = t.from === 'SYSTEM' ? 'Deposit' : 'Received';
        sign = 1;
        bal = t.tb;
      }
      const who =
        type === 'Sent'
          ? ' to ' + nameFromDirectory(directory, t.to)
          : type === 'Received'
          ? ' from ' + nameFromDirectory(directory, t.from)
          : '';
      return {
        t,
        type,
        sign,
        bal,
        desc: t.desc + (t.to === 'SYSTEM' || t.to === 'CARD_SYSTEM' ? '' : who),
      };
    });

  if (filter) {
    const q = (filter.q || '').toLowerCase();
    list = list.filter(
      v =>
        (!filter.type || filter.type === 'all' || v.type.toLowerCase() === filter.type) &&
        (!filter.from_date || v.t.date.slice(0, 10) >= filter.from_date) &&
        (!filter.to_date || v.t.date.slice(0, 10) <= filter.to_date) &&
        (!q || (v.desc + v.t.id).toLowerCase().includes(q))
    );
  }
  return list;
}
