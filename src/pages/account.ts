import { api, login, session, signOut, SHOP_API } from '../services/orders';
import { html, mount, $ } from '../utils/dom';
import { dateFa, money } from '../utils/format';
import type { PageFn } from './types';

interface Me {
  profile: { name: string; username: string | null };
  orders: { id: string; status: string; reason: string | null; created: number; data: { total: number; currency: string; items: { name: string; qty: number }[] } }[];
}
const STATUS: Record<string, string> = { pending: 'در انتظار بررسی', approved: 'تأیید شده', rejected: 'رد شده' };

export const account: PageFn = ({ settings: s }) => ({
  title: `حساب من | ${s.brandName}`,
  view: html`<section class="wrap"><h1>حساب من</h1><div class="panel" id="acc"></div></section>`,
  mount(root, signal) {
    const box = $('#acc', root)!;
    const guest = (msg = '') => {
      mount(box, html`<p>${msg || 'برای دیدن سفارش‌ها با تلگرام وارد شوید.'}</p><button class="btn primary tg-go" type="button" id="in">✈ ورود با تلگرام</button><div id="login" hidden></div>`);
      $('#in', box)?.addEventListener('click', (e) => {
        const b = e.target as HTMLButtonElement; b.disabled = true;
        login($('#login', box)!, signal).then(show).catch((x: Error) => { if (!signal.aborted) guest(x.message); });
      }, { signal });
    };
    const show = async () => {
      if (!session()) return guest();
      try {
        const me = (await api('/me', { method: 'GET', headers: { Authorization: `Bearer ${session()}` } })) as Me;
        if (signal.aborted) return;
        try { localStorage.setItem('candle-name', me.profile.name.split(' ')[0] ?? ''); } catch { /* storage blocked */ }
        window.dispatchEvent(new Event('candle-auth'));
        mount(box, html`<h2>${me.profile.name}</h2>${me.profile.username ? html`<p dir="ltr">@${me.profile.username}</p>` : ''}
          ${me.orders.length ? me.orders.map((o) => html`<div class="summary-box"><strong dir="ltr">${o.id}</strong> — ${STATUS[o.status] ?? o.status}
            <br>${o.data.items.map((i) => `${i.name} × ${i.qty}`).join('، ')}
            <br>${money(o.data.total, o.data.currency)} · ${dateFa(new Date(o.created * 1000).toISOString())}
            ${o.reason && o.status === 'rejected' ? html`<br>دلیل: ${o.reason}` : ''}</div>`) : html`<p>هنوز سفارشی ندارید.</p>`}
          <button class="btn ghost" type="button" id="out">خروج</button>`);
        $('#out', box)?.addEventListener('click', () => void signOut().then(() => guest()), { signal });
      } catch (x) { if (!signal.aborted) guest((x as Error).message); }
    };
    if (!SHOP_API) mount(box, html`<p>ورود هنوز فعال نشده است.</p>`);
    else void show();
  },
});
