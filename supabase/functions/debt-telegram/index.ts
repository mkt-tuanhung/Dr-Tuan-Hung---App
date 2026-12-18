// ============================================================
// debt-telegram — NHẮC CÔNG NỢ vào nhóm Telegram, 3 ngày / lần (supabase/debt_reminder_group.sql)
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

    const { data: debts, error } = await db.rpc('debt_reminder_due');
    if (error) return json({ ok: false, error: error.message });
    if (!debts?.length) return json({ ok: true, sent: 0 });

    const msgs = buildMessages(debts as Debt[]);
    for (let i = 0; i < msgs.length; i++) {
      const send = () => api('sendMessage', {
        chat_id: chat, text: msgs[i], parse_mode: 'HTML', disable_web_page_preview: true,
        ...(i === msgs.length - 1 ? { reply_markup: { inline_keyboard: [[{ text: '🔎 Mở Công nợ', url: `${APP_URL}/?tab=finance&focus=cong_no` }]] } } : {}),
      });
      let r = await send();
      // Nhóm được nâng cấp lên supergroup -> Telegram đổi mã nhóm: lưu mã mới rồi gửi lại
      const moved = r?.parameters?.migrate_to_chat_id;
      if (!r?.ok && moved) {
        await db.from('clinic_settings').update({ debt_tg_chat_id: String(moved) }).eq('debt_tg_chat_id', chat);
        chat = String(moved); r = await send();
      }
      if (!r?.ok) { console.error('debt-telegram', r?.description); return json({ ok: false, error: r?.description || 'Telegram lỗi' }); }
    }
    const { error: markErr } = await db.rpc('debt_reminder_done', { p_ids: (debts as Debt[]).map((d) => d.appointment_id) });
    if (markErr) console.error('debt-telegram mark', markErr.message);
    return json({ ok: true, sent: msgs.length });
  } catch (e) {
    console.error('debt-telegram', e);
    return json({ ok: false, error: (e as Error).message }, 500);
  }
});
