import { DEFAULT_TEMPLATE, type Fmt, type OrderInput } from '../shared/order';
import type { Settings } from '../shared/types';
import { dateFa, faNum, money } from '../utils/format';

/** آدرس Railway از متغیر ORDERS_API_URL گیت‌هاب خوانده می‌شود. اطلاعات کارت را اینجا بنویسید. */
export const SHOP_API = (import.meta.env.VITE_ORDERS_API_URL ?? '').replace(/\/$/, '');
export const PAY_INFO = 'مبلغ را به کارت ………… به نام ………… واریز کنید.';

export const orderTemplate = (s: Settings) => s.orders?.messageTemplate?.trim() || DEFAULT_TEMPLATE;
export const makeFmt = (cur: string): Fmt => ({ money: (n) => money(n, cur), num: faNum, date: dateFa });

const KEY = 'candle-session';
export const session = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
const write = (v: string) => { try { localStorage.setItem(KEY, v); if (!v) localStorage.removeItem('candle-name'); } catch { /* storage blocked */ } window.dispatchEvent(new Event('candle-auth')); };

export async function api(path: string, init: RequestInit) {
  let r: Response;
  try { r = await fetch(SHOP_API + path, { method: 'POST', ...init }); }
  catch { throw new Error('اتصال به سرور برقرار نشد.'); }
  if (r.status === 401) write('');
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? 'خطای سرور.');
  return b;
}

export async function login(box: HTMLElement, signal: AbortSignal): Promise<string> {
  const a = await api('/auth/start', {});
  const el = (tag: string, cls: string, text = '') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
  const link = el('a', 'btn primary tg-go', '✈ باز کردن تلگرام') as HTMLAnchorElement;
  link.href = a.url; link.target = '_blank'; link.rel = 'noopener';
  const steps = el('ol', 'login-steps');
  steps.append(...['دکمه زیر را بزنید و در ربات Start را انتخاب کنید.', 'کد ربات را با کد زیر مقایسه و ورود را تأیید کنید.', 'به همین صفحه برگردید.'].map((t) => el('li', '', t)));
  const card = el('div', 'login-card');
  const wait = el('p', 'login-wait', 'در انتظار تأیید شما…');
  wait.setAttribute('role', 'status');
  card.append(steps, el('strong', 'login-code', String(a.code)), link, wait);
  box.replaceChildren(card); box.hidden = false;
  for (let i = 0; i < 150 && !signal.aborted; i++) {
    await new Promise((ok) => setTimeout(ok, 2000));
    const f = await api('/auth/finish', { body: JSON.stringify({ token: a.token, verifier: a.verifier }) });
    if (f.session) { box.hidden = true; write(f.session); return f.session; }
  }
  throw new Error('ورود انجام نشد؛ دوباره «ثبت سفارش» را بزنید.');
}

let idem = '';
export async function submitOrder(payload: OrderInput, receipt: File, box: HTMLElement, signal: AbortSignal): Promise<string> {
  const token = session() || (await login(box, signal));
  idem ||= crypto.randomUUID();
  const body = new FormData();
  body.set('order', JSON.stringify(payload)); body.set('receipt', receipt); body.set('idempotencyKey', idem);
  const r = await api('/orders', { body, headers: { Authorization: `Bearer ${token}` } });
  idem = '';
  return r.id;
}

export async function signOut() {
  try { await api('/auth/logout', { headers: { Authorization: `Bearer ${session()}` } }); } catch { /* clear locally anyway */ }
  write('');
}
