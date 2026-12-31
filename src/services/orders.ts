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
const write = (v: string) => { try { localStorage.setItem(KEY, v); } catch { /* storage blocked */ } };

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
  const link = document.createElement('a');
  link.href = a.url; link.target = '_blank'; link.rel = 'noopener';
  link.textContent = `برای ورود، اینجا را بزنید و در تلگرام کد ${a.code} را تأیید کنید.`;
  box.replaceChildren(link); box.hidden = false;
  for (let i = 0; i < 150 && !signal.aborted; i++) {
    await new Promise((ok) => setTimeout(ok, 2000));
    const f = await api('/auth/finish', { body: JSON.stringify({ token: a.token, verifier: a.verifier }) });
    if (f.session) { box.hidden = true; write(f.session); return f.session; }
  }
  throw new Error('ورود انجام نشد؛ دوباره «ثبت سفارش» را بزنید.');
}

let idem = '';
export async function submitOrder(payload: OrderInput, receipt: File, box: HTMLElement, signal: AbortSignal): Promise<string> {
  const session = session() || (await login(box, signal));
  idem ||= crypto.randomUUID();
  const body = new FormData();
  body.set('order', JSON.stringify(payload)); body.set('receipt', receipt); body.set('idempotencyKey', idem);
  const r = await api('/orders', { body, headers: { Authorization: `Bearer ${session}` } });
  idem = '';
  return r.id;
}

export async function signOut() {
  try { await api('/auth/logout', { headers: { Authorization: `Bearer ${session()}` } }); } catch { /* clear locally anyway */ }
  write('');
}
