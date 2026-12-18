// Telegram bot webhook — liên kết tài khoản (/start <nonce>) + duyệt/từ chối qua nút bấm.
// + HỎI CÔNG NỢ: trong nhóm công nợ (clinic_settings.debt_tg_chat_id), tag bot kèm chữ "công nợ" (hoặc trả lời tin của bot,
//   hoặc gõ /congno) -> bot gửi công nợ từng khách, ngày + lý do hẹn trả, tổng toàn hệ thống. Nhóm khác: bot im lặng.
//   Tin CHỈ có công nợ — KHÔNG có lãi lỗ, doanh thu, chi phí.
// Deploy với "Verify JWT" = OFF (Telegram không gửi JWT).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN')!;
const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const api = (method: string, body: unknown) =>
  fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const sendMessage = (chatId: number | string, text: string) =>
  api('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Trạng thái hành trình khách hàng (nút bấm trong nhóm HÀNH TRÌNH)
const JOURNEY: Record<string, { icon: string; label: string; btn: string }> = {
  ho_so: { icon: '📋', label: 'HOÀN THIỆN HỒ SƠ - XÉT NGHIỆM', btn: 'Hoàn thiện hồ sơ - XN' },
  xn_xong: { icon: '🧪', label: 'ĐÃ XÉT NGHIỆM XONG', btn: 'Đã xét nghiệm xong' },
  kham_me: { icon: '🩺', label: 'KHÁM MÊ', btn: 'Khám mê' },
  dang_mo: { icon: '🔪', label: 'ĐANG PHẪU THUẬT', btn: 'Đang phẫu thuật' },
  mo_xong: { icon: '✅', label: 'ĐÃ PHẪU THUẬT XONG', btn: 'Đã phẫu thuật xong' },
  ra_vien: { icon: '🏠', label: 'ĐÃ RA VIỆN', btn: 'Khách ra viện' },
};
// Thứ tự hành trình — bấm bước nào thì tin cập nhật chỉ mang các bước CÒN LẠI
const JOURNEY_ORDER = ['ho_so', 'xn_xong', 'kham_me', 'dang_mo', 'mo_xong', 'ra_vien'];
// Vai trò được phép bấm nút hành trình (nếu đã liên kết Telegram trong app)
const JOURNEY_ROLES = ['dieu_duong', 'admin'];
// HOẶC: danh sách ID Telegram được phép bấm — secret TELEGRAM_JOURNEY_ALLOWED_IDS
// (các ID cách nhau dấu phẩy, VD "123456789,987654321"). Không cần liên kết app.
const ALLOWED_IDS = (Deno.env.get('TELEGRAM_JOURNEY_ALLOWED_IDS') || '')
  .split(',').map((x) => x.trim()).filter(Boolean);

// ===== HỎI CÔNG NỢ TRONG NHÓM =====
const APP_URL = (Deno.env.get('APP_URL') || 'https://dr-tuan-hung-app-web-ujkb.vercel.app').replace(/\/+$/, '');
const vnd = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
const dmy = (d: string) => String(d).slice(0, 10).split('-').reverse().join('/');
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ');

let bot: { id: number; username: string } | null = null;
async function getBot() {
  if (!bot) bot = (await (await api('getMe', {})).json())?.result || null;
  return bot;
}

// Người trong nhóm đang nói với bot? -> 'report' (hỏi công nợ) | 'help' (tag nhưng không rõ hỏi gì) | null
// deno-lint-ignore no-explicit-any
export function askKind(msg: any, me: { id: number; username: string }): 'report' | 'help' | null {
  const text = String(msg?.text || '');
  const at = `@${me.username}`.toLowerCase();
  const cmd = text.match(/^\/(\w+)(@\w+)?/);
  if (cmd) return cmd[1].toLowerCase() === 'congno' && (!cmd[2] || cmd[2].toLowerCase() === at) ? 'report' : null;
  // deno-lint-ignore no-explicit-any
  const tagged = (msg?.entities || []).some((e: any) => (e.type === 'mention' && text.slice(e.offset, e.offset + e.length).toLowerCase() === at)
    || (e.type === 'text_mention' && e.user?.id === me.id));
  const asks = /\b(cong no|con no|khach no|no bao nhieu)\b/.test(plain(text));
  if (tagged) return asks ? 'report' : 'help';
  return msg?.reply_to_message?.from?.id === me.id && asks ? 'report' : null;
}

// deno-lint-ignore no-explicit-any
export function debtReport(rows: any[], now = new Date()): string[] {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000).toISOString(), today = vn.slice(0, 10);
  const at = `${vn.slice(11, 16)} ${dmy(today)}`;
  if (!rows.length) return [`✅ <b>CÔNG NỢ HIỆN TẠI</b>\nKhông còn khách nào nợ.\n🕒 ${at}`];
  const late = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / 864e5);
  // deno-lint-ignore no-explicit-any
  const sum = (l: any[]) => l.reduce((t, x) => t + Number(x.debt_amount), 0);
  const overdue = rows.filter((x) => late(x.due_date) > 0);
  const lines = [`💰 <b>CÔNG NỢ HIỆN TẠI</b>\n🕒 ${at}`];
  [...rows].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date))).forEach((x, i) => {
    const sale = [x.appt?.sale, x.appt?.telesale, x.appt?.telesale2].find((p) => p?.is_active)?.full_name;
    const l = late(x.due_date);
    lines.push(`\n${i + 1}. <b>${esc(x.appt?.customer_name)}</b>: <b>${vnd(Number(x.debt_amount))}</b>`
      + `\n    Hẹn trả: ${dmy(x.due_date)}${l > 0 ? ` ⚠️ quá hạn ${l} ngày` : l === 0 ? ' (hôm nay)' : ''}`
      + `\n    Lý do: ${x.note ? esc(String(x.note).slice(0, 300)) : '<i>chưa ghi</i>'}`
      + (sale ? `\n    Sale: ${esc(sale)}` : ''));
  });
  lines.push(`\n<b>TỔNG CÔNG NỢ TOÀN HỆ THỐNG: ${vnd(sum(rows))}</b>\n${rows.length} khách còn nợ${overdue.length ? `, ${overdue.length} khách quá hạn (${vnd(sum(overdue))})` : ''}`);
  // Telegram tối đa 4.096 ký tự / tin
  const out = [''];
  for (const l of lines) {
    if (out[out.length - 1].length + l.length > 3800) out.push('');
    out[out.length - 1] += (out[out.length - 1] ? '\n' : '') + l;
  }
  return out.map((t) => t.trim()).filter(Boolean);
}

// deno-lint-ignore no-explicit-any
async function answerDebt(msg: any) {
  const me = await getBot();
  const kind = me && askKind(msg, me);
  if (!kind) return;
  const chat = String(msg.chat.id);
  const { data: cfg, error: cfgErr } = await supabase.from('clinic_settings').select('debt_tg_chat_id').limit(1).maybeSingle();
  if (cfgErr) throw new Error(cfgErr.message);
  const group = String(cfg?.debt_tg_chat_id || '');
  if (!group) return;
  if (group !== chat) {
    // Nhóm có thể vừa lên supergroup nên đổi mã: chỉ tin mã mới do CHÍNH Telegram trả về. Nhóm khác: im lặng.
    const r = await (await api('sendChatAction', { chat_id: group, action: 'typing' })).json();
    if (String(r?.parameters?.migrate_to_chat_id || '') !== chat) return;
    await supabase.from('clinic_settings').update({ debt_tg_chat_id: chat }).eq('debt_tg_chat_id', group);
  }
  // Trả lời đúng tin vừa hỏi; tin hỏi không có thật (webhook bị giả mạo) thì Telegram từ chối -> không gửi gì
  const send = async (text: string, extra: Record<string, unknown> = {}) => {
    const r = await (await api('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_parameters: { message_id: msg.message_id }, ...extra })).json();
    if (!r?.ok) throw new Error(r?.description || 'Telegram lỗi');
  };
  if (kind === 'help') return await send(`Anh/chị muốn xem công nợ thì tag em kèm chữ "công nợ", ví dụ:\n@${me!.username} tổng công nợ hiện tại`);
  const { data, error } = await supabase.from('surgery_payments')
    .select('debt_amount, due_date, note, appt:customer_appointments!inner(customer_name, status, sale:profiles!sale_id(full_name, is_active), telesale:profiles!telesale_id(full_name, is_active), telesale2:profiles!telesale_id_2(full_name, is_active))')
    .eq('status', 'debt').eq('appt.status', 'phau_thuat').limit(1000);
  if (error) { await send('⚠️ Chưa đọc được công nợ, anh/chị thử lại sau ít phút.'); throw new Error(error.message); }
  const parts = debtReport(data || []);
  for (let i = 0; i < parts.length; i++) {
    await send(parts[i], i === parts.length - 1 ? { reply_markup: { inline_keyboard: [[{ text: '🔎 Mở Công nợ', url: `${APP_URL}/?tab=finance&focus=cong_no` }]] } } : {});
  }
}

Deno.serve(async (req) => {
  try {
    const update = await req.json();

    // 1) Bấm nút Duyệt / Từ chối
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message.chat.id;
      const [act, type, id] = String(cq.data).split(':');

      // 1b) NÚT HÀNH TRÌNH KHÁCH HÀNG: js:<trạng_thái>:<appointment_id>
      if (act === 'js') {
        const st = JOURNEY[type];
        const presserId = String(cq.from?.id || '');
        // Cách 1: ID nằm trong danh sách cho phép (secret TELEGRAM_JOURNEY_ALLOWED_IDS)
        // Cách 2: đã liên kết Telegram trong app và có vai trò Điều dưỡng/Admin
        const { data: staff } = await supabase.from('profiles')
          .select('full_name, role, role_2').eq('telegram_chat_id', presserId).maybeSingle();
        const roles = [staff?.role, staff?.role_2].filter(Boolean) as string[];
        // AI TRONG NHÓM CŨNG BẤM ĐƯỢC (theo yêu cầu quản lý) — muốn siết lại thì
        // đổi thành: ALLOWED_IDS.includes(presserId) || (!!staff && roles.some((r) => JOURNEY_ROLES.includes(r)))
        void roles; void ALLOWED_IDS; void JOURNEY_ROLES;
        const allowed = true;
        if (!st || !allowed) {
          await api('answerCallbackQuery', {
            callback_query_id: cq.id, show_alert: true,
            text: !st
              ? 'Nút không hợp lệ.'
              : `Bạn chưa có quyền cập nhật hành trình khách.\n\nID Telegram của bạn: ${presserId}\nGửi ID này cho quản lý để được cấp quyền.`,
          });
          return new Response('ok');
        }
        // Tên hiển thị: ưu tiên tên trong app, không có thì lấy tên Telegram
        const presserName = staff?.full_name ||
          [cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(' ') || 'Thành viên nhóm';
        const { data: appt } = await supabase.from('customer_appointments')
          .select('customer_name, journey_status').eq('id', id).maybeSingle();
        if (!appt) {
          await api('answerCallbackQuery', { callback_query_id: cq.id, show_alert: true, text: 'Không tìm thấy hồ sơ khách (có thể đã bị xoá).' });
          return new Response('ok');
        }
        if (appt.journey_status === type) {
          await api('answerCallbackQuery', { callback_query_id: cq.id, text: `Đã ở trạng thái ${st.label} rồi` });
          return new Response('ok');
        }
        await supabase.from('customer_appointments').update({
          journey_status: type,
          journey_updated_at: new Date().toISOString(),
          journey_updated_by: presserName,
        }).eq('id', id);
        const t = new Date(Date.now() + 7 * 3600 * 1000);
        const hhmm = `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
        // Tin cập nhật mang theo các bước CÒN LẠI (bấm tới đâu, nút rút gọn tới đó)
        const remaining = JOURNEY_ORDER.slice(JOURNEY_ORDER.indexOf(type) + 1);
        const doneAll = remaining.length === 0;
        await api('sendMessage', {
          chat_id: chatId, parse_mode: 'HTML',
          text: `${st.icon} <b>${esc(appt.customer_name)} — ${st.label}</b>\n🕒 ${hhmm} · cập nhật bởi <b>${esc(presserName)}</b>` +
            (doneAll ? '\n\n🎉 Hành trình hoàn tất!' : ''),
          ...(doneAll ? {} : {
            reply_markup: { inline_keyboard: remaining.map((k) => [{ text: JOURNEY[k].btn, callback_data: `js:${k}:${id}` }]) },
          }),
        });
        // Gỡ nút khỏi tin vừa bấm — nhóm luôn chỉ còn 1 bộ nút mới nhất
        await api('editMessageReplyMarkup', {
          chat_id: chatId, message_id: cq.message.message_id,
          reply_markup: { inline_keyboard: [] },
        }).catch(() => {});
        await api('answerCallbackQuery', { callback_query_id: cq.id, text: `Đã cập nhật: ${st.label}` });
        return new Response('ok');
      }
      const { data: resultText, error: rpcErr } = await supabase.rpc('tg_resolve', {
        p_action_type: type,
        p_action_id: id,
        p_approve: act === 'ok',
        p_chat_id: String(chatId),
      });
      const resultMsg = rpcErr ? ('⚠️ Lỗi xử lý: ' + rpcErr.message) : (resultText || '✔️ Đã xử lý');
      await api('answerCallbackQuery', {
        callback_query_id: cq.id,
        text: rpcErr ? 'Có lỗi, xem chi tiết' : (act === 'ok' ? 'Đã duyệt' : 'Đã từ chối'),
      });
      // Sửa lại tin nhắn: bỏ nút, hiện kết quả
      const original = cq.message.text || '';
      await api('editMessageText', {
        chat_id: chatId,
        message_id: cq.message.message_id,
        text: `${original}\n\n${resultMsg}`,
        parse_mode: 'HTML',
      });
      return new Response('ok');
    }

    // 2) Liên kết tài khoản
    const msg = update.message;
    // 3) Hỏi công nợ trong nhóm
    if (msg?.text && ['group', 'supergroup'].includes(msg.chat?.type) && !msg.from?.is_bot && !msg.text.startsWith('/start')) {
      await answerDebt(msg).catch((e) => console.error('hoi cong no:', (e as Error).message));
      return new Response('ok');
    }
    if (msg?.text?.startsWith('/start')) {
      const chatId = msg.chat.id;
      const nonce = msg.text.split(' ')[1];
      if (nonce) {
        const { data: link } = await supabase
          .from('telegram_links').select('user_id').eq('nonce', nonce).single();
        if (link) {
          await supabase.from('profiles')
            .update({ telegram_chat_id: String(chatId) }).eq('id', link.user_id);
          await supabase.from('telegram_links').delete().eq('nonce', nonce);
          await sendMessage(chatId, '✅ <b>Đã liên kết tài khoản!</b>\nTừ giờ bạn sẽ nhận thông báo ngay tại đây.');
        } else {
          await sendMessage(chatId, '⚠️ Mã liên kết không hợp lệ hoặc đã dùng. Mở app → menu tài khoản → "Nhận thông báo Telegram" để thử lại.');
        }
      } else {
        await sendMessage(chatId, '👋 Chào bạn! Mở app Dr Tuấn Hùng → menu tài khoản → "Nhận thông báo Telegram" để liên kết.');
      }
    }
  } catch (_e) {
    // luôn trả 200 để Telegram không retry dồn
  }
  return new Response('ok');
});
