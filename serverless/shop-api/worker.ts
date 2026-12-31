import { buildOrder, newOrderId } from '../../src/shared/order';

interface Env { DB: any; RECEIPTS: any; ALLOWED_ORIGIN: string; SITE_URL: string; BOT_USERNAME: string; ADMIN_IDS: string; BOT_TOKEN: string; BOT_API_SECRET: string }
class Fail extends Error { constructor(readonly status: number, m: string) { super(m); } }
const now = () => Math.floor(Date.now() / 1000);
const rand = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const q = (e: Env, sql: string, ...a: unknown[]) => e.DB.prepare(sql).bind(...a);

async function tg(e: Env, method: string, body: FormData | object): Promise<boolean> {
  const form = body instanceof FormData;
  try {
    const r = await fetch(`https://api.telegram.org/bot${e.BOT_TOKEN}/${method}`, { method: 'POST', body: form ? body : JSON.stringify(body), headers: form ? {} : { 'Content-Type': 'application/json' } });
    return r.ok;
  } catch { return false; }
}

async function notifyAdmins(e: Env, id: string) {
  const o = await q(e, 'SELECT o.*, u.username FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?', id).first();
  const d = JSON.parse(o.data), file = await e.RECEIPTS.get(o.receipt);
  const blob = await file.blob();
  const text = [`سفارش ${id}`, `نام: ${d.customer.name}`, `تلگرام: ${o.username ? '@' + o.username : o.user_id}`, `تماس: ${d.customer.phone}`, `نشانی: ${d.customer.address}`, `کدپستی: ${d.customer.postalCode}`, `توضیحات: ${d.customer.notes}`,
    ...d.items.map((i: any) => `${i.name} × ${i.qty} — ${i.unit} = ${i.total}`), `جمع: ${d.total} ${d.currency}`, `تاریخ: ${d.createdAt}`].join('\n');
  let sent = false;
  for (const chat of e.ADMIN_IDS.split(',')) {
    const f = new FormData();
    f.set('chat_id', chat.trim()); f.set('document', blob, o.receipt); f.set('caption', `رسید ${id}`);
    const ok = await tg(e, 'sendDocument', f) && await tg(e, 'sendMessage', { chat_id: chat.trim(), text, reply_markup: { inline_keyboard: [[{ text: '✅ تأیید سفارش', callback_data: `a:${id}` }, { text: '❌ رد سفارش', callback_data: `r:${id}` }]] } });
    sent = sent || ok;
  }
  if (sent) await q(e, 'UPDATE orders SET admin_sent=1 WHERE id=?', id).run();
}

async function user(req: Request, e: Env): Promise<number> {
  const t = req.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
  const s = await q(e, 'SELECT user_id FROM sessions WHERE hash=? AND expires>?', await sha(t), now()).first();
  if (!s) throw new Fail(401, 'ابتدا وارد شوید.');
  return s.user_id;
}

async function botRoute(path: string, b: any, e: Env) {
  if (path === '/bot/login/peek' || path === '/bot/login/confirm') {
    const l = await q(e, 'SELECT code FROM logins WHERE token=? AND user_id IS NULL AND expires>?', b.token, now()).first();
    if (!l) throw new Fail(410, 'لینک منقضی شده است.');
    if (path.endsWith('confirm')) {
      await q(e, 'INSERT INTO users VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username', b.user.id, b.user.name, b.user.username).run();
      await q(e, 'UPDATE logins SET user_id=? WHERE token=? AND user_id IS NULL', b.user.id, b.token).run();
    }
    return { code: l.code };
  }
  if (!e.ADMIN_IDS.split(',').map((x) => x.trim()).includes(String(b.admin_id))) throw new Fail(403, 'مجاز نیستید.');
  if (path === '/bot/retry') {
    const { results } = await q(e, "SELECT id FROM orders WHERE status='pending' ORDER BY created LIMIT 5").all();
    for (const o of results) await notifyAdmins(e, o.id);
    return { count: results.length };
  }
  if (path !== '/bot/decide' || !['approved', 'rejected'].includes(b.status)) throw new Fail(404, 'پیدا نشد.');
  // Only the first decision wins; a repeat call can only retry the customer message.
  await q(e, "UPDATE orders SET status=?, reason=?, admin_id=?, decided=? WHERE id=? AND status='pending'", b.status, String(b.reason ?? '').slice(0, 300), b.admin_id, now(), b.id).run();
  const o = await q(e, 'SELECT * FROM orders WHERE id=?', b.id).first();
  if (!o) throw new Fail(404, 'سفارش پیدا نشد.');
  let notified = !!o.user_sent;
  if (!notified) {
    const text = o.status === 'approved' ? `✅ سفارش ${o.id} تأیید شد. مبلغ: ${JSON.parse(o.data).total}` : `❌ سفارش ${o.id} رد شد.${o.reason ? '\nدلیل: ' + o.reason : ''}`;
    notified = await tg(e, 'sendMessage', { chat_id: o.user_id, text });
    if (notified) await q(e, 'UPDATE orders SET user_sent=1 WHERE id=?', o.id).run();
  }
  return { status: o.status, notified };
}

async function route(req: Request, e: Env, ctx: any): Promise<unknown> {
  const path = new URL(req.url).pathname;
  if (Number(req.headers.get('Content-Length') ?? 0) > 6_000_000) throw new Fail(413, 'فایل بزرگ است.');
  if (path.startsWith('/bot/')) {
    if (req.headers.get('X-Bot-Secret') !== e.BOT_API_SECRET) throw new Fail(403, 'مجاز نیست.');
    return botRoute(path, await req.json(), e);
  }
  if (req.headers.get('Origin') !== e.ALLOWED_ORIGIN) throw new Fail(403, 'مبدأ مجاز نیست.');
  if (path === '/auth/start' && req.method === 'POST') {
    const token = rand(), verifier = rand(), code = String(1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 9000);
    await q(e, 'DELETE FROM logins WHERE expires<?', now()).run();
    await q(e, 'INSERT INTO logins VALUES(?,?,?,NULL,?)', token, await sha(verifier), code, now() + 300).run();
    return { url: `https://t.me/${e.BOT_USERNAME}?start=${token}`, token, verifier, code };
  }
  if (path === '/auth/finish' && req.method === 'POST') {
    const b: any = await req.json();
    const l = await q(e, 'DELETE FROM logins WHERE token=? AND verifier=? AND user_id IS NOT NULL AND expires>? RETURNING user_id', b.token, await sha(String(b.verifier)), now()).first();
    if (!l) return { pending: true };
    const session = rand();
    await q(e, 'INSERT INTO sessions VALUES(?,?,?)', await sha(session), l.user_id, now() + 7 * 86400).run();
    return { session };
  }
  const uid = await user(req, e);
  if (path === '/auth/logout' && req.method === 'POST') {
    await q(e, 'DELETE FROM sessions WHERE user_id=?', uid).run();
    return { ok: true };
  }
  if (path === '/me') {
    const profile = await q(e, 'SELECT * FROM users WHERE id=?', uid).first();
    const { results } = await q(e, 'SELECT id,data,status,reason,created,decided FROM orders WHERE user_id=? ORDER BY created DESC LIMIT 50', uid).all();
    return { profile, orders: results.map((o: any) => ({ ...o, data: JSON.parse(o.data) })) };
  }
  if (path === '/orders' && req.method === 'POST') {
    const f = await req.formData(), file: any = f.get('receipt'), idem = String(f.get('idempotencyKey') ?? '');
    if (idem.length < 16 || idem.length > 64) throw new Fail(400, 'درخواست نامعتبر است.');
    const old = await q(e, 'SELECT id FROM orders WHERE user_id=? AND idem=?', uid, idem).first();
    if (old) return { id: old.id };
    const n = await q(e, 'SELECT COUNT(*) n FROM orders WHERE user_id=? AND created>?', uid, now() - 600).first();
    if (n.n >= 5) throw new Fail(429, 'کمی بعد دوباره تلاش کنید.');
    if (!file?.arrayBuffer || file.size > 5_000_000) throw new Fail(422, 'تصویر رسید (حداکثر ۵ مگابایت) لازم است.');
    const h = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const ext = h[0] === 0xff && h[1] === 0xd8 ? 'jpg' : h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e ? 'png' : null;
    if (!ext || !/\.(jpe?g|png)$/i.test(file.name) || file.type !== `image/${ext === 'jpg' ? 'jpeg' : 'png'}`) throw new Fail(422, 'فقط JPG یا PNG.');
    const [products, settings]: any[] = await Promise.all(['products', 'settings'].map(async (x) => {
      const r = await fetch(`${e.SITE_URL}/data/${x}.json`, { cf: { cacheTtl: 60 } } as any);
      if (!r.ok) throw new Fail(502, 'سرویس در دسترس نیست.');
      return r.json();
    }));
    if (settings.orders && !settings.orders.enabled) throw new Fail(403, 'ثبت سفارش غیرفعال است.');
    let input: unknown;
    try { input = JSON.parse(String(f.get('order'))); } catch { throw new Fail(400, 'JSON نامعتبر است.'); }
    const id = newOrderId(Date.now(), crypto.getRandomValues(new Uint8Array(6)));
    const { order, errors } = buildOrder(input, products, { id, now: new Date().toISOString(), currency: settings.currency, requireAddress: settings.orders?.requireAddress ?? false });
    if (!order) throw new Fail(422, errors.join(' '));
    const key = `${id}.${ext}`;
    await e.RECEIPTS.put(key, await file.arrayBuffer());
    await q(e, 'INSERT INTO orders(id,user_id,idem,data,receipt,created) VALUES(?,?,?,?,?,?)', id, uid, idem, JSON.stringify(order), key, now()).run();
    ctx.waitUntil(notifyAdmins(e, id));
    return { id, total: order.total };
  }
  throw new Fail(404, 'پیدا نشد.');
}

export default {
  async fetch(req: Request, e: Env, ctx: any) {
    const headers = { 'Access-Control-Allow-Origin': e.ALLOWED_ORIGIN, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try { return new Response(JSON.stringify(await route(req, e, ctx)), { headers }); }
    catch (x) {
      const f = x instanceof Fail ? x : new Fail(500, 'خطای داخلی.');
      return new Response(JSON.stringify({ error: f.message }), { status: f.status, headers });
    }
  },
};
