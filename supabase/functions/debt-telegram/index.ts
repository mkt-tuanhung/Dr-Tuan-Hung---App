// ============================================================
// debt-telegram — CÔNG NỢ vào nhóm Telegram
//  1) NHẮC 3 ngày / lần (supabase/debt_reminder_group.sql)
//  2) BÁO NGAY khi Kế toán / Admin xác nhận đủ, ghi / cập nhật công nợ: {"log_id": id dòng surgery_payment_logs}
//     (supabase/debt_event_telegram.sql). Mỗi dòng chỉ gửi 1 lần (tg_sent_at).
// Tin CHỈ có công nợ từng khách — KHÔNG có lãi lỗ, doanh thu, chi phí.
// Cron 'debt-remind-group' gọi 8:30 sáng mỗi ngày; chỉ gửi khi debt_reminder_due() trả danh sách (đã 3 ngày chưa nhắc).
// Gửi xong mới đánh dấu đã nhắc -> Telegram lỗi thì sáng hôm sau gửi lại.
// {"check":true}: chỉ kiểm tra bot có trong nhóm và gửi được không, KHÔNG gửi tin.
// Deploy: Verify JWT = ON (cron gọi bằng anon key). Secrets có sẵn: TELEGRAM_BOT_TOKEN. Nhóm: clinic_settings.debt_tg_chat_id.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') || '';
const APP_URL = (Deno.env.get('APP_URL') || 'https://dr-tuan-hung-app-web-ujkb.vercel.app').replace(/\/+$/, '');
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const vnd = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
const dmy = (d: string) => String(d).slice(0, 10).split('-').reverse().join('/');

type Debt = { appointment_id: string; customer_name: string; debt_amount: number; due_date: string; late: number; sale_id: string | null; sale: string | null; tg: string | null };

async function api(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
}

// Dựng tin: đầu tin + từng sale; quá 3.800 ký tự thì tách tin (Telegram tối đa 4.096)
export function buildMessages(debts: Debt[]): string[] {
  const sum = (l: Debt[]) => l.reduce((s, d) => s + Number(d.debt_amount), 0);
  const late = debts.filter((d) => d.late > 0).length;
  const lines = ['💰 <b>NHẮC CÔNG NỢ</b>', `Còn <b>${debts.length} khách</b> chưa trả đủ, tổng <b>${vnd(sum(debts))}</b>${late ? ` (${late} khách quá hạn)` : ''}`];
  const groups = new Map<string, Debt[]>();
  for (const d of debts) { const k = d.sale_id || ''; groups.set(k, [...(groups.get(k) || []), d]); }
  for (const list of groups.values()) {
    const { sale, tg } = list[0];
    // telegram_chat_id của nhân sự = id Telegram cá nhân -> gắn tên để sale nhận thông báo trong nhóm
    const who = !sale ? 'Chưa có sale phụ trách' : /^\d+$/.test(String(tg || '')) ? `<a href="tg://user?id=${tg}">${esc(sale)}</a>` : `<b>${esc(sale)}</b>`;
    lines.push('', `👤 ${who}: ${list.length} khách, ${vnd(sum(list))}`);
    for (const d of list) lines.push(`• ${esc(d.customer_name)}: <b>${vnd(Number(d.debt_amount))}</b>, hẹn trả ${dmy(d.due_date)}${d.late > 0 ? ` ⚠️ quá hạn ${d.late} ngày` : ''}`);
  }
  const out: string[] = [''];
  for (const l of lines) {
    if (out[out.length - 1].length + l.length > 3800) out.push('');
    out[out.length - 1] += (out[out.length - 1] ? '\n' : '') + l;
  }
  return out.map((t) => t.trim()).filter(Boolean);
}

const BUTTON = { reply_markup: { inline_keyboard: [[{ text: '🔎 Mở Công nợ', url: `${APP_URL}/?tab=finance&focus=cong_no` }]] } };
// Nhóm được nâng cấp lên supergroup -> Telegram đổi mã nhóm: lưu mã mới rồi gửi lại
async function sendGroup(chat: string, text: string, extra: Record<string, unknown> = {}) {
  const send = (id: string) => api('sendMessage', { chat_id: id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  let r = await send(chat);
  const moved = r?.parameters?.migrate_to_chat_id;
  if (!r?.ok && moved) {
    await db.from('clinic_settings').update({ debt_tg_chat_id: String(moved) }).eq('debt_tg_chat_id', chat);
    chat = String(moved); r = await send(chat);
  }
  return { ok: !!r?.ok, chat, error: r?.description || 'Telegram lỗi' };
}

type Log = { id: string; appointment_id: string; status: string; revenue: number; debt_amount: number; due_date: string | null; note: string | null; created_at: string };
const person = (p: { full_name?: string; telegram_chat_id?: string } | null) => !p?.full_name ? ''
  : /^\d+$/.test(String(p.telegram_chat_id || '')) ? `<a href="tg://user?id=${p.telegram_chat_id}">${esc(p.full_name)}</a>` : `<b>${esc(p.full_name)}</b>`;

// null = xác nhận lại y hệt lần trước -> không báo
// deno-lint-ignore no-explicit-any
export function eventMessage(log: Log, prev: Log | null, appt: any, by: string | null): string | null {
  const debt = Number(log.debt_amount) || 0, old = prev?.status === 'debt' ? Number(prev.debt_amount) || 0 : 0;
  if (prev && prev.status === log.status && Number(prev.revenue) === Number(log.revenue) && Number(prev.debt_amount) === Number(log.debt_amount)
    && (prev.due_date || '') === (log.due_date || '') && (prev.note || '') === (log.note || '')) return null;
  const line = (k: string, v: string) => (v ? `\n• ${k}: ${v}` : '');
  const head = log.status === 'paid' ? '✅ <b>ĐÃ THANH TOÁN ĐỦ</b>' : old ? '🔄 <b>CẬP NHẬT CÔNG NỢ</b>' : '🧾 <b>GHI CÔNG NỢ</b>';
  const paidMore = old - debt;
  return head + line('Khách', `<b>${esc(appt?.customer_name)}</b>`) + line('Dịch vụ', esc(String(appt?.service || '').slice(0, 300)))
    + (log.status === 'paid'
      ? line('Đã trả nốt', old ? vnd(old) : '')
      : line('Còn nợ', `<b>${vnd(debt)}</b>${old && old !== debt ? ` (trước đó ${vnd(old)})` : ''}`)
        + line('Vừa trả thêm', old && paidMore > 0 ? vnd(paidMore) : '')
        + line('Hẹn trả', `${dmy(log.due_date || '')}${prev?.due_date && prev.due_date !== log.due_date ? ` (trước đó ${dmy(prev.due_date)})` : ''}`))
    + line('Ghi chú', esc(String(log.note || '').slice(0, 500))) + line('Sale phụ trách', person(appt?.sale?.full_name ? appt.sale : appt?.telesale)) + line('Người xác nhận', esc(by));
}

async function sendEvent(id: string, chat: string) {
  // Nhận việc: chỉ 1 lần gọi được gửi dòng này
  const { data: got, error: readErr } = await db.from('surgery_payment_logs').update({ tg_sent_at: new Date().toISOString() }).eq('id', id).is('tg_sent_at', null)
    .select('id, appointment_id, status, revenue, debt_amount, due_date, note, created_at, by:profiles!created_by(full_name), appt:customer_appointments!appointment_id(customer_name, service, sale:profiles!sale_id(full_name, telegram_chat_id), telesale:profiles!telesale_id(full_name, telegram_chat_id))');
  if (readErr) { console.error('debt-telegram event', readErr.message); return { ok: false, error: readErr.message, chat }; }
  // deno-lint-ignore no-explicit-any
  const log = got?.[0] as any;
  if (!log) return { ok: true, sent: 0, chat };
  const { data: before } = await db.from('surgery_payment_logs').select('id, appointment_id, status, revenue, debt_amount, due_date, note, created_at')
    .eq('appointment_id', log.appointment_id).lt('created_at', log.created_at).order('created_at', { ascending: false }).limit(1);
  const text = eventMessage(log, (before?.[0] as Log) || null, log.appt, log.by?.full_name || null);
  if (!text) return { ok: true, sent: 0, chat };
  const r = await sendGroup(chat, text, BUTTON);
  if (!r.ok) { await db.from('surgery_payment_logs').update({ tg_sent_at: null }).eq('id', id); console.error('debt-telegram event', r.error); return { ok: false, error: r.error, chat: r.chat }; }
  return { ok: true, sent: 1, chat: r.chat };
}

Deno.serve(async (req) => {
  try {
    if (!TOKEN) return json({ ok: false, error: 'Thiếu secret TELEGRAM_BOT_TOKEN' });
    const body = await req.json().catch(() => ({}));
    const { data: cfg, error: cfgErr } = await db.from('clinic_settings').select('debt_tg_chat_id, debt_tg_enabled').limit(1).maybeSingle();
    if (cfgErr) return json({ ok: false, error: cfgErr.message });
    let chat = String(cfg?.debt_tg_chat_id || '');
    if (!chat) return json({ ok: false, error: 'Chưa đặt clinic_settings.debt_tg_chat_id' });

    if (body?.check) {
      const me = await api('getMe', {});
      const m = await api('getChatMember', { chat_id: chat, user_id: me?.result?.id });
      return json({ ok: !!m?.ok, bot_status: m?.result?.status || null, error: m?.ok ? null : m?.description });
    }
    if (cfg?.debt_tg_enabled === false) return json({ ok: true, sent: 0, reason: 'đang tắt' });

    if (body?.log_id) {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.log_id))) return json({ ok: false, error: 'log_id không hợp lệ' }, 400);
      const { ok, sent, error } = await sendEvent(String(body.log_id), chat) as { ok: boolean; sent?: number; error?: string };
      return json({ ok, sent: sent || 0, ...(error ? { error } : {}) });
    }

    // Lịch 8:30: gửi bù các lần xác nhận chưa báo được trong 2 ngày qua, rồi tới tin nhắc
    const { data: missed } = await db.from('surgery_payment_logs').select('id').is('tg_sent_at', null)
      .gte('created_at', new Date(Date.now() - 2 * 864e5).toISOString()).order('created_at').limit(30);
    for (const m of missed || []) chat = (await sendEvent(m.id, chat)).chat;

    const { data: debts, error } = await db.rpc('debt_reminder_due');
    if (error) return json({ ok: false, error: error.message });
    if (!debts?.length) return json({ ok: true, sent: 0 });

    const msgs = buildMessages(debts as Debt[]);
    for (let i = 0; i < msgs.length; i++) {
      const r = await sendGroup(chat, msgs[i], i === msgs.length - 1 ? BUTTON : {});
      chat = r.chat;
      if (!r.ok) { console.error('debt-telegram', r.error); return json({ ok: false, error: r.error }); }
    }
    const { error: markErr } = await db.rpc('debt_reminder_done', { p_ids: (debts as Debt[]).map((d) => d.appointment_id) });
    if (markErr) console.error('debt-telegram mark', markErr.message);
    return json({ ok: true, sent: msgs.length });
  } catch (e) {
    console.error('debt-telegram', e);
    return json({ ok: false, error: (e as Error).message }, 500);
  }
});
