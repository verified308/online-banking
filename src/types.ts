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
  emailVerified?: boolean;
  emailVerifiedAt?: string;
  verifiedEmail?: string;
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
  issued?: boolean;
  last4: string;
  exp: string;
  holderName?: string;
  linkedAccount?: string;
  registeredAt?: string;
  online: boolean;
  intl: boolean;
  limit: number;
  frozen: boolean;
}

export interface CreditCard {
  issued?: boolean;
  last4: string;
  exp: string;
  holderName?: string;
  tier?: 'Standard Blue' | 'Platinum Blue';
  registeredAt?: string;
  limit: number;
  balance: number;
  online: boolean;
  intl: boolean;
  frozen: boolean;
}

export type CryptoSymbol = 'BTC' | 'ETH' | 'USDC' | 'SOL' | 'LTC' | 'XRP';

export interface CryptoAssetInfo {
  symbol: CryptoSymbol;
  name: string;
  priceUsd: number;
  network: string;
  change24h: number;
}

export const CRYPTO_ASSETS: CryptoAssetInfo[] = [
  { symbol: 'BTC', name: 'Bitcoin', priceUsd: 94250.0, network: 'Bitcoin Mainnet', change24h: 2.4 },
  { symbol: 'ETH', name: 'Ethereum', priceUsd: 3420.5, network: 'Ethereum ERC-20', change24h: 1.8 },
  { symbol: 'USDC', name: 'USD Coin', priceUsd: 1.0, network: 'Multi-Chain USD Stablecoin', change24h: 0.0 },
  { symbol: 'SOL', name: 'Solana', priceUsd: 214.8, network: 'Solana Mainnet', change24h: 4.1 },
  { symbol: 'LTC', name: 'Litecoin', priceUsd: 112.4, network: 'Litecoin Network', change24h: -0.7 },
  { symbol: 'XRP', name: 'XRP Ledger', priceUsd: 2.35, network: 'XRPL', change24h: 3.2 },
];

export interface UsBankDirectoryItem {
  id: string;
  name: string;
  routing: string;
  cityState: string;
  category: 'Regional Bank' | 'Community Bank' | 'Credit Union' | 'Online Minor Bank';
}

export const US_MINOR_BANKS: UsBankDirectoryItem[] = [
  { id: 'ally', name: 'Ally Community Online Bank', routing: '124003116', cityState: 'Sandy, UT', category: 'Online Minor Bank' },
  { id: 'axos', name: 'Axos Regional Bank', routing: '122287251', cityState: 'San Diego, CA', category: 'Online Minor Bank' },
  { id: 'ewb', name: 'East West Regional Bank', routing: '322070381', cityState: 'Pasadena, CA', category: 'Regional Bank' },
  { id: 'bok', name: 'BOK Financial / Bank of Oklahoma', routing: '103900036', cityState: 'Tulsa, OK', category: 'Regional Bank' },
  { id: 'frost', name: 'Frost Community Bank', routing: '114000093', cityState: 'San Antonio, TX', category: 'Regional Bank' },
  { id: 'fhn', name: 'First Horizon Regional Bank', routing: '084000026', cityState: 'Memphis, TN', category: 'Regional Bank' },
  { id: 'onb', name: 'Old National Community Bank', routing: '086300012', cityState: 'Evansville, IN', category: 'Community Bank' },
  { id: 'umpqua', name: 'Umpqua Regional Bank', routing: '123205054', cityState: 'Portland, OR', category: 'Regional Bank' },
  { id: 'arvest', name: 'Arvest Community Bank', routing: '082900872', cityState: 'Bentonville, AR', category: 'Community Bank' },
  { id: 'banner', name: 'Banner Community Bank', routing: '323371076', cityState: 'Walla Walla, WA', category: 'Community Bank' },
  { id: 'pinnacle', name: 'Pinnacle Financial Partners', routing: '064008637', cityState: 'Nashville, TN', category: 'Regional Bank' },
  { id: 'webster', name: 'Webster Regional Bank', routing: '211170101', cityState: 'Stamford, CT', category: 'Regional Bank' },
  { id: 'glacier', name: 'Glacier Community Bank', routing: '092901683', cityState: 'Kalispell, MT', category: 'Community Bank' },
  { id: 'simmons', name: 'Simmons Community Bank', routing: '082900432', cityState: 'Pine Bluff, AR', category: 'Community Bank' },
  { id: 'alliant', name: 'Alliant Credit Union', routing: '271081528', cityState: 'Chicago, IL', category: 'Credit Union' },
];

export interface LinkedUsBank {
  id: string;
  bankName: string;
  routingNumber: string;
  accountLast4: string;
  accountType: 'checking' | 'savings';
  holderName: string;
  cityState: string;
  linkedAt: string;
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
  emailVerified?: boolean;
  emailVerifiedAt?: string;
  phone: string;
  dob: string;
  status: 'active' | 'frozen';
  created: string;
  accounts: BankAccount[];
  card: DebitCard;
  creditCard: CreditCard;
  cryptoWallets?: Partial<Record<CryptoSymbol, number>>;
  linkedUsBanks?: LinkedUsBank[];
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

export interface TransactionStatusUpdate {
  timestamp: string;
  status: string;
  stage: string;
  actor: string;
  note: string;
}

export interface BankTransaction {
  id: string;
  date: string;
  from: string;
  to: string;
  amt: number;
  desc: string;
  type: string;
  status: 'Completed' | 'Flagged' | 'Reversed' | 'Rejected';
  fb: number | null;
  tb: number | null;
  rejectionReason?: string;
  internalChannel?: string;
  initiatedBy?: string;
  statusHistory?: TransactionStatusUpdate[];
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
  type: 'Transfer' | 'Sent' | 'Deposit' | 'Received' | 'Card' | 'Debit' | 'Crypto' | 'ACH';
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
  'crypto',
  'us-banks',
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
  return found ? found.name : 'Chase Online Premium Banking';
}

export function getUserTx(
  txList: BankTransaction[],
  directory: DirectoryEntry[],
  u: PublicBankUser,
  filter?: TxFilter
): UserTxView[] {
  const mine = new Set(u.accounts.map(a => a.no));
  const ccTag = 'CC_' + u.id;
  const cryptoTag = 'CRYPTO_' + u.id;
  let list: UserTxView[] = txList
    .filter(
      t =>
        mine.has(t.from) ||
        mine.has(t.to) ||
        t.from === ccTag ||
        t.from === cryptoTag ||
        t.to === cryptoTag
    )
    .slice()
    .reverse()
    .map(t => {
      const f = mine.has(t.from);
      const o = mine.has(t.to);
      const isCc = t.from === ccTag;
      const isCryptoExt = t.from === cryptoTag || t.to === cryptoTag;
      let type: UserTxView['type'];
      let sign: number;
      let bal: number | null;
      if (t.status === 'Rejected') {
        type =
          t.from === 'CC_' + u.id || t.to === 'CARD_SYSTEM'
            ? 'Card'
            : t.from === cryptoTag || t.to === cryptoTag || t.to === 'CRYPTO_DESK'
            ? 'Crypto'
            : t.to === 'ACH_US_BANK'
            ? 'ACH'
            : f && o
            ? 'Transfer'
            : 'Sent';
        sign = 0;
        bal = null;
      } else if (isCc) {
        type = 'Card';
        sign = -1;
        bal = null;
      } else if (isCryptoExt && !f && !o) {
        type = 'Crypto';
        sign = 0;
        bal = null;
      } else if (f && o) {
        type = 'Transfer';
        sign = 0;
        bal = null;
      } else if (f) {
        type =
          t.to === 'CARD_SYSTEM'
            ? 'Card'
            : t.to === 'CRYPTO_DESK'
            ? 'Crypto'
            : t.to === 'ACH_US_BANK'
            ? 'ACH'
            : t.to === 'SYSTEM'
            ? 'Debit'
            : 'Sent';
        sign = -1;
        bal = t.fb;
      } else {
        type =
          t.from === 'CRYPTO_DESK'
            ? 'Crypto'
            : t.from === 'SYSTEM'
            ? 'Deposit'
            : 'Received';
        sign = 1;
        bal = t.tb;
      }
      const skipWho =
        isCc ||
        isCryptoExt ||
        t.to === 'SYSTEM' ||
        t.from === 'SYSTEM' ||
        t.to === 'CARD_SYSTEM' ||
        t.to === 'CRYPTO_DESK' ||
        t.from === 'CRYPTO_DESK' ||
        t.to === 'ACH_US_BANK';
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
        desc: t.desc + (skipWho ? '' : who),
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
