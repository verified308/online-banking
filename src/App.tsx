/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CustomerSessionPayload,
  OwnerStatePayload,
  PROTECTED_ROUTES,
  TxFilter,
  cap,
  getUserTx,
  kycLabel,
  money,
  nameFromDirectory,
  r2,
} from './types';
import { KycSection } from './components/KycSection';
import { OwnerPanel, OwnerTab } from './components/OwnerPanel';

interface ToastItem {
  id: number;
  msg: string;
  type: 'ok' | 'err' | 'warn';
}

interface ModalState {
  kind: 'alert' | 'confirm' | 'prompt';
  message: string;
  inputValue?: string;
  inputType?: 'text' | 'password';
  resolve: (val: unknown) => void;
}

interface PublicConfig {
  regOpen: boolean;
  maint: boolean;
  ownerClaimed: boolean;
  configuredViaEnv: boolean;
}

const DEFAULT_FILTER: TxFilter = { type: 'all', from_date: '', to_date: '', q: '' };
const BANK_LOGO_PATH = '/src/assets/images/bank_logo_emblem_1796097368121.jpg';
const BANK_BUILDING_PATH = '/src/assets/images/bank_building_backdrop_1796097368635.jpg';
const DEBIT_CARD_PHOTO_PATH = '/src/assets/images/debit_card_photo_1796098930616.jpg';
const CREDIT_CARD_PHOTO_PATH = '/src/assets/images/credit_card_photo_1796098930790.jpg';

const OWNER_TAB_ROUTES: Record<string, OwnerTab> = {
  'owner-panel': 'overview',
  'owner-overview': 'overview',
  'owner-kyc': 'kyc',
  'owner-users': 'users',
  'owner-funds': 'funds',
  'owner-transactions': 'transactions',
  'owner-support': 'support',
  'owner-settings': 'settings',
  'owner-admins': 'admins',
  'owner-audit': 'audit',
};

export default function App() {
  const [userToken, setUserToken] = useState<string | null>(null);
  const [customerSession, setCustomerSession] = useState<CustomerSessionPayload | null>(null);

  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [ownerState, setOwnerState] = useState<OwnerStatePayload | null>(null);

  const [publicConfig, setPublicConfig] = useState<PublicConfig>({
    regOpen: true,
    maint: false,
    ownerClaimed: false,
    configuredViaEnv: false,
  });

  const [route, setRoute] = useState<string>(() => window.location.hash.slice(1) || 'home');
  const [ownerTab, setOwnerTab] = useState<OwnerTab>('overview');
  const [logoError, setLogoError] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);
  const [debitPhotoError, setDebitPhotoError] = useState(false);
  const [creditPhotoError, setCreditPhotoError] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const [modal, setModal] = useState<ModalState | null>(null);

  const userTokenRef = useRef<string | null>(null);
  const ownerTokenRef = useRef<string | null>(null);
  userTokenRef.current = userToken;
  ownerTokenRef.current = ownerToken;

  const sendToRef = useRef<HTMLInputElement>(null);
  const sendNameRef = useRef<HTMLInputElement>(null);
  const sendAmountRef = useRef<HTMLInputElement>(null);

  const me = customerSession?.user;

  const [sendFrom, setSendFrom] = useState('');
  const [ownFrom, setOwnFrom] = useState('');
  const [ownTo, setOwnTo] = useState('');

  const [txFilterDraft, setTxFilterDraft] = useState<TxFilter>(DEFAULT_FILTER);
  const [txFilter, setTxFilter] = useState<TxFilter>(DEFAULT_FILTER);

  // Debit card state
  const [cardOnline, setCardOnline] = useState(true);
  const [cardIntl, setCardIntl] = useState(false);
  const [cardLimit, setCardLimit] = useState('2000');

  // Credit card state
  const [creditOnline, setCreditOnline] = useState(true);
  const [creditIntl, setCreditIntl] = useState(false);

  // Profile state
  const [profName, setProfName] = useState('');
  const [profEmail, setProfEmail] = useState('');
  const [profPhone, setProfPhone] = useState('');
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [notifyLow, setNotifyLow] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  const toast = useCallback((msg: string, type: 'ok' | 'err' | 'warn' = 'ok', ms = 4500) => {
    const id = ++toastSeq.current;
    setToasts(prev => [...prev, { id, msg, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, ms);
  }, []);

  const showAlert = (message: string) =>
    new Promise<void>(resolve => {
      setModal({ kind: 'alert', message, resolve: () => resolve() });
    });

  const showConfirm = (message: string) =>
    new Promise<boolean>(resolve => {
      setModal({ kind: 'confirm', message, resolve: val => resolve(Boolean(val)) });
    });

  const showPrompt = (message: string, inputType: 'text' | 'password' = 'password') =>
    new Promise<string | null>(resolve => {
      setModal({
        kind: 'prompt',
        message,
        inputValue: '',
        inputType,
        resolve: val => resolve(typeof val === 'string' ? val : null),
      });
    });

  const fetchPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/public/config');
      if (res.ok) {
        const cfg = (await res.json()) as PublicConfig;
        setPublicConfig(cfg);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const refreshCustomerSession = useCallback(async () => {
    const token = userTokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as CustomerSessionPayload;
        setCustomerSession(data);
      } else if (res.status === 401 || res.status === 404) {
        setUserToken(null);
        setCustomerSession(null);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const refreshOwnerState = useCallback(async () => {
    const token = ownerTokenRef.current;
    if (!token) return;
    try {
      const res = await fetch('/api/owner/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as OwnerStatePayload;
        setOwnerState(data);
      } else if (res.status === 401) {
        setOwnerToken(null);
        setOwnerState(null);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    fetchPublicConfig();
  }, [fetchPublicConfig]);

  useEffect(() => {
    if (!me) return;
    setSendFrom(prev => (me.accounts.some(a => a.no === prev) ? prev : me.accounts[0]?.no || ''));
    setOwnFrom(prev => (me.accounts.some(a => a.no === prev) ? prev : me.accounts[0]?.no || ''));
    setOwnTo(prev => {
      if (me.accounts.some(a => a.no === prev) && prev !== me.accounts[0]?.no) return prev;
      return me.accounts[1]?.no || me.accounts[0]?.no || '';
    });

    setCardOnline(me.card.online);
    setCardIntl(me.card.intl);
    setCardLimit(String(me.card.limit));

    setCreditOnline(me.creditCard.online);
    setCreditIntl(me.creditCard.intl);

    setProfName(`${me.first} ${me.last}`);
    setProfEmail(me.email);
    setProfPhone(me.phone);
    setNotifyEmail(me.notify.email);
    setNotifyLow(me.notify.low);
  }, [
    me?.id,
    me?.first,
    me?.last,
    me?.email,
    me?.phone,
    me?.card.online,
    me?.card.intl,
    me?.card.limit,
    me?.creditCard.online,
    me?.creditCard.intl,
    me?.notify.email,
    me?.notify.low,
  ]);

  const navigate = useCallback((hashRoute: string) => {
    const clean = hashRoute.replace(/^#/, '') || 'home';
    if (window.location.hash !== `#${clean}`) {
      window.location.hash = `#${clean}`;
    } else {
      setRoute(clean);
    }
  }, []);

  const syncRoute = useCallback(() => {
    const h = window.location.hash.slice(1) || 'home';
    if (PROTECTED_ROUTES.includes(h) && !userTokenRef.current) {
      toast('Please login to continue.', 'err');
      window.location.hash = '#login';
      setRoute('login');
      return;
    }

    if (h in OWNER_TAB_ROUTES) {
      if (!ownerTokenRef.current) {
        toast('Owner login required.', 'err');
        window.location.hash = '#owner-login';
        setRoute('owner-login');
        return;
      }
      setOwnerTab(OWNER_TAB_ROUTES[h]);
      setRoute('owner-panel');
      refreshOwnerState();
      return;
    }

    if (h === 'owner-login') {
      fetchPublicConfig();
    }

    if (PROTECTED_ROUTES.includes(h) && userTokenRef.current) {
      refreshCustomerSession();
    }

    if (h === 'transfer-own') {
      setRoute('send-money');
      return;
    }
    if (h === 'forgot-password') {
      setShowForgot(true);
      setRoute('login');
      return;
    }

    setRoute(h);
  }, [toast, fetchPublicConfig, refreshCustomerSession, refreshOwnerState]);

  useEffect(() => {
    syncRoute();
    const onHash = () => syncRoute();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [syncRoute]);

  const lowBalCheck = (payload: CustomerSessionPayload, acctNo: string) => {
    const acct = payload.user.accounts.find(a => a.no === acctNo);
    if (payload.user.notify.low && acct && acct.bal < 100) {
      toast(`Low balance warning: ${acct.name} is at ${money(acct.bal)}.`, 'warn');
    }
  };

  const applyCustomerSession = (data: CustomerSessionPayload) => {
    setCustomerSession({
      user: data.user,
      tx: data.tx,
      reqs: data.reqs,
      directory: data.directory,
      settings: data.settings,
    });
  };

  const userPost = async <T = CustomerSessionPayload>(url: string, body: unknown): Promise<T> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Request failed.');
    }
    return data as T;
  };

  /* ---------- Handlers ---------- */
  const handleLogout = () => {
    setUserToken(null);
    setCustomerSession(null);
    toast('You have been logged out safely.');
    navigate('login');
  };

  const handleOwnerLogout = () => {
    setOwnerToken(null);
    setOwnerState(null);
    toast('Owner logged out.');
    navigate('owner-login');
  };

  const handleRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    if (!publicConfig.regOpen) {
      toast('New registrations are currently closed.', 'err');
      return;
    }
    if (d.password !== d.password_confirm) {
      toast('Passwords do not match.', 'err');
      return;
    }

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || 'Registration failed.', 'err');
        return;
      }
      userTokenRef.current = data.token;
      setUserToken(data.token);
      applyCustomerSession(data);
      f.reset();
      toast(`Welcome, ${data.user.first}! Your checking account is ${data.user.accounts[0]?.no}.`);
      navigate('dashboard');
    } catch {
      toast('Unable to reach the banking server.', 'err');
    }
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || 'Invalid login details.', 'err');
        return;
      }
      userTokenRef.current = data.token;
      setUserToken(data.token);
      applyCustomerSession(data);
      f.reset();
      toast(`Welcome back, ${data.user.first}!`);
      if (data.user.status === 'frozen') {
        toast('Your account is frozen. You can view it but cannot send money.', 'warn');
      }
      navigate('dashboard');
    } catch {
      toast('Unable to reach the banking server.', 'err');
    }
  };

  const handleForgot = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const res = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: d.email }),
      });
      const data = await res.json();
      toast(data?.message || 'Reset instruction processed.', 'ok', 15000);
      f.reset();
    } catch {
      toast('Unable to process password reset.', 'err');
    }
  };

  const handleSend = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    const amt = r2(parseFloat(d.amount));
    const ok = await showConfirm(`Send ${money(amt)} to account ${d.to_account}?`);
    if (!ok) return;

    try {
      const data = await userPost<
        CustomerSessionPayload & { txId: string; recipientName: string }
      >('/api/transfers/send', {
        ...d,
        save_beneficiary: Boolean(d.save_beneficiary),
      });
      applyCustomerSession(data);
      f.reset();
      toast(`${money(amt)} sent to ${data.recipientName}. Reference ${data.txId}`);
      lowBalCheck(data, d.from_account);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Transfer failed.', 'err');
    }
  };

  const handleOwnTransfer = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const data = await userPost<CustomerSessionPayload & { targetName: string }>(
        '/api/transfers/own',
        d
      );
      applyCustomerSession(data);
      f.reset();
      toast(`${money(r2(parseFloat(d.amount)))} moved to ${data.targetName}.`);
      lowBalCheck(data, d.from_account);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Internal transfer failed.', 'err');
    }
  };

  const handleRequestMoney = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const data = await userPost<CustomerSessionPayload & { targetName: string }>(
        '/api/requests/create',
        d
      );
      applyCustomerSession(data);
      f.reset();
      toast(`Request for ${money(r2(parseFloat(d.amount)))} sent to ${data.targetName}.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to send request.', 'err');
    }
  };

  const handleRequestAction = async (reqId: string, action: 'pay' | 'no') => {
    if (!me || !customerSession) return;
    const r = customerSession.reqs.find(x => x.id === reqId);
    if (!r || r.status !== 'pending') return;

    let pin = '';
    if (action === 'pay') {
      const requesterName = nameFromDirectory(customerSession.directory, '') || 'Requester';
      const requesterEntry = customerSession.directory.find(d => d.id === r.to);
      const entered = await showPrompt(
        `Pay ${money(r.amt)} to ${requesterEntry?.name || requesterName}? Enter your 4-digit PIN:`,
        'password'
      );
      if (entered === null) return;
      pin = entered;
    }

    try {
      const data = await userPost<CustomerSessionPayload & { paidTo?: string; amt?: number }>(
        `/api/requests/${encodeURIComponent(reqId)}/respond`,
        { action, pin }
      );
      applyCustomerSession(data);
      toast(
        action === 'no'
          ? 'Request declined.'
          : `Paid ${money(data.amt || r.amt)} to ${data.paidTo || 'recipient'}.`
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to respond to request.', 'err');
    }
  };

  const handleDownloadCsv = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!me || !customerSession) return;
    const rows: string[][] = [
      ['Date', 'Reference', 'Description', 'Type', 'Amount', 'Balance', 'Status'],
    ].concat(
      getUserTx(customerSession.tx, customerSession.directory, me, txFilter).map(v => [
        v.t.date.slice(0, 10),
        v.t.id,
        v.desc,
        v.type,
        (v.sign < 0 ? -v.t.amt : v.t.amt).toFixed(2),
        v.bal == null ? '' : v.bal.toFixed(2),
        v.t.status,
      ])
    );
    const csv = rows
      .map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(','))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'statement.csv';
    document.body.append(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
  };

  const handleDownloadPdf = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    document.body.classList.add('print-tx');
    window.print();
    setTimeout(() => document.body.classList.remove('print-tx'), 500);
  };

  const handleCardForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isFreeze = submitter?.value === 'freeze';
    try {
      const data = await userPost<CustomerSessionPayload>('/api/cards/debit/settings', {
        toggleFreeze: isFreeze,
        online: cardOnline,
        intl: cardIntl,
        limit: Math.max(0, parseFloat(cardLimit) || 0),
      });
      applyCustomerSession(data);
      if (isFreeze) {
        toast(
          data.user.card.frozen ? 'Debit card frozen.' : 'Debit card unfrozen.',
          data.user.card.frozen ? 'warn' : 'ok'
        );
      } else {
        toast('Debit card settings saved.');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update debit card.', 'err');
    }
  };

  const handleDebitPurchase = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const data = await userPost<CustomerSessionPayload>('/api/cards/debit/charge', d);
      applyCustomerSession(data);
      f.reset();
      toast(`Debit card purchase of ${money(r2(parseFloat(d.amount)))} at ${d.merchant} completed.`);
      if (data.user.accounts[0]) lowBalCheck(data, data.user.accounts[0].no);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Debit card purchase failed.', 'err');
    }
  };

  const handleCreditCardControls = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isFreeze = submitter?.value === 'freeze';
    try {
      const data = await userPost<CustomerSessionPayload>('/api/cards/credit/settings', {
        toggleFreeze: isFreeze,
        online: creditOnline,
        intl: creditIntl,
      });
      applyCustomerSession(data);
      if (isFreeze) {
        toast(
          data.user.creditCard.frozen ? 'Credit card frozen.' : 'Credit card unfrozen.',
          data.user.creditCard.frozen ? 'warn' : 'ok'
        );
      } else {
        toast('Credit card settings saved.');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update credit card.', 'err');
    }
  };

  const handleCreditPurchase = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const data = await userPost<CustomerSessionPayload>('/api/cards/credit/charge', d);
      applyCustomerSession(data);
      f.reset();
      toast(`Credit card charge of ${money(r2(parseFloat(d.amount)))} at ${d.merchant} recorded.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Credit card charge failed.', 'err');
    }
  };

  const handlePayCreditCard = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const data = await userPost<CustomerSessionPayload & { paidAmt: number }>(
        '/api/cards/credit/pay',
        d
      );
      applyCustomerSession(data);
      f.reset();
      toast(`Paid ${money(data.paidAmt)} toward your credit card balance.`);
      if (data.user.accounts[0]) lowBalCheck(data, data.user.accounts[0].no);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Credit card payment failed.', 'err');
    }
  };

  const handleProfileForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    try {
      const data = await userPost<CustomerSessionPayload>('/api/profile/update', {
        full_name: profName,
        email: profEmail,
        phone: profPhone,
      });
      applyCustomerSession(data);
      toast('Profile updated.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to update profile.', 'err');
    }
  };

  const handlePasswordForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    if (d.new_password !== d.confirm_password) {
      toast('New passwords do not match.', 'err');
      return;
    }
    try {
      await userPost('/api/profile/password', d);
      f.reset();
      toast('Password changed successfully.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Password change failed.', 'err');
    }
  };

  const handleNotifyForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    try {
      const data = await userPost<CustomerSessionPayload>('/api/profile/notify', {
        email: notifyEmail,
        low: notifyLow,
      });
      applyCustomerSession(data);
      toast('Preferences saved.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to save preferences.', 'err');
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!me) return;
    const ok = await showConfirm(
      'Close your account? This permanently removes your profile and balances.'
    );
    if (!ok) return;
    try {
      await userPost('/api/profile/close', {});
      setUserToken(null);
      setCustomerSession(null);
      toast('Your account has been closed.');
      navigate('home');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to close account.', 'err');
    }
  };

  const handleSupportForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || 'Unable to send message.', 'err');
        return;
      }
      f.reset();
      toast('Message sent. Our team will reply shortly.');
    } catch {
      toast('Unable to send message.', 'err');
    }
  };

  const handleOwnerSetup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const res = await fetch('/api/owner/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || 'Unable to configure Owner Control.', 'err');
        return;
      }
      ownerTokenRef.current = data.token;
      setOwnerToken(data.token);
      setOwnerState(data.ownerState);
      setPublicConfig(prev => ({ ...prev, ownerClaimed: true }));
      f.reset();
      toast('Owner Control configured and unlocked.');
      setOwnerTab('overview');
      navigate('owner-overview');
    } catch {
      toast('Unable to reach server.', 'err');
    }
  };

  const handleOwnerLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const d = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const res = await fetch('/api/owner/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || 'Invalid owner credentials.', 'err');
        return;
      }
      ownerTokenRef.current = data.token;
      setOwnerToken(data.token);
      setOwnerState(data.ownerState);
      f.reset();
      toast('Owner access granted.');
      setOwnerTab('overview');
      navigate('owner-overview');
    } catch {
      toast('Unable to reach server.', 'err');
    }
  };

  /* ---------- Derived views ---------- */
  const ownerOn = Boolean(ownerToken && ownerState);
  const dashAccounts = me ? me.accounts : [];
  const dashTotal = me ? r2(me.accounts.reduce((s, a) => s + a.bal, 0)) : 0;
  const recentTx =
    me && customerSession
      ? getUserTx(customerSession.tx, customerSession.directory, me).slice(0, 5)
      : [];
  const filteredTx =
    me && customerSession
      ? getUserTx(customerSession.tx, customerSession.directory, me, txFilter)
      : [];
  const incomingReqs =
    me && customerSession
      ? customerSession.reqs.filter(r => r.from === me.id && r.status === 'pending')
      : [];
  const creditAvail = me ? r2(Math.max(0, me.creditCard.limit - me.creditCard.balance)) : 0;

  return (
    <>
      <div className="demo-strip">
        <strong>PRACTICE BANKING PROJECT:</strong> YourNextDoor Online Bank is an educational web
        project for learning online banking design — not a real bank; practice balances only, no
        real money.
      </div>

      {/* ================= 3-ZONE TOP HEADER ================= */}
      <header id="top" className="site-header">
        <div className="header-bar">
          <a href="#home" className="brand-mark">
            {!logoError ? (
              <img
                src={BANK_LOGO_PATH}
                alt="YourNextDoor Online Bank emblem"
                className="brand-logo-img"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
              />
            ) : (
              <span className="brand-icon-fallback" aria-hidden="true">
                YN
              </span>
            )}
            <span className="brand-wordmark">
              <span className="brand-wordmark-primary">YourNextDoor</span>
              <span className="brand-wordmark-accent">Online Bank</span>
            </span>
          </a>

          <nav className="header-nav" aria-label="Main navigation">
            {!me ? (
              <>
                <a href="#home" className={route === 'home' ? 'is-active' : ''}>
                  Home
                </a>
                <a href="#register" className={route === 'register' ? 'is-active' : ''}>
                  Open Account
                </a>
                <a href="#login" className={route === 'login' ? 'is-active' : ''}>
                  Login
                </a>
                <a href="#support" className={route === 'support' ? 'is-active' : ''}>
                  Support
                </a>
                <a
                  href={ownerOn ? '#owner-overview' : '#owner-login'}
                  className={
                    route === 'owner-login' || route === 'owner-panel' ? 'is-active' : ''
                  }
                >
                  Owner Control
                </a>
              </>
            ) : (
              <>
                <a href="#dashboard" className={route === 'dashboard' ? 'is-active' : ''}>
                  Dashboard
                </a>
                <a href="#send-money" className={route === 'send-money' ? 'is-active' : ''}>
                  Send
                </a>
                <a href="#receive-money" className={route === 'receive-money' ? 'is-active' : ''}>
                  Receive
                </a>
                <a href="#transactions" className={route === 'transactions' ? 'is-active' : ''}>
                  History
                </a>
                <a href="#cards" className={route === 'cards' ? 'is-active' : ''}>
                  Cards
                </a>
                <a href="#kyc" className={route === 'kyc' ? 'is-active' : ''}>
                  KYC
                </a>
                <a href="#profile" className={route === 'profile' ? 'is-active' : ''}>
                  Profile
                </a>
                <a
                  href={ownerOn ? '#owner-overview' : '#owner-login'}
                  className={
                    route === 'owner-login' || route === 'owner-panel' ? 'is-active' : ''
                  }
                >
                  Owner
                </a>
              </>
            )}
          </nav>

          {me ? (
            <button type="button" className="header-cta" onClick={handleLogout}>
              Logout
            </button>
          ) : (
            <a href="#register" className="header-cta">
              Open Account
            </a>
          )}
        </div>
      </header>

      <main className="app-main">
        {/* ================= HOME (SPACIOUS STRAIGHT-LINE 9-BAND EXPERIENCE) ================= */}
        {route === 'home' && (
          <div id="home" className="landing-stack">
            <section className="hero-surface">
              <div className="hero-grid">
                <div>
                  <h2 className="hero-brand-title">
                    <span className="hero-brand-primary">YourNextDoor</span>
                    <span className="hero-brand-secondary">Online Bank</span>
                  </h2>
                  <div className="hero-brand-rule" aria-hidden="true" />
                  <p className="hero-lead">
                    Straight-line digital banking built with clarity and breathing room. Open
                    checking and savings accounts, manage both debit and credit cards, complete
                    AI-assisted KYC verification, and manage owner-funded practice balances in one
                    clean place.
                  </p>
                  <div className="hero-actions">
                    <a href="#register" className="btn-primary">
                      Open an Account
                    </a>
                    <a href="#login" className="btn-hero-outline">
                      Customer Login
                    </a>
                    <a
                      href={ownerOn ? '#owner-overview' : '#owner-login'}
                      className="btn-hero-outline"
                    >
                      Owner Control
                    </a>
                  </div>
                </div>

                <div className="hero-media">
                  {!heroImgError ? (
                    <img
                      src={BANK_BUILDING_PATH}
                      alt="YourNextDoor Online Bank headquarters architectural facade"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgError(true)}
                    />
                  ) : (
                    <div
                      style={{
                        height: '100%',
                        display: 'grid',
                        placeItems: 'center',
                        padding: '2rem',
                        color: '#dbeafe',
                        textAlign: 'center',
                      }}
                    >
                      YourNextDoor Online Bank
                    </div>
                  )}
                </div>
              </div>

              <div className="hero-highlights">
                <div className="hero-highlight-item">
                  <strong>Checking &amp; Savings Accounts</strong>
                  Clean 10-digit checking and savings accounts with real-time shared server
                  persistence.
                </div>
                <div className="hero-highlight-item">
                  <strong>Debit &amp; Credit Cards</strong>
                  Dedicated controls for your Main Checking debit card and your revolving credit
                  card line.
                </div>
                <div className="hero-highlight-item">
                  <strong>Owner-Controlled Funding</strong>
                  The bank owner directly credits and debits simulated balances for every visitor
                  who opens an account.
                </div>
                <div className="hero-highlight-item">
                  <strong>AI KYC Identity Verification</strong>
                  Multimodal document and portrait inspection paired with manual Owner Control
                  review.
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>1. Everyday Checking &amp; Savings Accounts</h3>
              <p className="band-lead">
                Every customer who signs up receives two distinct 10-digit account numbers — a Main
                Checking account for daily transfers and debit card activity, and a Savings Account
                for reserve funds.
              </p>
              <div className="feature-list">
                <div className="feature-row">
                  <h4>Zero-Clutter Account Overview</h4>
                  <p>
                    View checking and savings balances in clean tabular rows with exact cents,
                    individual account status, and instant internal transfers between your own
                    accounts.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>PIN-Protected Outbound Transfers</h4>
                  <p>
                    Every external payment and money request payout requires your 4-digit
                    transaction PIN and checks single-transfer and daily limits automatically.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>Saved Beneficiaries &amp; Payment Requests</h4>
                  <p>
                    Store frequent recipients with one click, send payment requests to other
                    customers by email or account number, and approve or decline incoming requests.
                  </p>
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>2. Debit Card &amp; Credit Card Suite</h3>
              <p className="band-lead">
                Manage both payment cards from one uncrowded vertical card center, with live card
                previews, toggleable locks, and instant balance updates.
              </p>
              <div className="card-photo-stack">
                <div className="card-photo-feature">
                  <div className="card-photo-frame">
                    {!debitPhotoError ? (
                      <img
                        src={DEBIT_CARD_PHOTO_PATH}
                        alt="Royal blue YourNextDoor Online Bank Debit Card"
                        referrerPolicy="no-referrer"
                        onError={() => setDebitPhotoError(true)}
                      />
                    ) : (
                      <div className="card-photo-fallback">
                        YourNextDoor Online Bank · Debit Card
                      </div>
                    )}
                  </div>
                  <h4>Virtual Debit Card (Main Checking)</h4>
                  <p>
                    Draws directly from your Main Checking balance. Adjust your daily spend limit,
                    toggle online or international payments, freeze or unfreeze the card immediately,
                    and record merchant purchases.
                  </p>
                </div>

                <div className="card-photo-feature">
                  <div className="card-photo-frame">
                    {!creditPhotoError ? (
                      <img
                        src={CREDIT_CARD_PHOTO_PATH}
                        alt="Midnight sapphire YourNextDoor Online Bank Credit Card"
                        referrerPolicy="no-referrer"
                        onError={() => setCreditPhotoError(true)}
                      />
                    ) : (
                      <div className="card-photo-fallback">
                        YourNextDoor Online Bank · Credit Card
                      </div>
                    )}
                  </div>
                  <h4>Virtual Credit Card (Revolving Credit Line)</h4>
                  <p>
                    Includes a dedicated credit limit (configurable by Owner Control), available
                    credit tracking, current credit balance readout, merchant charges, and
                    one-click repayments from Main Checking.
                  </p>
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>3. Owner-Controlled Funding &amp; Shared Ledger</h3>
              <p className="band-lead">
                Self-service fake-money deposit buttons are completely removed. Only the bank owner
                holds authority over funding customer accounts.
              </p>
              <div className="feature-list">
                <div className="feature-row">
                  <h4>Centralized Server Persistence</h4>
                  <p>
                    Every customer who registers on the website from any browser is stored in the
                    shared server ledger, appearing immediately inside Owner Control.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>Direct Credit, Debit &amp; Balance Setting</h4>
                  <p>
                    From the Credit &amp; Debit tab in Owner Control, the owner can select any
                    customer account, add simulated money, deduct funds, set exact balances, or
                    adjust a customer&apos;s credit card limit.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>Transaction Reversals &amp; Audit Trail</h4>
                  <p>
                    Every credit, debit, transfer, card purchase, and KYC decision is recorded in a
                    timestamped ledger and audit log, with one-click transaction flagging and
                    reversal tools.
                  </p>
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>4. AI-Assisted KYC Verification</h3>
              <p className="band-lead">
                Customers verify their identity using an automated multimodal document and selfie
                review before or alongside Owner approval.
              </p>
              <div className="feature-list">
                <div className="feature-row">
                  <h4>Document Readability &amp; Face Match Check</h4>
                  <p>
                    Upload test document and portrait images — or generate instant sample test
                    cards — to run a structured server-side AI inspection extracting name match,
                    readability, liveness, and confidence scores.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>Owner KYC Queue</h4>
                  <p>
                    Owner Control includes a full KYC review queue where the owner can filter
                    submissions, inspect AI confidence notes, and approve, reject, or reset any
                    customer&apos;s verification status.
                  </p>
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>5. How the Platform Works Step by Step</h3>
              <div className="steps-grid">
                <div className="step-item">
                  <div className="step-num">01. Claim Owner Control</div>
                  The bank owner opens Owner Control for the first time to set a private owner
                  username, password, and 6-digit security code.
                </div>
                <div className="step-item">
                  <div className="step-num">02. Customers Open Accounts</div>
                  Visitors register with their personal details, password, and 4-digit PIN to
                  receive checking and savings accounts starting at $0.00.
                </div>
                <div className="step-item">
                  <div className="step-num">03. Owner Credits Simulated Funds</div>
                  The owner signs into Owner Control, picks any registered user, and credits or
                  debits simulated money and sets their credit card limit.
                </div>
                <div className="step-item">
                  <div className="step-num">04. Verify Identity with AI KYC</div>
                  Customers submit test ID and portrait images for AI assessment and Owner Control
                  compliance review.
                </div>
                <div className="step-item">
                  <div className="step-num">05. Spend, Transfer &amp; Download Statements</div>
                  Customers pay with Debit or Credit cards, send PIN-verified transfers, request
                  payments, and export CSV or PDF statements.
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>6. Security, Controls &amp; Ledger Governance</h3>
              <div className="feature-list">
                <div className="feature-row">
                  <h4>Scrypt Password &amp; PIN Hashing</h4>
                  <p>
                    Customer passwords, 4-digit transaction PINs, and owner credentials are hashed
                    on the server with unique per-user salts and verified with timing-safe
                    comparison.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>System-Wide Controls &amp; Maintenance Switches</h4>
                  <p>
                    Owner Control can pause new registrations, enable maintenance mode, freeze all
                    outbound transfers globally, freeze individual accounts, and add staff roles.
                  </p>
                </div>
                <div className="feature-row">
                  <h4>Complete Statement Exports</h4>
                  <p>
                    Filter transaction history by type, keyword, or date range and export clean CSV
                    files or print-ready ledger statements anytime.
                  </p>
                </div>
              </div>
            </section>

            <section className="landing-band">
              <h3>7. Frequently Asked Questions</h3>
              <details>
                <summary>Who controls crediting and debiting money on customer accounts?</summary>
                <p>
                  Only the bank owner via Owner Control. Visitors open accounts at $0.00 (unless the
                  owner sets an opening credit in Settings) and receive simulated funds directly
                  from the owner.
                </p>
              </details>
              <details>
                <summary>How do I set up my Owner Control login?</summary>
                <p>
                  Click Owner Control in the top menu. On first visit, you will see the Owner Setup
                  form to choose your own owner username, password, and 6-digit security code.
                </p>
              </details>
              <details>
                <summary>Can I see people who register from other devices?</summary>
                <p>
                  Yes. All accounts, balances, cards, KYC records, and transactions are stored in
                  the shared server database so every registered user appears in Owner Control.
                </p>
              </details>
              <details>
                <summary>How do Debit and Credit cards differ here?</summary>
                <p>
                  Your Debit Card spends directly out of Main Checking up to your daily spend
                  limit. Your Credit Card charges against an owner-set credit limit and lets you
                  repay the balance from Main Checking.
                </p>
              </details>
              <details>
                <summary>Is any real money or real government ID required?</summary>
                <p>
                  No. YourNextDoor Online Bank is a simulated banking platform. Never upload real
                  government IDs — use the built-in sample test image generator on the KYC page.
                </p>
              </details>
            </section>

            <section className="cta-band">
              <h3>Ready to bank or manage YourNextDoor Online Bank?</h3>
              <p>
                Create a customer account in seconds, sign in to manage your debit and credit cards,
                or enter Owner Control to fund accounts and oversee the ledger.
              </p>
              <div className="hero-actions" style={{ marginBottom: 0 }}>
                <a
                  href="#register"
                  className="btn-hero-outline"
                  style={{ background: '#ffffff', color: '#0a2458', borderColor: '#ffffff' }}
                >
                  Open Account
                </a>
                <a href="#login" className="btn-hero-outline">
                  Customer Login
                </a>
                <a
                  href={ownerOn ? '#owner-overview' : '#owner-login'}
                  className="btn-hero-outline"
                >
                  Owner Control
                </a>
                <a href="#support" className="btn-hero-outline">
                  Help &amp; Support
                </a>
              </div>
            </section>
          </div>
        )}

        {/* ================= REGISTER ================= */}
        {route === 'register' && (
          <section id="register" className="page-card auth-card">
            <h2>Open an Account</h2>
            <form id="register-form" onSubmit={handleRegister}>
              <fieldset>
                <legend>Personal Details</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="reg-first">First name</label>
                    <input
                      type="text"
                      id="reg-first"
                      name="first_name"
                      required
                      autoComplete="given-name"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-last">Last name</label>
                    <input
                      type="text"
                      id="reg-last"
                      name="last_name"
                      required
                      autoComplete="family-name"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-email">Email address</label>
                    <input type="email" id="reg-email" name="email" required autoComplete="email" />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-phone">Phone number</label>
                    <input type="tel" id="reg-phone" name="phone" autoComplete="tel" />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-dob">Date of birth</label>
                    <input type="date" id="reg-dob" name="dob" required />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-type">Primary account type</label>
                    <select id="reg-type" name="account_type" required defaultValue="checking">
                      <option value="checking">Checking</option>
                      <option value="savings">Savings</option>
                    </select>
                  </div>
                </div>
              </fieldset>

              <fieldset>
                <legend>Security Credentials</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="reg-password">Password (8+ characters)</label>
                    <input
                      type="password"
                      id="reg-password"
                      name="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-password2">Confirm password</label>
                    <input
                      type="password"
                      id="reg-password2"
                      name="password_confirm"
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="reg-pin">4-digit transaction PIN</label>
                    <input
                      type="password"
                      id="reg-pin"
                      name="pin"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      maxLength={4}
                    />
                  </div>
                </div>
              </fieldset>

              <div className="inline-check">
                <input type="checkbox" id="reg-terms" name="terms" required />
                <label htmlFor="reg-terms">
                  I understand this is a simulated banking platform and no real funds are held.
                </label>
              </div>
              <button type="submit">Create Account</button>
            </form>
            <p>
              Already have an account? <a href="#login">Login</a>
            </p>
          </section>
        )}

        {/* ================= LOGIN ================= */}
        {route === 'login' && (
          <section id="login" className="page-card auth-card">
            <h2>Customer Login</h2>
            <form id="login-form" onSubmit={handleLogin}>
              <div className="form-row">
                <label htmlFor="login-id">Email or account number</label>
                <input
                  type="text"
                  id="login-id"
                  name="login_id"
                  required
                  autoComplete="username"
                />
              </div>
              <div className="form-row">
                <label htmlFor="login-password">Password</label>
                <input
                  type="password"
                  id="login-password"
                  name="password"
                  required
                  autoComplete="current-password"
                />
              </div>
              <button type="submit">Login</button>
            </form>

            <div className="meta-line">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setShowForgot(prev => !prev)}
              >
                {showForgot ? 'Hide password reset' : 'Forgot password?'}
              </button>
              <span aria-hidden="true">·</span>
              <a href="#register">Open an account</a>
            </div>

            {showForgot && (
              <div className="sub-panel">
                <h3>Reset Password</h3>
                <form id="forgot-form" onSubmit={handleForgot}>
                  <div className="form-row">
                    <label htmlFor="forgot-email">Email address</label>
                    <input type="email" id="forgot-email" name="email" required />
                  </div>
                  <button type="submit">Generate Temporary Password</button>
                </form>
              </div>
            )}
          </section>
        )}

        {/* ================= DASHBOARD ================= */}
        {route === 'dashboard' && me && (
          <section id="dashboard" className="page-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '1rem',
                flexWrap: 'wrap',
                marginBottom: '1.25rem',
              }}
            >
              <h2 style={{ margin: 0, borderBottom: 0, paddingBottom: 0 }}>Account Dashboard</h2>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  refreshCustomerSession();
                  toast('Account balances refreshed.');
                }}
              >
                Refresh Balances
              </button>
            </div>

            <div className="meta-line">
              <span>
                Welcome back,{' '}
                <strong>
                  {me.first} {me.last}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Account Status:{' '}
                <strong className={me.status === 'frozen' ? 'status-err' : 'status-ok'}>
                  {cap(me.status)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                KYC:{' '}
                <strong
                  className={
                    me.kyc.status === 'verified'
                      ? 'status-ok'
                      : me.kyc.status === 'pending_review'
                      ? 'status-warn'
                      : me.kyc.status === 'rejected'
                      ? 'status-err'
                      : 'status-muted'
                  }
                >
                  {kycLabel(me.kyc.status)}
                </strong>
              </span>
            </div>

            {me.kyc.status !== 'verified' && (
              <div
                className="notice-box"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '1rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong>Identity verification ({kycLabel(me.kyc.status)}):</strong> Complete KYC
                  verification to verify your account profile.
                </div>
                <a href="#kyc" className="btn-primary btn-sm">
                  Verify KYC Now
                </a>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <caption>Your Accounts</caption>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Account Number</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {dashAccounts.map(a => (
                    <tr key={a.no}>
                      <td>{a.name}</td>
                      <td className="font-mono-num">{a.no}</td>
                      <td>{cap(a.type)}</td>
                      <td>
                        <span
                          className={`status-text ${
                            me.status === 'frozen' ? 'status-err' : 'status-ok'
                          }`}
                        >
                          {me.status === 'frozen' ? 'Frozen' : 'Active'}
                        </span>
                      </td>
                      <td className="num-cell">{money(a.bal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={4}>
                      Total Balance
                    </th>
                    <td className="num-cell">{money(dashTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="kpi-strip">
              <div className="kpi-cell">
                <div className="kpi-label">Debit Card (**** {me.card.last4})</div>
                <div className="kpi-value">
                  {me.card.frozen ? 'Frozen' : `${money(me.card.limit)} / day`}
                </div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Credit Card (**** {me.creditCard.last4})</div>
                <div className="kpi-value">
                  {money(me.creditCard.balance)} / {money(me.creditCard.limit)}
                </div>
              </div>
            </div>

            <h3>Quick Actions</h3>
            <div className="actions-grid">
              <a href="#send-money" className="action-tile">
                Send Money
              </a>
              <a href="#receive-money" className="action-tile">
                Receive &amp; Request Money
              </a>
              <a href="#cards" className="action-tile">
                Manage Debit &amp; Credit Cards
              </a>
              <a href="#kyc" className="action-tile">
                Identity Verification (KYC)
              </a>
              <a href="#transactions" className="action-tile">
                View Transactions
              </a>
            </div>

            <h3>Recent Activity</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Type</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {recentTx.length ? (
                    recentTx.map(v => (
                      <tr key={v.t.id}>
                        <td>{v.desc}</td>
                        <td>{v.type}</td>
                        <td className="num-cell">
                          {v.sign < 0 ? '-' : v.sign > 0 ? '+' : ''}
                          {money(v.t.amt)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="empty-cell">
                        No activity yet. Account credits are funded directly by Owner Control.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ================= SEND MONEY ================= */}
        {route === 'send-money' && me && (
          <section id="send-money" className="page-card">
            <h2>Send Money</h2>
            <form id="send-form" onSubmit={handleSend}>
              <fieldset>
                <legend>External Transfer</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="send-from">From account</label>
                    <select
                      id="send-from"
                      name="from_account"
                      required
                      value={sendFrom}
                      onChange={e => setSendFrom(e.target.value)}
                    >
                      {me.accounts.map(a => (
                        <option key={a.no} value={a.no}>
                          {a.name} - {a.no} ({money(a.bal)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-row">
                    <label htmlFor="send-to">Recipient account number</label>
                    <input
                      ref={sendToRef}
                      type="text"
                      id="send-to"
                      name="to_account"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{10}"
                      maxLength={10}
                      placeholder="10-digit account number"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="send-name">Recipient name (optional)</label>
                    <input ref={sendNameRef} type="text" id="send-name" name="recipient_name" />
                  </div>
                  <div className="form-row">
                    <label htmlFor="send-amount">Amount (USD)</label>
                    <input
                      ref={sendAmountRef}
                      type="number"
                      id="send-amount"
                      name="amount"
                      required
                      min="0.01"
                      step="0.01"
                      placeholder="0.00"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="send-note">Note / reference</label>
                    <input type="text" id="send-note" name="note" maxLength={100} />
                  </div>
                  <div className="form-row">
                    <label htmlFor="send-pin">Transaction PIN</label>
                    <input
                      type="password"
                      id="send-pin"
                      name="pin"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      maxLength={4}
                    />
                  </div>
                </div>
                <div className="inline-check">
                  <input type="checkbox" id="send-save" name="save_beneficiary" />
                  <label htmlFor="send-save">Save as beneficiary</label>
                </div>
                <button type="submit">Send Money</button>
              </fieldset>
            </form>

            <h3>Transfer Between My Own Accounts</h3>
            <form id="own-transfer-form" onSubmit={handleOwnTransfer}>
              <fieldset>
                <legend>Internal Transfer</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="own-from">From</label>
                    <select
                      id="own-from"
                      name="from_account"
                      required
                      value={ownFrom}
                      onChange={e => setOwnFrom(e.target.value)}
                    >
                      {me.accounts.map(a => (
                        <option key={a.no} value={a.no}>
                          {a.name} - {a.no} ({money(a.bal)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-row">
                    <label htmlFor="own-to">To</label>
                    <select
                      id="own-to"
                      name="to_account"
                      required
                      value={ownTo}
                      onChange={e => setOwnTo(e.target.value)}
                    >
                      {me.accounts.map(a => (
                        <option key={a.no} value={a.no}>
                          {a.name} - {a.no} ({money(a.bal)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-row">
                    <label htmlFor="own-amount">Amount (USD)</label>
                    <input
                      type="number"
                      id="own-amount"
                      name="amount"
                      required
                      min="0.01"
                      step="0.01"
                    />
                  </div>
                </div>
                <button type="submit">Transfer Funds</button>
              </fieldset>
            </form>

            <h3>Saved Beneficiaries</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Account Number</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {me.bens.length ? (
                    me.bens.map(b => (
                      <tr key={b.acct}>
                        <td>{b.name}</td>
                        <td className="font-mono-num">{b.acct}</td>
                        <td>
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              if (sendToRef.current) sendToRef.current.value = b.acct;
                              if (sendNameRef.current) sendNameRef.current.value = b.name;
                              setTimeout(() => sendAmountRef.current?.focus(), 50);
                            }}
                          >
                            Fill Form
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="empty-cell">
                        No saved beneficiaries.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ================= RECEIVE MONEY ================= */}
        {route === 'receive-money' && me && customerSession && (
          <section id="receive-money" className="page-card">
            <h2>Receive &amp; Request Money</h2>

            <div className="sub-panel" style={{ marginTop: 0 }}>
              <h3>Your Receiving Details</h3>
              <p>
                <strong>Account name:</strong> {me.first} {me.last}
              </p>
              <p>
                <strong>Primary checking account:</strong>{' '}
                <span className="font-mono-num">{me.accounts[0]?.no}</span>
              </p>
              <p>
                <strong>Bank:</strong> YourNextDoor Online Bank
              </p>
              <p style={{ marginBottom: 0, color: 'var(--muted)', fontSize: '0.9rem' }}>
                Direct account credits and debits are managed exclusively by Owner Control.
              </p>
            </div>

            <h3>Request Money From Another User</h3>
            <form id="request-form" onSubmit={handleRequestMoney}>
              <fieldset>
                <legend>Payment Request</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="req-from">Their account number or email</label>
                    <input type="text" id="req-from" name="from_user" required />
                  </div>
                  <div className="form-row">
                    <label htmlFor="req-amount">Amount (USD)</label>
                    <input
                      type="number"
                      id="req-amount"
                      name="amount"
                      required
                      min="0.01"
                      step="0.01"
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="req-note">Message</label>
                  <textarea id="req-note" name="note" rows={2} maxLength={200} />
                </div>
                <button type="submit">Send Request</button>
              </fieldset>
            </form>

            <h3>Incoming Money Requests</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>From</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th>Message</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {incomingReqs.length ? (
                    incomingReqs.map(r => {
                      const rq = customerSession.directory.find(x => x.id === r.to);
                      return (
                        <tr key={r.id}>
                          <td>{rq ? rq.name : 'Unknown'}</td>
                          <td className="num-cell">{money(r.amt)}</td>
                          <td>{r.note || '—'}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.4rem' }}>
                              <button
                                type="button"
                                className="btn-primary btn-sm"
                                onClick={() => handleRequestAction(r.id, 'pay')}
                              >
                                Pay
                              </button>
                              <button
                                type="button"
                                className="btn-danger btn-sm"
                                onClick={() => handleRequestAction(r.id, 'no')}
                              >
                                Decline
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={4} className="empty-cell">
                        No pending requests.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ================= TRANSACTIONS ================= */}
        {route === 'transactions' && me && (
          <section id="transactions" className="page-card">
            <h2>Transaction History</h2>
            <form
              id="filter-form"
              onSubmit={e => {
                e.preventDefault();
                setTxFilter({ ...txFilterDraft });
              }}
              onReset={() => {
                setTxFilterDraft(DEFAULT_FILTER);
                setTxFilter(DEFAULT_FILTER);
              }}
            >
              <fieldset>
                <legend>Filter Ledger</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="filter-type">Type</label>
                    <select
                      id="filter-type"
                      value={txFilterDraft.type}
                      onChange={e => setTxFilterDraft(prev => ({ ...prev, type: e.target.value }))}
                    >
                      <option value="all">All</option>
                      <option value="sent">Sent</option>
                      <option value="received">Received</option>
                      <option value="deposit">Credits / Deposits</option>
                      <option value="card">Card Payments</option>
                      <option value="transfer">Own transfers</option>
                    </select>
                  </div>
                  <div className="form-row">
                    <label htmlFor="filter-search">Search</label>
                    <input
                      type="search"
                      id="filter-search"
                      placeholder="Name, reference..."
                      value={txFilterDraft.q}
                      onChange={e => setTxFilterDraft(prev => ({ ...prev, q: e.target.value }))}
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="filter-from">From date</label>
                    <input
                      type="date"
                      id="filter-from"
                      value={txFilterDraft.from_date}
                      onChange={e =>
                        setTxFilterDraft(prev => ({ ...prev, from_date: e.target.value }))
                      }
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="filter-to">To date</label>
                    <input
                      type="date"
                      id="filter-to"
                      value={txFilterDraft.to_date}
                      onChange={e =>
                        setTxFilterDraft(prev => ({ ...prev, to_date: e.target.value }))
                      }
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                  <button type="submit">Apply Filters</button>
                  <button type="reset" className="btn-secondary">
                    Reset
                  </button>
                </div>
              </fieldset>
            </form>

            <div className="table-wrap">
              <table>
                <caption>Account Activity</caption>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Description</th>
                    <th>Type</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th style={{ textAlign: 'right' }}>Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTx.length ? (
                    filteredTx.map(v => (
                      <tr key={v.t.id}>
                        <td className="font-mono-num">{v.t.date.slice(0, 10)}</td>
                        <td className="font-mono-num">{v.t.id}</td>
                        <td>{v.desc}</td>
                        <td>{v.type}</td>
                        <td className="num-cell">
                          {v.sign < 0 ? '-' : v.sign > 0 ? '+' : ''}
                          {money(v.t.amt)}
                        </td>
                        <td className="num-cell">{v.bal == null ? '—' : money(v.bal)}</td>
                        <td>
                          <span
                            className={`status-text ${
                              v.t.status === 'Flagged'
                                ? 'status-err'
                                : v.t.status === 'Reversed'
                                ? 'status-warn'
                                : 'status-ok'
                            }`}
                          >
                            {v.t.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="empty-cell">
                        No transactions found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn-secondary" onClick={handleDownloadCsv}>
                Download Statement (CSV)
              </button>
              <button type="button" className="btn-secondary" onClick={handleDownloadPdf}>
                Print / Save PDF
              </button>
            </div>
          </section>
        )}

        {/* ================= DEBIT & CREDIT CARDS ================= */}
        {route === 'cards' && me && (
          <section id="cards" className="page-card">
            <h2>Debit &amp; Credit Cards</h2>

            <h3>Debit Card (Linked to Main Checking)</h3>
            <div className="card-photo-frame" style={{ maxWidth: '460px', marginBottom: '1.5rem' }}>
              {!debitPhotoError ? (
                <img
                  src={DEBIT_CARD_PHOTO_PATH}
                  alt="YourNextDoor Online Bank Debit Card"
                  referrerPolicy="no-referrer"
                  onError={() => setDebitPhotoError(true)}
                />
              ) : (
                <div className="card-photo-fallback">YourNextDoor Online Bank · Debit</div>
              )}
            </div>
            <div className="debit-card-visual">
              <div className="debit-card-top">
                <strong>YourNextDoor Online Bank · Debit</strong>
                <span>{me.card.frozen ? 'FROZEN' : 'ACTIVE'}</span>
              </div>
              <div className="debit-card-number">**** **** **** {me.card.last4}</div>
              <div className="debit-card-meta">
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>CARD HOLDER</div>
                  <div>{`${me.first} ${me.last}`.toUpperCase()}</div>
                </div>
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>EXPIRES</div>
                  <div className="font-mono-num">{me.card.exp}</div>
                </div>
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>DAILY LIMIT</div>
                  <div className="font-mono-num">{money(me.card.limit)}</div>
                </div>
              </div>
            </div>

            <form id="card-form" onSubmit={handleCardForm}>
              <fieldset>
                <legend>Debit Card Controls</legend>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="card-online"
                    checked={cardOnline}
                    onChange={e => setCardOnline(e.target.checked)}
                  />
                  <label htmlFor="card-online">Allow online payments</label>
                </div>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="card-intl"
                    checked={cardIntl}
                    onChange={e => setCardIntl(e.target.checked)}
                  />
                  <label htmlFor="card-intl">Allow international use</label>
                </div>
                <div className="form-row" style={{ maxWidth: '300px', marginTop: '0.75rem' }}>
                  <label htmlFor="card-limit">Daily spend limit (USD)</label>
                  <input
                    type="number"
                    id="card-limit"
                    min="0"
                    step="100"
                    value={cardLimit}
                    onChange={e => setCardLimit(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <button type="submit" name="action" value="save">
                    Save Debit Controls
                  </button>
                  <button
                    type="submit"
                    name="action"
                    value="freeze"
                    className={me.card.frozen ? 'btn-secondary' : 'btn-danger'}
                  >
                    {me.card.frozen ? 'Unfreeze Debit Card' : 'Freeze Debit Card'}
                  </button>
                </div>
              </fieldset>
            </form>

            <form onSubmit={handleDebitPurchase}>
              <fieldset>
                <legend>Debit Card Payment</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="dc-merchant">Merchant / description</label>
                    <input id="dc-merchant" name="merchant" required placeholder="e.g. Grocery Market" />
                  </div>
                  <div className="form-row">
                    <label htmlFor="dc-amount">Amount (USD)</label>
                    <input
                      id="dc-amount"
                      name="amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                    />
                  </div>
                </div>
                <button type="submit">Charge Debit Card</button>
              </fieldset>
            </form>

            <hr style={{ margin: '2.75rem 0' }} />

            <h3>Credit Card (Revolving Credit Line)</h3>
            <div className="card-photo-frame" style={{ maxWidth: '460px', marginBottom: '1.5rem' }}>
              {!creditPhotoError ? (
                <img
                  src={CREDIT_CARD_PHOTO_PATH}
                  alt="YourNextDoor Online Bank Credit Card"
                  referrerPolicy="no-referrer"
                  onError={() => setCreditPhotoError(true)}
                />
              ) : (
                <div className="card-photo-fallback">YourNextDoor Online Bank · Credit</div>
              )}
            </div>
            <div
              className="debit-card-visual"
              style={{
                background: 'linear-gradient(135deg, #041029 0%, #0b2a66 55%, #1d4ed8 100%)',
              }}
            >
              <div className="debit-card-top">
                <strong>YourNextDoor Online Bank · Credit</strong>
                <span>{me.creditCard.frozen ? 'FROZEN' : 'ACTIVE'}</span>
              </div>
              <div className="debit-card-number">**** **** **** {me.creditCard.last4}</div>
              <div className="debit-card-meta">
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>CARD HOLDER</div>
                  <div>{`${me.first} ${me.last}`.toUpperCase()}</div>
                </div>
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>EXPIRES</div>
                  <div className="font-mono-num">{me.creditCard.exp}</div>
                </div>
                <div>
                  <div style={{ color: '#9ec0ff', fontSize: '0.72rem' }}>AVAILABLE</div>
                  <div className="font-mono-num">{money(creditAvail)}</div>
                </div>
              </div>
            </div>

            <div className="kpi-strip">
              <div className="kpi-cell">
                <div className="kpi-label">Credit Limit</div>
                <div className="kpi-value">{money(me.creditCard.limit)}</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Current Credit Balance</div>
                <div className="kpi-value">{money(me.creditCard.balance)}</div>
              </div>
              <div className="kpi-cell">
                <div className="kpi-label">Available Credit</div>
                <div className="kpi-value">{money(creditAvail)}</div>
              </div>
            </div>

            <form onSubmit={handleCreditCardControls}>
              <fieldset>
                <legend>Credit Card Controls</legend>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="cc-online"
                    checked={creditOnline}
                    onChange={e => setCreditOnline(e.target.checked)}
                  />
                  <label htmlFor="cc-online">Allow online purchases</label>
                </div>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="cc-intl"
                    checked={creditIntl}
                    onChange={e => setCreditIntl(e.target.checked)}
                  />
                  <label htmlFor="cc-intl">Allow international purchases</label>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1rem' }}>
                  <button type="submit" name="action" value="save">
                    Save Credit Controls
                  </button>
                  <button
                    type="submit"
                    name="action"
                    value="freeze"
                    className={me.creditCard.frozen ? 'btn-secondary' : 'btn-danger'}
                  >
                    {me.creditCard.frozen ? 'Unfreeze Credit Card' : 'Freeze Credit Card'}
                  </button>
                </div>
              </fieldset>
            </form>

            <form onSubmit={handleCreditPurchase}>
              <fieldset>
                <legend>Credit Card Purchase</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="cc-merchant">Merchant / description</label>
                    <input id="cc-merchant" name="merchant" required placeholder="e.g. Airline Booking" />
                  </div>
                  <div className="form-row">
                    <label htmlFor="cc-amount">Amount (USD)</label>
                    <input
                      id="cc-amount"
                      name="amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                    />
                  </div>
                </div>
                <button type="submit">Charge Credit Card</button>
              </fieldset>
            </form>

            <form onSubmit={handlePayCreditCard}>
              <fieldset>
                <legend>Pay Credit Card Balance (From Main Checking)</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="cc-pay-amount">Payment amount (USD)</label>
                    <input
                      id="cc-pay-amount"
                      name="amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      max={me.creditCard.balance > 0 ? me.creditCard.balance : undefined}
                      placeholder={
                        me.creditCard.balance > 0 ? String(me.creditCard.balance) : '0.00'
                      }
                      required
                    />
                  </div>
                </div>
                <button type="submit">Pay Credit Card</button>
              </fieldset>
            </form>
          </section>
        )}

        {/* ================= KYC VERIFICATION ================= */}
        {route === 'kyc' && me && userToken && (
          <KycSection
            me={me}
            userToken={userToken}
            onSessionUpdate={applyCustomerSession}
            toast={toast}
          />
        )}

        {/* ================= PROFILE ================= */}
        {route === 'profile' && me && (
          <section id="profile" className="page-card">
            <h2>Profile &amp; Security</h2>

            <form id="profile-form" onSubmit={handleProfileForm}>
              <fieldset>
                <legend>Personal Information</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="prof-name">Full name</label>
                    <input
                      type="text"
                      id="prof-name"
                      value={profName}
                      onChange={e => setProfName(e.target.value)}
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="prof-email">Email</label>
                    <input
                      type="email"
                      id="prof-email"
                      value={profEmail}
                      onChange={e => setProfEmail(e.target.value)}
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="prof-phone">Phone</label>
                    <input
                      type="tel"
                      id="prof-phone"
                      value={profPhone}
                      onChange={e => setProfPhone(e.target.value)}
                    />
                  </div>
                </div>
                <button type="submit">Update Profile</button>
              </fieldset>
            </form>

            <form id="password-form" onSubmit={handlePasswordForm}>
              <fieldset>
                <legend>Change Password</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="pw-current">Current password</label>
                    <input
                      type="password"
                      id="pw-current"
                      name="current_password"
                      required
                      autoComplete="current-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="pw-new">New password (8+ characters)</label>
                    <input
                      type="password"
                      id="pw-new"
                      name="new_password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="pw-confirm">Confirm new password</label>
                    <input
                      type="password"
                      id="pw-confirm"
                      name="confirm_password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                    />
                  </div>
                </div>
                <button type="submit">Change Password</button>
              </fieldset>
            </form>

            <form id="notify-form" onSubmit={handleNotifyForm}>
              <fieldset>
                <legend>Notifications</legend>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="n-email"
                    checked={notifyEmail}
                    onChange={e => setNotifyEmail(e.target.checked)}
                  />
                  <label htmlFor="n-email">Email alerts for transactions</label>
                </div>
                <div className="inline-check">
                  <input
                    type="checkbox"
                    id="n-low"
                    checked={notifyLow}
                    onChange={e => setNotifyLow(e.target.checked)}
                  />
                  <label htmlFor="n-low">Low balance warning (under $100.00)</label>
                </div>
                <button type="submit">Save Preferences</button>
              </fieldset>
            </form>

            <form id="delete-form" onSubmit={handleDeleteAccount}>
              <fieldset>
                <legend>Close Account</legend>
                <div className="inline-check">
                  <input type="checkbox" id="del-confirm" name="confirm_delete" required />
                  <label htmlFor="del-confirm">I want to close my account.</label>
                </div>
                <button type="submit" className="btn-danger">
                  Close Account
                </button>
              </fieldset>
            </form>
          </section>
        )}

        {/* ================= SUPPORT ================= */}
        {route === 'support' && (
          <section id="support" className="page-card">
            <h2>Help &amp; Support</h2>
            <details>
              <summary>How are funds credited or debited?</summary>
              <p>
                Account credits, debits, and credit card limit updates are performed directly by the
                bank owner through Owner Control.
              </p>
            </details>
            <details>
              <summary>How does AI KYC verification work?</summary>
              <p>
                Identity verification uses a server-side Gemini multimodal check to inspect uploaded
                test document and portrait images against your declared profile.
              </p>
            </details>
            <details>
              <summary>How do debit and credit cards work here?</summary>
              <p>
                Your Debit Card draws directly from your Main Checking account up to your daily
                limit. Your Credit Card lets you charge up to your credit limit and pay down the
                balance from Main Checking.
              </p>
            </details>

            <form id="support-form" onSubmit={handleSupportForm} style={{ marginTop: '1.75rem' }}>
              <fieldset>
                <legend>Send a Support Message</legend>
                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="sup-name">Name</label>
                    <input type="text" id="sup-name" name="name" required />
                  </div>
                  <div className="form-row">
                    <label htmlFor="sup-email">Email</label>
                    <input type="email" id="sup-email" name="email" required />
                  </div>
                  <div className="form-row">
                    <label htmlFor="sup-topic">Topic</label>
                    <select id="sup-topic" name="topic">
                      <option>Account</option>
                      <option>KYC Verification</option>
                      <option>Transfers</option>
                      <option>Debit &amp; Credit Cards</option>
                      <option>Other</option>
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="sup-msg">Message</label>
                  <textarea id="sup-msg" name="message" rows={4} required />
                </div>
                <button type="submit">Send Message</button>
              </fieldset>
            </form>
          </section>
        )}

        {/* ================= OWNER LOGIN / FIRST-RUN SETUP ================= */}
        {route === 'owner-login' && (
          <section id="owner-login" className="page-card auth-card">
            {!publicConfig.ownerClaimed && !publicConfig.configuredViaEnv ? (
              <>
                <h2>Claim Owner Control</h2>
                <div className="notice-box">
                  No Owner Control credentials have been configured yet. Create your private owner
                  username, password, and 6-digit security code below to lock Owner Control to
                  yourself.
                </div>
                <form id="owner-setup-form" onSubmit={handleOwnerSetup}>
                  <div className="form-row">
                    <label htmlFor="setup-owner-user">Choose owner username (3+ characters)</label>
                    <input
                      type="text"
                      id="setup-owner-user"
                      name="owner_username"
                      minLength={3}
                      required
                      autoComplete="username"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="setup-owner-pass">Choose owner password (8+ characters)</label>
                    <input
                      type="password"
                      id="setup-owner-pass"
                      name="owner_password"
                      minLength={8}
                      required
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="setup-owner-code">Choose 6-digit security code</label>
                    <input
                      type="text"
                      id="setup-owner-code"
                      name="owner_code"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                    />
                  </div>
                  <button type="submit">Claim &amp; Open Owner Control</button>
                </form>
              </>
            ) : (
              <>
                <h2>Owner Control Login</h2>
                <div className="notice-box">
                  Restricted to the bank owner to manage accounts, credit/debit simulated balances,
                  review KYC submissions, and adjust card limits.
                </div>
                <form id="owner-login-form" onSubmit={handleOwnerLogin}>
                  <div className="form-row">
                    <label htmlFor="owner-user">Owner username</label>
                    <input
                      type="text"
                      id="owner-user"
                      name="owner_username"
                      required
                      autoComplete="username"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="owner-pass">Owner password</label>
                    <input
                      type="password"
                      id="owner-pass"
                      name="owner_password"
                      required
                      autoComplete="current-password"
                    />
                  </div>
                  <div className="form-row">
                    <label htmlFor="owner-code">6-digit security code</label>
                    <input
                      type="text"
                      id="owner-code"
                      name="owner_code"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                    />
                  </div>
                  <button type="submit">Enter Owner Panel</button>
                </form>
              </>
            )}
          </section>
        )}

        {/* ================= OWNER PANEL ================= */}
        {route === 'owner-panel' && ownerOn && ownerToken && ownerState && (
          <OwnerPanel
            ownerState={ownerState}
            ownerToken={ownerToken}
            activeTab={ownerTab}
            setActiveTab={tab => {
              setOwnerTab(tab);
              window.location.hash = `#owner-${tab}`;
            }}
            onOwnerStateUpdate={setOwnerState}
            onRefreshOwner={refreshOwnerState}
            toast={toast}
            showAlert={showAlert}
            showConfirm={showConfirm}
            showPrompt={showPrompt}
            onOwnerLogout={handleOwnerLogout}
          />
        )}
      </main>

      {/* ================= FOOTER ================= */}
      <footer className="site-footer">
        <p>
          YourNextDoor Online Bank — Built as a hands-on learning and practice project to showcase
          modern online banking design (not a real bank; all accounts use practice balances with no
          real money).
        </p>
        <nav className="footer-links" aria-label="Footer navigation">
          <a href="#home">Home</a>
          <a href="#support">Support</a>
          <a href="#register">Open Account</a>
          <a href={ownerOn ? '#owner-overview' : '#owner-login'}>Owner Control</a>
        </nav>
      </footer>

      {/* ================= TOASTS ================= */}
      {toasts.length > 0 && (
        <div id="toast" role="status">
          {toasts.map(t => (
            <div key={t.id} className={`toast ${t.type}`}>
              {t.msg}
            </div>
          ))}
        </div>
      )}

      {/* ================= MODAL ================= */}
      {modal && (
        <div className="db-modal-backdrop" role="dialog" aria-modal="true">
          <div className="db-modal">
            <pre>{modal.message}</pre>
            {modal.kind === 'prompt' && (
              <div className="form-row">
                <input
                  type={modal.inputType || 'password'}
                  inputMode={modal.inputType === 'text' ? 'text' : 'numeric'}
                  maxLength={modal.inputType === 'text' ? 120 : 4}
                  autoFocus
                  value={modal.inputValue ?? ''}
                  onChange={e =>
                    setModal(prev => (prev ? { ...prev, inputValue: e.target.value } : null))
                  }
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      const val = modal.inputValue ?? '';
                      setModal(null);
                      modal.resolve(val);
                    }
                  }}
                />
              </div>
            )}
            <div className="db-modal-actions">
              {modal.kind !== 'alert' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const res = modal.kind === 'confirm' ? false : null;
                    setModal(null);
                    modal.resolve(res);
                  }}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  const res =
                    modal.kind === 'confirm'
                      ? true
                      : modal.kind === 'prompt'
                      ? modal.inputValue ?? ''
                      : undefined;
                  setModal(null);
                  modal.resolve(res);
                }}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
