import React, { useEffect, useState } from 'react';
import {
  BankTransaction,
  KycStatus,
  OwnerStatePayload,
  PublicBankUser,
  TransactionStatusUpdate,
  cap,
  kycLabel,
  money,
  r2,
} from '../types';
import { PasswordInput } from './PasswordInput';
import {
  EmailServiceStatusResponse,
  fetchOwnerEmailStatus,
  ownerSendKycEmailCode,
  ownerVerifyKycEmailCode,
  testOwnerEmailConnection,
} from '../services/emailVerificationClient';
import {
  ServerEndpointStatus,
  apiRequestJson,
  fetchOwnerEndpointDiagnostics,
  pingServerHealth,
} from '../services/apiClient';

export type OwnerTab =
  | 'overview'
  | 'kyc'
  | 'users'
  | 'funds'
  | 'transactions'
  | 'transaction-logs'
  | 'support'
  | 'settings'
  | 'admins'
  | 'audit';

interface OwnerPanelProps {
  ownerState: OwnerStatePayload;
  ownerToken: string;
  activeTab: OwnerTab;
  setActiveTab: (tab: OwnerTab) => void;
  onOwnerStateUpdate: (next: OwnerStatePayload) => void;
  onRefreshOwner: () => Promise<void>;
  toast: (msg: string, type?: 'ok' | 'err' | 'warn', ms?: number) => void;
  showAlert: (message: string) => Promise<void>;
  showConfirm: (message: string) => Promise<boolean>;
  showPrompt: (message: string, inputType?: 'text' | 'password') => Promise<string | null>;
  onOwnerLogout: () => void;
}

export const OwnerPanel: React.FC<OwnerPanelProps> = ({
  ownerState,
  ownerToken,
  activeTab,
  setActiveTab,
  onOwnerStateUpdate,
  onRefreshOwner,
  toast,
  showAlert,
  showConfirm,
  showPrompt,
  onOwnerLogout,
}) => {
  const [userSearch, setUserSearch] = useState('');
  const [kycFilter, setKycFilter] = useState<'all' | KycStatus>('all');
  const [txSearch, setTxSearch] = useState('');
  const [txLogSearch, setTxLogSearch] = useState('');
  const [txLogStatusFilter, setTxLogStatusFilter] = useState<
    'all' | 'Completed' | 'Flagged' | 'Reversed' | 'Rejected'
  >('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [busy, setBusy] = useState(false);

  const [selectedAcct, setSelectedAcct] = useState(
    () => ownerState.users[0]?.accounts[0]?.no || ''
  );
  const [creditCardUserId, setCreditCardUserId] = useState(
    () => ownerState.users[0]?.id || ''
  );

  const [setBonus, setSetBonus] = useState(String(ownerState.set.bonus));
  const [setMax, setSetMax] = useState(String(ownerState.set.max));
  const [setDaily, setSetDaily] = useState(String(ownerState.set.daily));
  const [setReg, setSetReg] = useState(ownerState.set.reg);
  const [setMaint, setSetMaint] = useState(ownerState.set.maint);
  const [setFreeze, setSetFreeze] = useState(ownerState.set.freeze);
  const [setAutoKyc, setSetAutoKyc] = useState(ownerState.set.autoApproveKyc);

  const [emailStatus, setEmailStatus] = useState<EmailServiceStatusResponse | null>(null);
  const [emailStatusLoading, setEmailStatusLoading] = useState(false);
  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [emailTestBusy, setEmailTestBusy] = useState(false);
  const [emailTestFeedback, setEmailTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [endpointInfo, setEndpointInfo] = useState<ServerEndpointStatus | null>(null);
  const [endpointLoading, setEndpointLoading] = useState(false);
  const [endpointPingResult, setEndpointPingResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [kycTargetUserId, setKycTargetUserId] = useState(
    () => ownerState.users[0]?.id || 'custom'
  );
  const [kycClientEmail, setKycClientEmail] = useState(
    () => ownerState.users[0]?.email || ''
  );
  const [kycClientName, setKycClientName] = useState(() =>
    ownerState.users[0] ? `${ownerState.users[0].first} ${ownerState.users[0].last}` : ''
  );
  const [kycClientDocType, setKycClientDocType] = useState('Identity Verification (KYC)');
  const [kycClientCode, setKycClientCode] = useState('');
  const [kycEmailBusy, setKycEmailBusy] = useState(false);
  const [kycEmailResult, setKycEmailResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const allAccts = ownerState.users.flatMap(u => u.accounts.map(a => ({ a, u })));

  useEffect(() => {
    setSetBonus(String(ownerState.set.bonus));
    setSetMax(String(ownerState.set.max));
    setSetDaily(String(ownerState.set.daily));
    setSetReg(ownerState.set.reg);
    setSetMaint(ownerState.set.maint);
    setSetFreeze(ownerState.set.freeze);
    setSetAutoKyc(ownerState.set.autoApproveKyc);
  }, [ownerState.set]);

  useEffect(() => {
    if (!selectedAcct || !allAccts.some(x => x.a.no === selectedAcct)) {
      setSelectedAcct(allAccts[0]?.a.no || '');
    }
    if (!creditCardUserId || !ownerState.users.some(u => u.id === creditCardUserId)) {
      setCreditCardUserId(ownerState.users[0]?.id || '');
    }
  }, [ownerState.users, allAccts, selectedAcct, creditCardUserId]);

  const loadEmailDiagnostics = async () => {
    setEmailStatusLoading(true);
    try {
      const status = await fetchOwnerEmailStatus(ownerToken);
      setEmailStatus(status);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to check email service status.', 'err');
    } finally {
      setEmailStatusLoading(false);
    }
  };

  const loadEndpointDiagnostics = async () => {
    setEndpointLoading(true);
    try {
      const info = await fetchOwnerEndpointDiagnostics(ownerToken);
      setEndpointInfo(info);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to check server endpoint.', 'err');
    } finally {
      setEndpointLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'settings') {
      loadEmailDiagnostics();
      loadEndpointDiagnostics();
    }
  }, [activeTab, ownerToken]);

  const ownerApi = async <T = OwnerStatePayload>(
    url: string,
    method: 'POST' | 'DELETE' = 'POST',
    body?: unknown
  ): Promise<T> => {
    const { ok, data } = await apiRequestJson<T & { error?: string }>(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!ok) {
      throw new Error(data?.error || 'Owner action failed.');
    }
    return data as T;
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const pendingKycCount = ownerState.users.filter(u => u.kyc.status === 'pending_review').length;
  const verifiedKycCount = ownerState.users.filter(u => u.kyc.status === 'verified').length;
  const openSupportCount = ownerState.support.filter(s => !s.resolved).length;

  const filteredUsers = ownerState.users.filter(u => {
    const q = userSearch.trim().toLowerCase();
    return (
      !q ||
      (u.first + ' ' + u.last + u.email + u.accounts.map(a => a.no).join(' '))
        .toLowerCase()
        .includes(q)
    );
  });

  const kycUsers = ownerState.users.filter(
    u => kycFilter === 'all' || u.kyc.status === kycFilter
  );

  const filteredTx = ownerState.tx
    .slice(-200)
    .reverse()
    .filter(t => {
      const q = txSearch.trim().toLowerCase();
      return !q || `${t.id} ${t.from} ${t.to} ${t.desc} ${t.status}`.toLowerCase().includes(q);
    });

  const getTxStatusHistory = (t: BankTransaction): TransactionStatusUpdate[] => {
    if (Array.isArray(t.statusHistory) && t.statusHistory.length > 0) {
      return t.statusHistory;
    }
    const fallback: TransactionStatusUpdate[] = [
      {
        timestamp: t.date,
        status: 'Initiated',
        stage: 'Intake',
        actor: t.initiatedBy || 'Ledger',
        note: `${t.type} recorded for ${money(t.amt)} (${t.from} -> ${t.to}).`,
      },
      {
        timestamp: t.date,
        status: t.status,
        stage: t.status === 'Rejected' ? 'Disposition' : 'Settlement',
        actor: 'Ledger Engine',
        note:
          t.rejectionReason ||
          (t.status === 'Reversed'
            ? 'Transaction marked as Reversed in ledger.'
            : t.status === 'Flagged'
            ? 'Transaction flagged in ledger for review.'
            : 'Transaction settled in ledger.'),
      },
    ];
    return fallback;
  };

  const completedTxCount = ownerState.tx.filter(t => t.status === 'Completed').length;
  const flaggedTxCount = ownerState.tx.filter(t => t.status === 'Flagged').length;
  const reversedTxCount = ownerState.tx.filter(t => t.status === 'Reversed').length;
  const rejectedTxCount = ownerState.tx.filter(t => t.status === 'Rejected').length;

  const filteredTxLogs = ownerState.tx
    .slice()
    .reverse()
    .filter(t => {
      if (txLogStatusFilter !== 'all' && t.status !== txLogStatusFilter) return false;
      const q = txLogSearch.trim().toLowerCase();
      if (!q) return true;
      const historyText = getTxStatusHistory(t)
        .map(h => `${h.status} ${h.stage} ${h.actor} ${h.note}`)
        .join(' ');
      return `${t.id} ${t.from} ${t.to} ${t.desc} ${t.type} ${t.status} ${t.internalChannel || ''} ${
        t.initiatedBy || ''
      } ${t.rejectionReason || ''} ${historyText}`
        .toLowerCase()
        .includes(q);
    });

  const filteredAudit = ownerState.audit
    .slice()
    .reverse()
    .filter(a => {
      const q = auditSearch.trim().toLowerCase();
      return !q || `${a.actor} ${a.action} ${a.details}`.toLowerCase().includes(q);
    });

  const handleUserAction = async (targetUser: PublicBankUser, act: string) => {
    const nm = `${targetUser.first} ${targetUser.last}`;
    if (act === 'view') {
      await showAlert(
        `${nm}\nEmail: ${targetUser.email}\nPhone: ${targetUser.phone || '-'}\nDOB: ${
          targetUser.dob || '-'
        }\nAccount status: ${cap(targetUser.status)}\nKYC status: ${kycLabel(
          targetUser.kyc.status
        )}\nDebit card: ${
          targetUser.card.issued === false
            ? 'Not Registered'
            : `**** ${targetUser.card.last4} (${targetUser.card.frozen ? 'Frozen' : 'Active'})`
        }\nCredit card: ${
          targetUser.creditCard.issued === false
            ? 'Not Registered'
            : `**** ${targetUser.creditCard.last4} (${money(targetUser.creditCard.balance)} / ${money(
                targetUser.creditCard.limit
              )} limit · ${targetUser.creditCard.frozen ? 'Frozen' : 'Active'})`
        }\nJoined: ${targetUser.created.slice(0, 10)}\n\n` +
          targetUser.accounts.map(a => `${a.name} (${a.no}): ${money(a.bal)}`).join('\n')
      );
      return;
    }

    if (act === 'delete') {
      const ok = await showConfirm(`Delete ${nm} permanently?`);
      if (!ok) return;
    }

    setBusy(true);
    try {
      const res = await ownerApi<{ tempPassword?: string; ownerState: OwnerStatePayload }>(
        `/api/owner/users/${encodeURIComponent(targetUser.id)}/action`,
        'POST',
        { action: act }
      );
      onOwnerStateUpdate(res.ownerState);
      if (act === 'freeze' || act === 'unfreeze') {
        toast(`${nm} ${act === 'freeze' ? 'frozen' : 'unfrozen'}.`);
      } else if (act === 'reset_password' && res.tempPassword) {
        await showAlert(`Temporary password for ${nm}:\n${res.tempPassword}`);
      } else if (act === 'delete') {
        toast('User deleted.');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'User action failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>('/api/owner/users', 'POST', {
        first: d.first.trim(),
        last: d.last.trim(),
        email: d.email.trim(),
        password: d.password,
        pin: d.pin || '1234',
        account_type: d.account_type || 'checking',
      });
      onOwnerStateUpdate(next);
      f.reset();
      toast('Customer account created.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to create customer account.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleKycDecision = async (
    targetUser: PublicBankUser,
    decision: 'verified' | 'rejected' | 'unverified'
  ) => {
    const nm = `${targetUser.first} ${targetUser.last}`;
    let note = '';
    if (decision === 'rejected') {
      const reason = await showPrompt(`Enter rejection reason for ${nm}:`, 'text');
      if (reason === null) return;
      note = reason.trim() || 'Rejected by owner review.';
    } else if (decision === 'verified') {
      note = 'Approved by Owner Control review.';
    } else {
      note = 'KYC status reset by Owner.';
    }

    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>(
        `/api/owner/kyc/${encodeURIComponent(targetUser.id)}`,
        'POST',
        { decision, note }
      );
      onOwnerStateUpdate(next);
      toast(`${nm} KYC marked ${kycLabel(decision)}.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update KYC status.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectKycTarget = (val: string) => {
    setKycTargetUserId(val);
    setKycEmailResult(null);
    if (val === 'custom') {
      setKycClientEmail('');
      setKycClientName('');
      return;
    }
    const found = ownerState.users.find(u => u.id === val);
    if (found) {
      setKycClientEmail(found.email);
      setKycClientName(`${found.first} ${found.last}`);
      setKycClientDocType(found.kyc.docType || 'Identity Verification (KYC)');
    }
  };

  const handleOwnerSendKycCode = async (override?: {
    userId?: string;
    email: string;
    recipientName?: string;
    docType?: string;
  }) => {
    const email = (override?.email ?? kycClientEmail).trim().toLowerCase();
    const userId =
      override?.userId ?? (kycTargetUserId !== 'custom' ? kycTargetUserId : undefined);
    const recipientName = (override?.recipientName ?? kycClientName).trim();
    const docType = (override?.docType ?? kycClientDocType).trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast('Enter a valid user or client email address.', 'err');
      return;
    }

    setKycEmailBusy(true);
    setKycEmailResult(null);
    try {
      const res = await ownerSendKycEmailCode(
        { userId, email, recipientName, docType },
        ownerToken
      );
      if (res.ownerState) {
        onOwnerStateUpdate(res.ownerState as OwnerStatePayload);
      }
      const msg = res.message || `KYC verification code sent directly to ${email}.`;
      setKycEmailResult({ ok: true, message: msg });
      toast(msg, 'ok', 6500);
    } catch (err) {
      const typedErr = err as Error & { configured?: boolean };
      const msg = typedErr.message || 'Unable to send client KYC verification code.';
      setKycEmailResult({ ok: false, message: msg });
      toast(msg, typedErr.configured === false ? 'warn' : 'err', 7000);
    } finally {
      setKycEmailBusy(false);
    }
  };

  const handleOwnerVerifyKycCode = async () => {
    const email = kycClientEmail.trim().toLowerCase();
    const code = kycClientCode.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast('Enter the client email address first.', 'err');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      toast('Enter the 6-digit KYC code received by the client.', 'err');
      return;
    }

    setKycEmailBusy(true);
    setKycEmailResult(null);
    try {
      const res = await ownerVerifyKycEmailCode(
        {
          userId: kycTargetUserId !== 'custom' ? kycTargetUserId : undefined,
          email,
          code,
        },
        ownerToken
      );
      if (res.ownerState) {
        onOwnerStateUpdate(res.ownerState as OwnerStatePayload);
      }
      setKycClientCode('');
      const msg = `Confirmed 6-digit KYC verification code for ${email}.`;
      setKycEmailResult({ ok: true, message: msg });
      toast(msg, 'ok', 6000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify KYC code.';
      setKycEmailResult({ ok: false, message: msg });
      toast(msg, 'err');
    } finally {
      setKycEmailBusy(false);
    }
  };

  const handleOwnerFunds = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    const acctNo = (d.account || selectedAcct).trim();
    if (!acctNo) {
      toast('Select or enter a valid 10-digit account number.', 'err');
      return;
    }

    setBusy(true);
    try {
      const res = await ownerApi<{
        delta: number;
        accountNo: string;
        ownerState: OwnerStatePayload;
      }>('/api/owner/funds', 'POST', {
        account: acctNo,
        action: d.action,
        amount: d.amount,
        reason: d.reason.trim(),
        owner_password: d.owner_password,
      });
      onOwnerStateUpdate(res.ownerState);
      f.reset();
      toast(
        `${d.action === 'debit' ? 'Debited' : 'Credited'} ${money(Math.abs(res.delta))} on ${
          res.accountNo
        }.`
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to adjust funds.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerCreditCardLimit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    const targetId = d.user_id || creditCardUserId;
    const targetUser = ownerState.users.find(u => u.id === targetId);
    if (!targetUser) {
      toast('Select a customer account.', 'err');
      return;
    }

    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>('/api/owner/credit-limit', 'POST', {
        user_id: targetId,
        credit_limit: d.credit_limit,
      });
      onOwnerStateUpdate(next);
      toast(
        `Updated credit card limit for ${targetUser.first} ${targetUser.last} to ${money(
          r2(parseFloat(d.credit_limit) || 0)
        )}.`
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update credit limit.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerTxAction = async (
    txId: string,
    act: 'flag' | 'reverse' | 'log',
    note?: string
  ) => {
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>(
        `/api/owner/transactions/${encodeURIComponent(txId)}/action`,
        'POST',
        { action: act, ...(note ? { note } : {}) }
      );
      onOwnerStateUpdate(next);
      toast(
        act === 'flag'
          ? `Transaction ${txId} updated.`
          : act === 'reverse'
          ? `${txId} reversed.`
          : `Internal status note logged on ${txId}.`
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Transaction action failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddTxStatusNote = async (txId: string) => {
    const note = await showPrompt(
      `Enter an internal status update or audit note for ${txId}:`
    );
    if (!note || !note.trim()) return;
    await handleOwnerTxAction(txId, 'log', note.trim());
  };

  const handleToggleSupport = async (realIdx: number) => {
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>(
        `/api/owner/support/${realIdx}/toggle`,
        'POST',
        {}
      );
      onOwnerStateUpdate(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update ticket.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerSettings = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>('/api/owner/settings', 'POST', {
        bonus: Math.max(0, +setBonus || 0),
        max: Math.max(0, +setMax || 0),
        daily: Math.max(0, +setDaily || 0),
        reg: setReg,
        maint: setMaint,
        freeze: setFreeze,
        autoApproveKyc: setAutoKyc,
      });
      onOwnerStateUpdate(next);
      toast('Bank settings saved.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to save settings.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleTestEmailService = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEmailTestBusy(true);
    setEmailTestFeedback(null);
    try {
      const res = await testOwnerEmailConnection(ownerToken, testEmailRecipient.trim());
      setEmailTestFeedback({ ok: true, message: res.message });
      toast(res.message);
      await loadEmailDiagnostics();
      await onRefreshOwner();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Email connection test failed.';
      setEmailTestFeedback({ ok: false, message: msg });
      toast(msg, 'err', 7000);
    } finally {
      setEmailTestBusy(false);
    }
  };

  const handlePingServerEndpoint = async () => {
    setEndpointLoading(true);
    setEndpointPingResult(null);
    try {
      const ping = await pingServerHealth();
      await loadEndpointDiagnostics();
      const msg = `Server endpoint online (${ping.latencyMs}ms response time).`;
      setEndpointPingResult({ ok: true, message: msg });
      toast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach server endpoint.';
      setEndpointPingResult({ ok: false, message: msg });
      toast(msg, 'err', 6000);
    } finally {
      setEndpointLoading(false);
    }
  };

  const handleResetDb = async () => {
    const ok = await showConfirm(
      'Reset all customer accounts, KYC records, and transactions? Your Owner Control login will be preserved.'
    );
    if (!ok) return;
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>('/api/owner/reset', 'POST', {});
      onOwnerStateUpdate(next);
      toast('Bank ledger reset.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Reset failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOwnerStaff = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const fd = new FormData(f);
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>('/api/owner/staff', 'POST', {
        email: String(fd.get('email') || '').trim(),
        role: String(fd.get('role') || 'viewer'),
        perms: fd.getAll('permissions').map(String),
      });
      onOwnerStateUpdate(next);
      f.reset();
      toast('Staff member added.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to add staff member.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveStaff = async (idx: number) => {
    setBusy(true);
    try {
      const next = await ownerApi<OwnerStatePayload>(`/api/owner/staff/${idx}`, 'DELETE');
      onOwnerStateUpdate(next);
      toast('Staff member removed.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to remove staff member.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: OwnerTab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'kyc', label: `KYC Queue (${pendingKycCount})` },
    { id: 'users', label: `Users (${ownerState.users.length})` },
    { id: 'funds', label: 'Credit & Debit' },
    { id: 'transactions', label: 'Transactions' },
    { id: 'transaction-logs', label: `Transaction Logs (${ownerState.tx.length})` },
    { id: 'support', label: `Support (${openSupportCount})` },
    { id: 'settings', label: 'Settings' },
    { id: 'admins', label: 'Staff & Roles' },
    { id: 'audit', label: 'Audit Log' },
  ];

  return (
    <section id="owner-panel" className="page-card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
          flexWrap: 'wrap',
          marginBottom: '1.35rem',
        }}
      >
        <h2 style={{ margin: 0, borderBottom: 0, paddingBottom: 0 }}>Owner Control Panel</h2>
        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={busy}
            onClick={() => onRefreshOwner()}
          >
            Refresh Customers
          </button>
          <button type="button" className="btn-danger btn-sm" onClick={onOwnerLogout}>
            Owner Logout
          </button>
        </div>
      </div>

      <div className="segmented-bar" role="tablist" aria-label="Owner control sections">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? 'is-active' : ''}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <div>
          <div className="kpi-strip">
            <div className="kpi-cell">
              <div className="kpi-label">Registered Users</div>
              <div className="kpi-value">{ownerState.users.length}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Verified KYC</div>
              <div className="kpi-value">{verifiedKycCount}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Pending KYC Review</div>
              <div className="kpi-value">{pendingKycCount}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Total Account Balances</div>
              <div className="kpi-value">
                {money(r2(allAccts.reduce((s, x) => s + x.a.bal, 0)))}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Total Credit Card Balances</div>
              <div className="kpi-value">
                {money(r2(ownerState.users.reduce((s, u) => s + u.creditCard.balance, 0)))}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Active Accounts</div>
              <div className="kpi-value">
                {allAccts.filter(x => x.u.status === 'active').length}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Frozen Accounts</div>
              <div className="kpi-value">
                {allAccts.filter(x => x.u.status === 'frozen').length}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Transactions Today</div>
              <div className="kpi-value">
                {ownerState.tx.filter(t => t.date.startsWith(todayStr)).length}
              </div>
            </div>
          </div>

          <div className="notice-box">
            <strong>Controls summary:</strong>{' '}
            Registrations {ownerState.set.reg ? 'Open' : 'Closed'} · Maintenance Mode{' '}
            {ownerState.set.maint ? 'Enabled' : 'Off'} · Transfers{' '}
            {ownerState.set.freeze ? 'Frozen' : 'Active'} · AI KYC Auto-Approve{' '}
            {ownerState.set.autoApproveKyc ? 'Enabled' : 'Manual Review Required'}
          </div>
        </div>
      )}

      {activeTab === 'kyc' && (
        <div>
          <h3>Customer KYC Review Queue</h3>

          <div className="sub-panel" style={{ marginTop: 0, marginBottom: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.5rem' }}>
              Send KYC Verification Code to User or Client Email
            </h4>
            <p style={{ margin: '0 0 1rem', fontSize: '0.88rem', color: 'var(--muted)' }}>
              Dispatch a 6-digit HTML KYC verification email code directly to a registered
              customer&apos;s email or any external client email address.
            </p>
            <div className="form-grid" style={{ marginBottom: '0.75rem' }}>
              <div className="form-row">
                <label htmlFor="owner-kyc-target">Select customer or custom client</label>
                <select
                  id="owner-kyc-target"
                  value={kycTargetUserId}
                  onChange={e => handleSelectKycTarget(e.target.value)}
                >
                  {ownerState.users.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.first} {u.last} ({u.email})
                    </option>
                  ))}
                  <option value="custom">Custom / External Client Email</option>
                </select>
              </div>
              <div className="form-row">
                <label htmlFor="owner-kyc-client-email">Client email address</label>
                <input
                  id="owner-kyc-client-email"
                  type="email"
                  placeholder="client@example.com"
                  value={kycClientEmail}
                  onChange={e => setKycClientEmail(e.target.value)}
                />
              </div>
              <div className="form-row">
                <label htmlFor="owner-kyc-client-name">Client full name</label>
                <input
                  id="owner-kyc-client-name"
                  type="text"
                  placeholder="Full name for email greeting"
                  value={kycClientName}
                  onChange={e => setKycClientName(e.target.value)}
                />
              </div>
              <div className="form-row">
                <label htmlFor="owner-kyc-doc-scope">KYC verification scope</label>
                <input
                  id="owner-kyc-doc-scope"
                  type="text"
                  value={kycClientDocType}
                  onChange={e => setKycClientDocType(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.75rem',
                alignItems: 'flex-end',
              }}
            >
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={kycEmailBusy || !kycClientEmail.trim()}
                onClick={() => handleOwnerSendKycCode()}
              >
                {kycEmailBusy ? 'Sending KYC Code...' : 'Send KYC Code to Email'}
              </button>

              <div className="inline-action-row" style={{ flex: '1 1 260px', maxWidth: '340px' }}>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Confirm client 6-digit code"
                  value={kycClientCode}
                  onChange={e => setKycClientCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={kycEmailBusy || kycClientCode.length !== 6}
                  onClick={handleOwnerVerifyKycCode}
                >
                  Verify Code
                </button>
              </div>
            </div>

            {kycEmailResult && (
              <div
                className="notice-box"
                style={{
                  marginTop: '0.9rem',
                  marginBottom: 0,
                  borderColor: kycEmailResult.ok ? 'var(--green)' : 'var(--amber)',
                }}
              >
                {kycEmailResult.message}
              </div>
            )}
          </div>

          <div className="filter-tabs">
            {(['all', 'pending_review', 'verified', 'rejected', 'unverified'] as const).map(st => (
              <button
                key={st}
                type="button"
                className={kycFilter === st ? 'is-active' : ''}
                onClick={() => setKycFilter(st)}
              >
                {st === 'all' ? 'All' : kycLabel(st)}
              </button>
            ))}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Document</th>
                  <th>KYC Status</th>
                  <th>AI Assessment</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {kycUsers.length ? (
                  kycUsers.map(u => {
                    const tone =
                      u.kyc.status === 'verified'
                        ? 'status-ok'
                        : u.kyc.status === 'pending_review'
                        ? 'status-warn'
                        : u.kyc.status === 'rejected'
                        ? 'status-err'
                        : 'status-muted';
                    return (
                      <tr key={u.id}>
                        <td>
                          <strong>
                            {u.first} {u.last}
                          </strong>
                          <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                            {u.email}
                          </div>
                          <div style={{ fontSize: '0.78rem', marginTop: '0.2rem' }}>
                            KYC Email:{' '}
                            <span className={u.kyc.emailVerified ? 'status-ok' : 'status-warn'}>
                              {u.kyc.emailVerified ? 'Verified' : 'Unverified'}
                            </span>
                          </div>
                        </td>
                        <td>
                          {u.kyc.docType}
                          <div
                            className="font-mono-num"
                            style={{ fontSize: '0.82rem', color: 'var(--muted)' }}
                          >
                            {u.kyc.docNumber || 'Not submitted'}
                          </div>
                        </td>
                        <td>
                          <span className={`status-text ${tone}`}>{kycLabel(u.kyc.status)}</span>
                        </td>
                        <td style={{ maxWidth: '300px' }}>
                          {u.kyc.aiReport ? (
                            <div style={{ fontSize: '0.84rem' }}>
                              <strong>
                                {u.kyc.aiReport.recommendedDecision} ·{' '}
                                {u.kyc.aiReport.faceMatchConfidence}% match
                              </strong>
                              <div style={{ color: 'var(--muted)' }}>{u.kyc.aiReport.summary}</div>
                            </div>
                          ) : (
                            <span className="status-muted">No AI report yet</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              disabled={busy || kycEmailBusy}
                              onClick={() => {
                                setKycTargetUserId(u.id);
                                setKycClientEmail(u.email);
                                setKycClientName(`${u.first} ${u.last}`);
                                handleOwnerSendKycCode({
                                  userId: u.id,
                                  email: u.email,
                                  recipientName: `${u.first} ${u.last}`,
                                  docType: u.kyc.docType || 'Identity Verification (KYC)',
                                });
                              }}
                            >
                              Send KYC Code
                            </button>
                            <button
                              type="button"
                              className="btn-primary btn-sm"
                              disabled={busy}
                              onClick={() => handleKycDecision(u, 'verified')}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn-danger btn-sm"
                              disabled={busy}
                              onClick={() => handleKycDecision(u, 'rejected')}
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => handleKycDecision(u, 'unverified')}
                            >
                              Reset
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="empty-cell">
                      No users match the selected KYC filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'users' && (
        <div>
          <h3>Manage Users</h3>
          <div className="form-row" style={{ maxWidth: '420px' }}>
            <label htmlFor="owner-user-search">Search users</label>
            <input
              id="owner-user-search"
              type="search"
              placeholder="Name, email, or account number..."
              value={userSearch}
              onChange={e => setUserSearch(e.target.value)}
            />
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Email</th>
                  <th>Checking</th>
                  <th>Balance</th>
                  <th>KYC</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.length ? (
                  filteredUsers.map(u => (
                    <tr key={u.id}>
                      <td>
                        {u.first} {u.last}
                      </td>
                      <td>{u.email}</td>
                      <td className="font-mono-num">{u.accounts[0]?.no}</td>
                      <td className="num-cell">
                        {money(r2(u.accounts.reduce((s, a) => s + a.bal, 0)))}
                      </td>
                      <td>
                        <span
                          className={`status-text ${
                            u.kyc.status === 'verified'
                              ? 'status-ok'
                              : u.kyc.status === 'pending_review'
                              ? 'status-warn'
                              : u.kyc.status === 'rejected'
                              ? 'status-err'
                              : 'status-muted'
                          }`}
                        >
                          {kycLabel(u.kyc.status)}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`status-text ${
                            u.status === 'frozen' ? 'status-err' : 'status-ok'
                          }`}
                        >
                          {cap(u.status)}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => handleUserAction(u, 'view')}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            className={
                              u.status === 'frozen' ? 'btn-secondary btn-sm' : 'btn-danger btn-sm'
                            }
                            disabled={busy}
                            onClick={() =>
                              handleUserAction(u, u.status === 'frozen' ? 'unfreeze' : 'freeze')
                            }
                          >
                            {u.status === 'frozen' ? 'Unfreeze' : 'Freeze'}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            disabled={busy}
                            onClick={() => handleUserAction(u, 'reset_password')}
                          >
                            Reset PW
                          </button>
                          <button
                            type="button"
                            className="btn-danger btn-sm"
                            disabled={busy}
                            onClick={() => handleUserAction(u, 'delete')}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="empty-cell">
                      No users registered yet. Any visitor who opens an account appears here
                      automatically.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleCreateUser}>
            <fieldset>
              <legend>Create Customer Account</legend>
              <div className="form-grid">
                <div className="form-row">
                  <label htmlFor="cu-first">First name</label>
                  <input id="cu-first" name="first" required />
                </div>
                <div className="form-row">
                  <label htmlFor="cu-last">Last name</label>
                  <input id="cu-last" name="last" required />
                </div>
                <div className="form-row">
                  <label htmlFor="cu-email">Email</label>
                  <input id="cu-email" name="email" type="email" required />
                </div>
                <div className="form-row">
                  <label htmlFor="cu-type">Primary account type</label>
                  <select id="cu-type" name="account_type" defaultValue="checking">
                    <option value="checking">Checking</option>
                    <option value="savings">Savings</option>
                  </select>
                </div>
                <div className="form-row">
                  <label htmlFor="cu-pass">Temporary password (8+ chars)</label>
                  <PasswordInput id="cu-pass" name="password" minLength={8} required />
                </div>
                <div className="form-row">
                  <label htmlFor="cu-pin">4-digit PIN</label>
                  <input
                    id="cu-pin"
                    name="pin"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    defaultValue="1234"
                    required
                  />
                </div>
              </div>
              <button type="submit" disabled={busy}>
                Create Customer Account
              </button>
            </fieldset>
          </form>
        </div>
      )}

      {activeTab === 'funds' && (
        <div>
          <h3>Credit &amp; Debit User Accounts</h3>
          <div className="notice-box">
            Only Owner Control can credit or debit simulated money on customer accounts. Every user
            who opens an account on Chase Online Premium Banking appears in the selector below.
          </div>

          {allAccts.length === 0 ? (
            <div className="notice-box">
              <strong>No customer accounts yet.</strong> Once a visitor signs up (or you create a
              customer under the Users tab), their checking and savings accounts will appear here so
              you can credit or debit simulated funds.
            </div>
          ) : (
            <>
              <form onSubmit={handleOwnerFunds}>
                <fieldset>
                  <legend>Credit / Debit Customer Account</legend>
                  <div className="form-grid">
                    <div className="form-row">
                      <label htmlFor="of-select-account">Select customer account</label>
                      <select
                        id="of-select-account"
                        value={selectedAcct}
                        onChange={e => setSelectedAcct(e.target.value)}
                      >
                        {allAccts.map(({ a, u }) => (
                          <option key={a.no} value={a.no}>
                            {u.first} {u.last} — {a.name} ({a.no}) · {money(a.bal)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-row">
                      <label htmlFor="of-account">Or enter 10-digit account number</label>
                      <input
                        type="text"
                        id="of-account"
                        name="account"
                        value={selectedAcct}
                        onChange={e => setSelectedAcct(e.target.value)}
                        required
                        inputMode="numeric"
                        pattern="[0-9]{10}"
                        maxLength={10}
                      />
                    </div>
                    <div className="form-row">
                      <label htmlFor="of-action">Action</label>
                      <select id="of-action" name="action" required>
                        <option value="credit">Credit (add simulated money)</option>
                        <option value="debit">Debit (deduct simulated money)</option>
                        <option value="set">Set exact balance</option>
                      </select>
                    </div>
                    <div className="form-row">
                      <label htmlFor="of-amount">Amount (USD)</label>
                      <input type="number" id="of-amount" name="amount" required min="0" step="0.01" />
                    </div>
                    <div className="form-row">
                      <label htmlFor="of-reason">Reason (recorded in audit log)</label>
                      <input
                        type="text"
                        id="of-reason"
                        name="reason"
                        required
                        placeholder="e.g. Owner funding credit"
                      />
                    </div>
                    <div className="form-row">
                      <label htmlFor="of-pass">Confirm owner password</label>
                      <PasswordInput
                        id="of-pass"
                        name="owner_password"
                        required
                        autoComplete="current-password"
                      />
                    </div>
                  </div>
                  <button type="submit" disabled={busy}>
                    Apply Credit / Debit
                  </button>
                </fieldset>
              </form>

              <form onSubmit={handleOwnerCreditCardLimit}>
                <fieldset>
                  <legend>Adjust Customer Credit Card Limit</legend>
                  <div className="form-grid">
                    <div className="form-row">
                      <label htmlFor="cc-user">Customer</label>
                      <select
                        id="cc-user"
                        name="user_id"
                        value={creditCardUserId}
                        onChange={e => setCreditCardUserId(e.target.value)}
                      >
                        {ownerState.users.map(u => (
                          <option key={u.id} value={u.id}>
                            {u.first} {u.last}{' '}
                            {u.creditCard.issued === false
                              ? '(Credit card not registered)'
                              : `(**** ${u.creditCard.last4} · Limit ${money(u.creditCard.limit)})`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-row">
                      <label htmlFor="cc-limit">New Credit Card Limit (USD)</label>
                      <input
                        id="cc-limit"
                        name="credit_limit"
                        type="number"
                        min="0"
                        step="100"
                        defaultValue="2500"
                        required
                      />
                    </div>
                  </div>
                  <button type="submit" disabled={busy}>
                    Update Credit Limit
                  </button>
                </fieldset>
              </form>
            </>
          )}
        </div>
      )}

      {activeTab === 'transactions' && (
        <div>
          <h3>All System Transactions</h3>
          <div className="form-row" style={{ maxWidth: '420px' }}>
            <label htmlFor="owner-tx-search">Filter transactions</label>
            <input
              id="owner-tx-search"
              type="search"
              placeholder="Reference, account, description..."
              value={txSearch}
              onChange={e => setTxSearch(e.target.value)}
            />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredTx.length ? (
                  filteredTx.map(t => (
                    <tr key={t.id}>
                      <td className="font-mono-num">{t.date.slice(0, 10)}</td>
                      <td className="font-mono-num">{t.id}</td>
                      <td className="font-mono-num">{t.from}</td>
                      <td className="font-mono-num">{t.to}</td>
                      <td className="num-cell">{money(t.amt)}</td>
                      <td>
                        <span
                          className={`status-text ${
                            t.status === 'Flagged' || t.status === 'Rejected'
                              ? 'status-err'
                              : t.status === 'Reversed'
                              ? 'status-warn'
                              : 'status-ok'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                          {t.status !== 'Rejected' && (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => handleOwnerTxAction(t.id, 'flag')}
                            >
                              {t.status === 'Flagged' ? 'Unflag' : 'Flag'}
                            </button>
                          )}
                          {t.status !== 'Reversed' &&
                            t.status !== 'Rejected' &&
                            t.type !== 'Reversal' && (
                              <button
                                type="button"
                                className="btn-danger btn-sm"
                                disabled={busy}
                                onClick={() => handleOwnerTxAction(t.id, 'reverse')}
                              >
                                Reverse
                              </button>
                            )}
                          {t.status === 'Rejected' && (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() => {
                                setTxLogSearch(t.id);
                                setTxLogStatusFilter('Rejected');
                                setActiveTab('transaction-logs');
                              }}
                            >
                              View Rejection
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="empty-cell">
                      No transactions match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'transaction-logs' && (
        <div>
          <h3>Transaction Logs &amp; Rejection Audit</h3>
          <p style={{ marginTop: 0, color: 'var(--muted)', fontSize: '0.92rem' }}>
            Complete internal lifecycle logs for every ledger transaction and rejected attempt,
            including validation stages, internal status updates, and rejection reasons.
          </p>

          <div className="kpi-strip">
            <div className="kpi-cell">
              <div className="kpi-label">Total Ledger Entries</div>
              <div className="kpi-value">{ownerState.tx.length}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Completed</div>
              <div className="kpi-value">{completedTxCount}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Flagged</div>
              <div className="kpi-value">{flaggedTxCount}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Reversed</div>
              <div className="kpi-value">{reversedTxCount}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Rejected Attempts</div>
              <div className="kpi-value">{rejectedTxCount}</div>
            </div>
          </div>

          <div className="filter-tabs" role="tablist" aria-label="Filter transaction logs by status">
            {(['all', 'Completed', 'Flagged', 'Reversed', 'Rejected'] as const).map(status => (
              <button
                key={status}
                type="button"
                className={txLogStatusFilter === status ? 'is-active' : ''}
                onClick={() => setTxLogStatusFilter(status)}
              >
                {status === 'all' ? 'All Logs' : status}
              </button>
            ))}
          </div>

          <div className="form-row" style={{ maxWidth: '480px', marginBottom: '1.1rem' }}>
            <label htmlFor="owner-tx-logs-search">Search transaction logs</label>
            <input
              id="owner-tx-logs-search"
              type="search"
              placeholder="TXN ID, account, actor, rejection reason, status note..."
              value={txLogSearch}
              onChange={e => setTxLogSearch(e.target.value)}
            />
          </div>

          {filteredTxLogs.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {filteredTxLogs.slice(0, 150).map(t => {
                const history = getTxStatusHistory(t);
                const statusClass =
                  t.status === 'Flagged' || t.status === 'Rejected'
                    ? 'status-err'
                    : t.status === 'Reversed'
                    ? 'status-warn'
                    : 'status-ok';
                return (
                  <div
                    key={t.id}
                    className="sub-panel"
                    style={{
                      marginTop: 0,
                      borderColor:
                        t.status === 'Rejected' || t.status === 'Flagged'
                          ? 'var(--danger)'
                          : undefined,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '0.85rem',
                        flexWrap: 'wrap',
                        marginBottom: '0.65rem',
                      }}
                    >
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.6rem',
                            flexWrap: 'wrap',
                          }}
                        >
                          <strong className="font-mono-num">{t.id}</strong>
                          <span className={`status-text ${statusClass}`}>{t.status}</span>
                          <span style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                            {t.internalChannel || t.type} · Initiated by{' '}
                            {t.initiatedBy || 'Ledger'}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.88rem', marginTop: '0.25rem' }}>
                          {t.desc}{' '}
                          <span className="font-mono-num" style={{ color: 'var(--muted)' }}>
                            ({t.from} &rarr; {t.to})
                          </span>
                        </div>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div className="font-mono-num" style={{ fontWeight: 700, fontSize: '1rem' }}>
                          {money(t.amt)}
                        </div>
                        <div className="font-mono-num" style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                          {t.date.slice(0, 19).replace('T', ' ')}
                        </div>
                      </div>
                    </div>

                    {t.rejectionReason ? (
                      <div
                        className="notice-box"
                        style={{
                          marginBottom: '0.85rem',
                          borderColor:
                            t.status === 'Rejected' ? 'var(--danger)' : 'var(--warn)',
                        }}
                      >
                        <strong>
                          {t.status === 'Reversed' ? 'Reversal Reason:' : 'Rejection Reason:'}
                        </strong>{' '}
                        {t.rejectionReason}
                      </div>
                    ) : (
                      <div
                        style={{
                          fontSize: '0.83rem',
                          color: 'var(--muted)',
                          marginBottom: '0.75rem',
                        }}
                      >
                        Rejection Reason: None — validation checks passed
                        {t.fb != null ? ` · Sender balance after: ${money(t.fb)}` : ''}
                        {t.tb != null ? ` · Recipient balance after: ${money(t.tb)}` : ''}
                      </div>
                    )}

                    <div className="table-wrap" style={{ marginBottom: '0.75rem' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Timestamp</th>
                            <th>Stage</th>
                            <th>Internal Status</th>
                            <th>Actor</th>
                            <th>Update Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.map((entry, idx) => (
                            <tr key={`${t.id}-log-${idx}`}>
                              <td className="font-mono-num">
                                {entry.timestamp.slice(0, 19).replace('T', ' ')}
                              </td>
                              <td>{entry.stage}</td>
                              <td>
                                <span
                                  className={`status-text ${
                                    entry.status.includes('Failed') ||
                                    entry.status.includes('Rejected') ||
                                    entry.status === 'Flagged'
                                      ? 'status-err'
                                      : entry.status === 'Reversed'
                                      ? 'status-warn'
                                      : entry.status === 'Completed' ||
                                        entry.status === 'Validation Passed'
                                      ? 'status-ok'
                                      : 'status-muted'
                                  }`}
                                >
                                  {entry.status}
                                </span>
                              </td>
                              <td>{entry.actor}</td>
                              <td>{entry.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => handleAddTxStatusNote(t.id)}
                      >
                        Add Status Update
                      </button>
                      {t.status !== 'Rejected' && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => handleOwnerTxAction(t.id, 'flag')}
                        >
                          {t.status === 'Flagged' ? 'Clear Flag' : 'Flag Transaction'}
                        </button>
                      )}
                      {t.status !== 'Reversed' &&
                        t.status !== 'Rejected' &&
                        t.type !== 'Reversal' && (
                          <button
                            type="button"
                            className="btn-danger btn-sm"
                            disabled={busy}
                            onClick={() => handleOwnerTxAction(t.id, 'reverse')}
                          >
                            Reverse
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="notice-box">No transaction logs match the selected filter.</div>
          )}
        </div>
      )}

      {activeTab === 'support' && (
        <div>
          <h3>Customer Support Inbox</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Sender</th>
                  <th>Topic</th>
                  <th>Message</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {ownerState.support.length ? (
                  ownerState.support
                    .slice()
                    .reverse()
                    .map((m, idx) => {
                      const realIdx = ownerState.support.length - 1 - idx;
                      return (
                        <tr key={`${m.date}-${idx}`}>
                          <td className="font-mono-num">{m.date.slice(0, 10)}</td>
                          <td>
                            {m.name}
                            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                              {m.email}
                            </div>
                          </td>
                          <td>{m.topic}</td>
                          <td style={{ maxWidth: '340px' }}>{m.message}</td>
                          <td>
                            <span
                              className={`status-text ${m.resolved ? 'status-ok' : 'status-warn'}`}
                            >
                              {m.resolved ? 'Resolved' : 'Open'}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => handleToggleSupport(realIdx)}
                            >
                              {m.resolved ? 'Reopen' : 'Mark Resolved'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                ) : (
                  <tr>
                    <td colSpan={6} className="empty-cell">
                      No support messages yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (
        <div>
          <h3>Bank Rules &amp; System Controls</h3>
          <form onSubmit={handleOwnerSettings}>
            <fieldset>
              <legend>Limits, Access &amp; KYC Automation</legend>
              <div className="form-grid">
                <div className="form-row">
                  <label htmlFor="set-bonus">New account opening credit (USD)</label>
                  <input
                    type="number"
                    id="set-bonus"
                    min="0"
                    step="1"
                    value={setBonus}
                    onChange={e => setSetBonus(e.target.value)}
                  />
                </div>
                <div className="form-row">
                  <label htmlFor="set-max">Max single transfer (USD)</label>
                  <input
                    type="number"
                    id="set-max"
                    min="0"
                    step="1"
                    value={setMax}
                    onChange={e => setSetMax(e.target.value)}
                  />
                </div>
                <div className="form-row">
                  <label htmlFor="set-daily">Daily transfer limit (USD)</label>
                  <input
                    type="number"
                    id="set-daily"
                    min="0"
                    step="1"
                    value={setDaily}
                    onChange={e => setSetDaily(e.target.value)}
                  />
                </div>
              </div>

              <div className="inline-check">
                <input
                  type="checkbox"
                  id="set-reg"
                  checked={setReg}
                  onChange={e => setSetReg(e.target.checked)}
                />
                <label htmlFor="set-reg">Allow new customer registrations</label>
              </div>
              <div className="inline-check">
                <input
                  type="checkbox"
                  id="set-maint"
                  checked={setMaint}
                  onChange={e => setSetMaint(e.target.checked)}
                />
                <label htmlFor="set-maint">Maintenance mode (block customer logins)</label>
              </div>
              <div className="inline-check">
                <input
                  type="checkbox"
                  id="set-freeze"
                  checked={setFreeze}
                  onChange={e => setSetFreeze(e.target.checked)}
                />
                <label htmlFor="set-freeze">Freeze all outbound transfers</label>
              </div>
              <div className="inline-check">
                <input
                  type="checkbox"
                  id="set-auto-kyc"
                  checked={setAutoKyc}
                  onChange={e => setSetAutoKyc(e.target.checked)}
                />
                <label htmlFor="set-auto-kyc">
                  Auto-approve AI KYC verifications with high confidence (&ge; 70%)
                </label>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: '1rem' }}>
                <button type="submit" disabled={busy}>
                  Save Settings
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={busy}
                  onClick={handleResetDb}
                >
                  Reset Ledger Data
                </button>
              </div>
            </fieldset>
          </form>

          <div className="sub-panel" style={{ marginTop: '1.75rem' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
                marginBottom: '0.75rem',
              }}
            >
              <div>
                <h4 style={{ margin: 0 }}>Email Verification Service Diagnostics</h4>
                <div style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>
                  {emailStatus
                    ? emailStatus.configured
                      ? `Endpoint Online · Active Provider: ${emailStatus.activeProviderLabel}${
                          emailStatus.senderAddress ? ` (${emailStatus.senderAddress})` : ''
                        }`
                      : 'Endpoint Online · Add provider credentials in Settings → Secrets to send live codes'
                    : emailStatusLoading
                    ? 'Checking email service status...'
                    : 'Status unavailable'}
                </div>
              </div>
              <span
                className={`status-text ${emailStatus?.configured ? 'status-ok' : 'status-warn'}`}
              >
                {emailStatus?.configured ? 'Configured' : 'Requires Secrets'}
              </span>
            </div>

            {emailStatus && (
              <div className="table-wrap" style={{ marginBottom: '1rem' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Required Environment Secrets</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {emailStatus.supportedProviders.map(p => (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.label}</strong>
                        </td>
                        <td>
                          <code>{p.requiredEnvVars.join(', ')}</code>
                        </td>
                        <td>
                          <span
                            className={`status-text ${p.configured ? 'status-ok' : 'status-warn'}`}
                          >
                            {p.configured ? 'Configured' : 'Requires Secrets'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <form onSubmit={handleTestEmailService}>
              <div className="form-grid" style={{ marginBottom: '0.75rem' }}>
                <div className="form-row">
                  <label htmlFor="owner-test-email">
                    Optional test recipient email (leave blank to verify connection only)
                  </label>
                  <input
                    id="owner-test-email"
                    type="email"
                    placeholder="customer@example.com"
                    value={testEmailRecipient}
                    onChange={e => setTestEmailRecipient(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                <button
                  type="submit"
                  className="btn-primary btn-sm"
                  disabled={emailTestBusy || emailStatusLoading}
                >
                  {emailTestBusy ? 'Testing Email Service...' : 'Test Email Service'}
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={emailStatusLoading || emailTestBusy}
                  onClick={loadEmailDiagnostics}
                >
                  {emailStatusLoading ? 'Refreshing...' : 'Refresh Status'}
                </button>
              </div>
            </form>

            {emailTestFeedback && (
              <div
                className="notice-box"
                style={{
                  marginTop: '0.9rem',
                  marginBottom: 0,
                  borderColor: emailTestFeedback.ok ? 'var(--ok)' : 'var(--danger)',
                }}
              >
                {emailTestFeedback.message}
              </div>
            )}
          </div>

          <div className="sub-panel" style={{ marginTop: '1.75rem' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
                marginBottom: '0.75rem',
              }}
            >
              <div>
                <h4 style={{ margin: 0 }}>Server Endpoint Configuration</h4>
                <div style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>
                  {endpointInfo
                    ? `Active API Base: ${endpointInfo.apiBaseUrl} · Port ${endpointInfo.port} (${endpointInfo.nodeEnv})`
                    : endpointLoading
                    ? 'Inspecting website server endpoint...'
                    : 'Server endpoint details unavailable'}
                </div>
              </div>
              <span className={`status-text ${endpointInfo?.ok ? 'status-ok' : 'status-warn'}`}>
                {endpointInfo?.ok ? 'Online' : 'Checking'}
              </span>
            </div>

            {endpointInfo && (
              <div className="table-wrap" style={{ marginBottom: '1rem' }}>
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <strong>Website Origin</strong>
                      </td>
                      <td>
                        <code>{endpointInfo.origin}</code>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>API Base Endpoint</strong>
                      </td>
                      <td>
                        <code>{endpointInfo.apiBaseUrl}</code>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Health Probe URL</strong>
                      </td>
                      <td>
                        <code>{endpointInfo.healthUrl}</code>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Registered API Routes</strong>
                      </td>
                      <td>{endpointInfo.endpoints.length} configured endpoints</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={endpointLoading}
                onClick={handlePingServerEndpoint}
              >
                {endpointLoading ? 'Checking Endpoint...' : 'Ping Server Endpoint'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={endpointLoading}
                onClick={loadEndpointDiagnostics}
              >
                Refresh Endpoint Status
              </button>
            </div>

            {endpointPingResult && (
              <div
                className="notice-box"
                style={{
                  marginTop: '0.9rem',
                  marginBottom: 0,
                  borderColor: endpointPingResult.ok ? 'var(--ok)' : 'var(--danger)',
                }}
              >
                {endpointPingResult.message}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'admins' && (
        <div>
          <h3>Staff &amp; Permissions</h3>
          <form onSubmit={handleOwnerStaff}>
            <fieldset>
              <legend>Add Staff Member</legend>
              <div className="form-grid">
                <div className="form-row">
                  <label htmlFor="staff-email">Email</label>
                  <input type="email" id="staff-email" name="email" required />
                </div>
                <div className="form-row">
                  <label htmlFor="staff-role">Role</label>
                  <select id="staff-role" name="role" required defaultValue="viewer">
                    <option value="viewer">Viewer (read-only)</option>
                    <option value="support">Support</option>
                    <option value="manager">Manager</option>
                  </select>
                </div>
              </div>
              <div className="inline-check">
                <input type="checkbox" id="perm-view" name="permissions" value="view_users" />
                <label htmlFor="perm-view">View users</label>
              </div>
              <div className="inline-check">
                <input type="checkbox" id="perm-kyc" name="permissions" value="review_kyc" />
                <label htmlFor="perm-kyc">Review KYC submissions</label>
              </div>
              <div className="inline-check">
                <input type="checkbox" id="perm-freeze" name="permissions" value="freeze_accounts" />
                <label htmlFor="perm-freeze">Freeze accounts</label>
              </div>
              <div className="inline-check">
                <input type="checkbox" id="perm-funds" name="permissions" value="adjust_funds" />
                <label htmlFor="perm-funds">Adjust funds</label>
              </div>
              <div className="inline-check">
                <input
                  type="checkbox"
                  id="perm-tx"
                  name="permissions"
                  value="manage_transactions"
                />
                <label htmlFor="perm-tx">Manage transactions</label>
              </div>
              <button type="submit" disabled={busy}>
                Add Staff
              </button>
            </fieldset>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Permissions</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {ownerState.staff.length ? (
                  ownerState.staff.map((m, idx) => (
                    <tr key={`${m.email}-${idx}`}>
                      <td>{m.email}</td>
                      <td>{cap(m.role)}</td>
                      <td>{m.perms.join(', ') || 'No permissions'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn-danger btn-sm"
                          disabled={busy}
                          onClick={() => handleRemoveStaff(idx)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      No staff members added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'audit' && (
        <div>
          <h3>Audit Log</h3>
          <div className="form-row" style={{ maxWidth: '420px' }}>
            <label htmlFor="owner-audit-search">Filter audit log</label>
            <input
              id="owner-audit-search"
              type="search"
              placeholder="Actor, action, details..."
              value={auditSearch}
              onChange={e => setAuditSearch(e.target.value)}
            />
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.length ? (
                  filteredAudit.map((a, idx) => (
                    <tr key={`${a.t}-${idx}`}>
                      <td className="font-mono-num">{a.t.slice(0, 16).replace('T', ' ')}</td>
                      <td>{a.actor}</td>
                      <td>{a.action}</td>
                      <td>{a.details || '—'}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="empty-cell">
                      No audit entries match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
