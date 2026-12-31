import { resolve } from '../cart/logic';
import { cart } from '../cart/store';
import { breadcrumbs, productCard, sendViaTelegram } from '../components/ui';
import { resolveMarketing } from '../shared/theme';
import { html, $ } from '../utils/dom';
import { asset, faNum, money } from '../utils/format';
import { buildOrder, newOrderId, renderOrderMessage, validateOrderInput } from '../shared/order';
import { makeFmt, orderTemplate, PAY_INFO, SHOP_API, submitOrder } from '../services/orders';
import type { PageFn } from './types';

/** Set after a successful order so the confirmation survives the cart being emptied (and re-rendered). */
let done: { id?: string; message?: string } | null = null;

export const cartPage: PageFn = ({ products, settings: s }) => {
  const { items, subtotal, count } = resolve(cart.lines, products);
  const mk = resolveMarketing(s), fs = mk.freeShipping;
  const inCart = new Set(items.map((i) => i.product.id));
  const cross = mk.crossSell && items.length ? products.filter((p) => p.available && !inCart.has(p.id) && (p.bestSeller || p.featured)).slice(0, 4) : [];
  if (done) {
    const d = done;
    return {
      title: `سفارش | ${s.brandName}`,
      view: html`<section class="wrap"><div class="panel done">
        ${d.id ? html`<h1>سفارش شما ثبت شد ✓</h1><p>کد پیگیری: <strong dir="ltr">${d.id}</strong></p><p>نتیجه بررسی در تلگرام به شما خبر داده می‌شود.</p>`
          : html`<h1>پیام سفارش آماده است</h1><p>پیام کپی و تلگرام باز شد؛ آن را ارسال کنید.</p><div class="summary-box">${d.message}</div>`}
        <a class="btn primary" href="#/shop" id="dback">بازگشت به فروشگاه</a></div></section>`,
      mount(root, signal) { $('#dback', root)?.addEventListener('click', () => { done = null; }, { signal }); },
    };
  }
  return {
    title: `سبد خرید | ${s.brandName}`,
    view: html`${breadcrumbs([['خانه', '#/'], ['سبد خرید']])}
    <section class="wrap"><h1>سبد خرید</h1>
    ${items.length === 0 ? html`<div class="empty"><p>سبد خرید شما خالی است.</p><a class="btn primary" href="#/shop">مشاهده محصولات</a></div>` : html`
      <div class="cart-layout">
        <div>${items.map((i) => html`<div class="cart-row">
          <img src="${asset(i.product.images[0] ?? '')}" alt="${i.product.name}" width="84" height="84" />
          <div><a href="#/product/${i.product.id}"><strong>${i.product.name}</strong></a><p class="muted">${money(i.unit, s.currency)}</p>
            <div class="qty"><button type="button" data-dec="${i.product.id}" aria-label="کم کردن">−</button><span aria-live="polite" class="visually-hidden">تعداد</span><input type="number" min="1" max="99" value="${i.qty}" data-qty="${i.product.id}" aria-label="تعداد ${i.product.name}" /><button type="button" data-inc="${i.product.id}" aria-label="زیاد کردن">+</button></div></div>
          <div><strong>${money(i.total, s.currency)}</strong><p><button class="btn danger sm" type="button" data-del="${i.product.id}">حذف</button></p></div></div>`)}
        </div>
        <aside class="panel sum" aria-label="خلاصه سفارش">
          <div class="row"><span>تعداد کل</span><strong>${faNum(count)}</strong></div>
          <div class="row"><span>جمع جزء</span><strong>${money(subtotal, s.currency)}</strong></div>
          ${fs.enabled && fs.threshold > 0 ? html`<div class="freeship"><p>${subtotal >= fs.threshold ? 'ارسال این سفارش رایگان است 🎉' : `${money(fs.threshold - subtotal, s.currency)} تا ارسال رایگان`}</p><div class="meter"><i style="--w:${Math.min(100, Math.round((subtotal / fs.threshold) * 100))}%"></i></div></div>` : ''}
          <form id="co" class="co" novalidate>
            <label>نام و نام خانوادگی<input name="name" autocomplete="name" maxlength="80" required /></label>
            <label>شماره تماس<input name="phone" type="tel" autocomplete="tel" dir="ltr" required /></label>
            <label>آدرس${s.orders?.requireAddress ? '' : ' (اختیاری)'}<textarea name="address" maxlength="400" autocomplete="street-address"></textarea></label>
            <label>کدپستی (اختیاری)<input name="postalCode" inputmode="numeric" dir="ltr" maxlength="12" /></label>
            <label>توضیحات (اختیاری)<textarea name="notes" maxlength="500"></textarea></label>
            ${SHOP_API ? html`<p class="notice">${PAY_INFO}</p><label>تصویر رسید واریز<input name="receipt" type="file" accept="image/jpeg,image/png" required /></label>` : ''}
            <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
            <p class="errors" id="co-err" role="alert" hidden></p>
            <div id="login" hidden></div>
            <button class="btn primary" type="submit" id="co-go">ثبت سفارش</button>
          </form>
        </aside></div>`}
    ${cross.length ? html`<h2>پیشنهاد برای شما</h2><div class="grid">${cross.map((p) => productCard(p, s.currency))}</div>` : ''}
    </section>`,
    mount(root, signal) {
      root.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!b) return;
        const d = b.dataset;
        const line = (id?: string) => cart.lines.find((l) => l.id === id);
        if (d.inc) cart.setQty(d.inc, (line(d.inc)?.qty ?? 0) + 1);
        else if (d.dec) cart.setQty(d.dec, (line(d.dec)?.qty ?? 2) - 1);
        else if (d.del) cart.remove(d.del);
      }, { signal });
      root.addEventListener('submit', (e) => {
        const f = (e.target as HTMLElement).closest<HTMLFormElement>('#co');
        if (!f) return;
        e.preventDefault();
        const d = new FormData(f);
        const v = (k: string) => String(d.get(k) ?? '').trim();
        const payload = { customer: { name: v('name'), phone: v('phone'), address: v('address'), notes: v('notes'), postalCode: v('postalCode'), telegram: '' }, items: cart.lines.map((l) => ({ id: l.id, qty: l.qty })), website: v('website') };
        const err = $('#co-err', root)!, go = $('#co-go', root) as HTMLButtonElement;
        const show = (m: string) => { err.textContent = m; err.hidden = !m; };
        const errs = validateOrderInput(payload, s.orders?.requireAddress ?? false);
        const receipt = d.get('receipt');
        if (SHOP_API && !(receipt instanceof File && receipt.size)) errs.push('تصویر رسید را انتخاب کنید.');
        if (errs.length) return show(errs.join(' '));
        const finish = (next: NonNullable<typeof done>) => { done = next; cart.clear(); window.scrollTo(0, 0); };
        if (!SHOP_API) {
          const r = buildOrder(payload, products, { id: newOrderId(Date.now(), crypto.getRandomValues(new Uint8Array(6))), now: new Date().toISOString(), currency: s.currency, requireAddress: s.orders?.requireAddress ?? false });
          if (!r.order) return show(r.errors.join(' '));
          const message = renderOrderMessage(orderTemplate(s), r.order, s.brandName, makeFmt(s.currency));
          void sendViaTelegram(message, s);
          return finish({ message });
        }
        show(''); go.disabled = true; go.textContent = 'در حال ثبت…';
        submitOrder(payload, receipt as File, $('#login', root)!, signal)
          .then((id) => finish({ id }))
          .catch((x) => { show(x instanceof Error ? x.message : 'ثبت سفارش انجام نشد.'); go.disabled = false; go.textContent = 'ثبت سفارش'; });
      }, { signal });
      root.addEventListener('change', (e) => {
        const i = e.target as HTMLInputElement;
        if (i.dataset.qty) cart.setQty(i.dataset.qty, Number(i.value));
      }, { signal });
    },
  };
};
