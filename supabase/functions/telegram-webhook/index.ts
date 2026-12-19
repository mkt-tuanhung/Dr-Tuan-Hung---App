// Telegram bot webhook — liên kết tài khoản (/start <nonce>) + duyệt/từ chối qua nút bấm.
// + HỎI CÔNG NỢ: trong nhóm công nợ (clinic_settings.debt_tg_chat_id), tag bot kèm chữ "công nợ" (hoặc trả lời tin của bot,
//   hoặc gõ /congno) -> bot gửi công nợ từng khách, ngày + lý do hẹn trả, tổng toàn hệ thống. Nhóm khác: bot im lặng.
//   Tin trong nhóm công nợ CHỈ có công nợ — KHÔNG có lãi lỗ, doanh thu, chi phí.
// + BÁO CÁO CHO QUẢN LÝ: CHỈ trong nhóm clinic_settings.report_tg_chat_id (supabase/report_group.sql), tag bot hoặc gõ
//   /doanhthu /congno /dongtien /bangluong, kèm "tháng 11" nếu hỏi tháng khác. Số khớp các màn Doanh thu, Dòng tiền, Bảng lương.
//   KHÔNG gửi lãi lỗ vào bất kỳ nhóm nào.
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

type Kind = 'congno' | 'doanhthu' | 'dongtien' | 'bangluong';
const COMMANDS: [Kind, string][] = [['doanhthu', 'Doanh thu'], ['congno', 'Công nợ'], ['dongtien', 'Dòng tiền'], ['bangluong', 'Bảng lương']];

// Người trong nhóm đang nói với bot? -> null = không phải (im lặng); [] = tag bot nhưng không rõ hỏi gì; còn lại = các báo cáo cần gửi
// deno-lint-ignore no-explicit-any
export function askKinds(msg: any, me: { id: number; username: string }): Kind[] | null {
  const text = String(msg?.text || '').normalize('NFC');
  const at = `@${me.username}`.toLowerCase();
  const cmd = text.match(/^\/(\w+)(@\w+)?/);
  if (cmd) {
    const k = COMMANDS.find(([c]) => c === cmd[1].toLowerCase());
    return k && (!cmd[2] || cmd[2].toLowerCase() === at) ? [k[0]] : null;
  }
  const raw = String(msg?.text || '');
  // deno-lint-ignore no-explicit-any
  const tagged = (msg?.entities || []).some((e: any) => (e.type === 'mention' && raw.slice(e.offset, e.offset + e.length).toLowerCase() === at)
    || (e.type === 'text_mention' && e.user?.id === me.id));
  const t = plain(text), kinds: Kind[] = [];
  if (/\b(doanh thu|doanh so)\b/.test(t)) kinds.push('doanhthu');
  if (/\b(cong no|con no|khach no|no bao nhieu)\b/.test(t)) kinds.push('congno');
  if (/\b(dong tien|thu chi|von luu dong)\b/.test(t)) kinds.push('dongtien');
  // Có dấu: phải đúng chữ "lương". Gõ không dấu: chữ "luong", trừ "so luong", "chat luong"
  // deno-lint-ignore no-control-regex
  if (/lương/i.test(text) || (/^[\x00-\x7f]*$/.test(text) && /(?<!\b(so|chat) )\bluong\b/.test(t))) kinds.push('bangluong');
  if (tagged) return kinds;
  return msg?.reply_to_message?.from?.id === me.id && kinds.length ? kinds : null;
}

// "tháng 11", "tháng 11/2026", "tháng trước", "/doanhthu 11" -> kỳ cần xem; không nói gì = tháng này
export function askPeriod(text: string, now = new Date()) {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000), today = vn.toISOString().slice(0, 10);
  const cy = vn.getUTCFullYear(), cm = vn.getUTCMonth() + 1;
  let year = cy, month = cm;
  const t = plain(text);
  const m = t.match(/\bthang\s*(\d{1,2})(?!\d)(?:\s*(?:[/-]|nam)\s*(\d{4}))?/) || t.match(/^\/\w+(?:@\w+)?\s+(\d{1,2})(?!\d)(?:\s*[/-]\s*(\d{4}))?/);
  if (/\bthang truoc\b/.test(t)) { month = cm === 1 ? 12 : cm - 1; year = cm === 1 ? cy - 1 : cy; }
  else if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) { month = Number(m[1]); year = m[2] ? Number(m[2]) : month > cm ? cy - 1 : cy; }
  const mm = String(month).padStart(2, '0');
  return {
    year, month, today, current: year === cy && month === cm,
    from: `${year}-${mm}-01`, to: `${year}-${mm}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`,
    next: month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`,
    at: `${vn.toISOString().slice(11, 16)} ${dmy(today)}`,
  };
}
type Period = ReturnType<typeof askPeriod>;
// deno-lint-ignore no-explicit-any
type Row = any;
const add = (l: Row[], f: (x: Row) => unknown) => l.reduce((t: number, x) => t + Number(f(x) || 0), 0);

// Gộp dòng thành tin: Telegram tối đa 4.096 ký tự / tin
function split(lines: string[]): string[] {
  const out = [''];
  for (const l of lines) {
    if (out[out.length - 1].length + l.length > 3800) out.push('');
    out[out.length - 1] += (out[out.length - 1] ? '\n' : '') + l;
  }
  return out.map((t) => t.trim()).filter(Boolean);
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
  return split(lines);
}

// ===== BÁO CÁO QUẢN LÝ (chỉ nhóm report_tg_chat_id) =====
// Đọc HẾT dòng (Supabase trả tối đa 1.000 dòng / lần); lỗi thì dừng, không báo số thiếu
async function all(q: () => Row, key = 'id'): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await q().order(key).range(i, i + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
const T = (t: string, cols: string) => supabase.from(t).select(cols);

// DOANH THU: khớp màn Doanh thu (ca mổ theo ngày mổ; chưa có ngày mổ thì theo ngày đánh giá) + mổ đối tác + bán sản phẩm
async function revenueReport(p: Period): Promise<string[]> {
  const cols = 'customer_name, revenue, upsale_revenue, customer_source, service_group, surgery_date, deposit_amount, sale:profiles!sale_id(full_name)';
  const [dated, undated, coc, partner, sp] = await Promise.all([
    all(() => T('customer_appointments', cols).eq('status', 'phau_thuat').gte('surgery_date', p.from).lte('surgery_date', p.to)),
    all(() => T('customer_appointments', cols).eq('status', 'phau_thuat').is('surgery_date', null).gte('updated_at', p.from).lt('updated_at', p.next)),
    all(() => T('customer_appointments', 'deposit_amount').gt('deposit_amount', 0).gte('deposit_date', p.from).lte('deposit_date', p.to)),
    all(() => T('partner_surgeries', 'partner_fee').eq('partner_paid', true).gte('surgery_date', p.from).lte('surgery_date', p.to)),
    all(() => T('product_sales', 'amount').gte('sold_at', p.from).lte('sold_at', p.to)),
  ]);
  const cases = [...dated, ...undated];
  const ca = add(cases, (x) => x.revenue), dt = add(partner, (x) => x.partner_fee), ban = add(sp, (x) => x.amount);
  const offset = add(cases, (x) => x.deposit_amount), cocThu = add(coc, (x) => x.deposit_amount);
  const lines = [`📈 <b>DOANH THU THÁNG ${p.month}/${p.year}</b>\n🕒 ${p.at}`,
    `\n<b>TỔNG DOANH THU: ${vnd(ca + dt + ban)}</b>`,
    `• Ca mổ: <b>${vnd(ca)}</b> (${cases.length} ca, trung bình ${vnd(cases.length ? ca / cases.length : 0)}/ca)`,
    `   trong đó upsale: ${vnd(add(cases, (x) => x.upsale_revenue))}`,
    `• Mổ đối tác: ${vnd(dt)} (${partner.length} ca đã thanh toán)`, `• Bán sản phẩm: ${vnd(ban)} (${sp.length} đơn)`];
  if (p.current) {
    const td = cases.filter((x) => x.surgery_date === p.today);
    lines.push(`\n<b>Hôm nay</b>: ${vnd(add(td, (x) => x.revenue))} (${td.length} ca)`, ...td.map((x) => `• ${esc(x.customer_name)}: ${vnd(Number(x.revenue || 0))}`));
  }
  const group = (title: string, key: (x: Row) => string) => {
    const g = new Map<string, Row[]>();
    for (const x of cases) g.set(key(x), [...(g.get(key(x)) || []), x]);
    if (g.size) lines.push(`\n<b>${title}</b>`);
    [...g].map(([k, l]) => ({ k, n: l.length, v: add(l, (x) => x.revenue) })).sort((a, b) => b.v - a.v)
      .forEach((x) => lines.push(`• ${esc(x.k)}: ${vnd(x.v)} (${x.n} ca${ca > 0 ? `, ${Math.round(x.v / ca * 100)}%` : ''})`));
  };
  group('Theo nhóm dịch vụ', (x) => x.service_group || 'Khác');
  group('Theo nguồn khách', (x) => x.customer_source || 'Khác');
  group('Theo sale', (x) => x.sale?.full_name || 'Chưa có sale');
  lines.push('\n<b>Tiền cọc</b>', `• Cọc thu trong tháng: ${vnd(cocThu)} (${coc.length} khách)`, `• Cọc đã thu trước của các ca mổ tháng này: ${vnd(offset)}`);
  return split(lines);
}

// DÒNG TIỀN: khớp màn Dòng tiền (vốn lưu động = thu − chi − trích quỹ rủi ro)
async function cashReport(p: Period): Promise<string[]> {
  const [flows, risk] = await Promise.all([
    all(() => T('cash_flows', 'date, created_at, flow_type, amount, method, handover_person, notes').gte('date', p.from).lte('date', p.to)),
    all(() => T('risk_fund', 'amount, kind').gte('date', p.from).lte('date', p.to)),
  ]);
  const sum = (dir: string, f: (x: Row) => boolean = () => true) => add(flows.filter((x) => x.flow_type === dir && f(x)), (x) => x.amount);
  const thu = sum('in'), chi = sum('out'), quy = add(risk, (x) => (x.kind === 'withdraw' ? -1 : 1) * Number(x.amount || 0));
  const lines = [`💵 <b>DÒNG TIỀN THÁNG ${p.month}/${p.year}</b>\n🕒 ${p.at}`,
    `\n• Tổng thu: <b>${vnd(thu)}</b> (${flows.filter((x) => x.flow_type === 'in').length} giao dịch)`,
    `• Tổng chi: <b>${vnd(chi)}</b> (${flows.filter((x) => x.flow_type === 'out').length} giao dịch)`,
    ...(quy ? [`• Trích quỹ rủi ro: ${vnd(quy)}`] : []),
    `<b>VỐN LƯU ĐỘNG: ${vnd(thu - chi - quy)}</b>`];
  for (const [m, label] of [['transfer', 'Chuyển khoản'], ['cash', 'Tiền mặt']]) {
    const i = sum('in', (x) => x.method === m), o = sum('out', (x) => x.method === m);
    lines.push(`\n<b>${label}</b>`, `• Thu ${vnd(i)}, chi ${vnd(o)}, còn lại ${vnd(i - o)}`);
  }
  if (p.current) lines.push('\n<b>Hôm nay</b>', `• Thu ${vnd(sum('in', (x) => x.date === p.today))}, chi ${vnd(sum('out', (x) => x.date === p.today))}`);
  const last = [...flows].sort((a, b) => `${b.date}${b.created_at}`.localeCompare(`${a.date}${a.created_at}`)).slice(0, 10);
  if (last.length) lines.push(`\n<b>${last.length} giao dịch gần nhất</b>`);
  for (const x of last) lines.push(`${dmy(x.date).slice(0, 5)} ${x.flow_type === 'in' ? '➕' : '➖'} ${vnd(Number(x.amount))} ${esc(String(x.notes || x.handover_person || '').replace(/\s+/g, ' ').slice(0, 90))}`.trim());
  if (!flows.length) lines.push('\nChưa có giao dịch nào trong tháng.');
  return split(lines);
}

// ----- Công thức lương: BẢN SAO của apps/web/src/lib/kpiCalc.js + PayrollPage.jsx. Đổi công thức ở app thì PHẢI đổi ở đây,
//       rồi chạy: node supabase/tests/bot_payroll_parity.mjs (so số bot với số của app trên dữ liệu ngẫu nhiên). -----
const phone = (v: unknown) => { const s = String(v || '').replace(/\D/g, ''); return s.startsWith('84') && s.length > 9 ? '0' + s.slice(2) : s; };
const PHU_MO: Record<string, number[]> = { 'Đại phẫu': [500000, 250000, 150000], 'Tiểu phẫu': [300000, 150000, 100000] };
const phuMo = (s: Row, id: string) => (PHU_MO[s.surgery_type] || PHU_MO['Tiểu phẫu']).reduce((t, v, i) => t + (s[`phu_mo_${i + 1}_id`] === id ? v : 0), 0);
const half = (a: Row) => ['Người quen', 'CTV'].includes(a.customer_source);

function saleHH(surg: Row[], ky: string) {
  const old = ky < '2026-10';
  const base = add(surg, (a) => Math.max(0, Number(a.revenue || 0) - Number(a.upsale_revenue || 0)) * (half(a) ? 0.5 : 1));
  const dt = base + add(surg, (a) => a.upsale_revenue);
  const rate = dt <= 0 ? 0 : old ? (dt < 5e8 ? 1 : dt < 1e9 ? 1.5 : 2) : (dt < 1e9 ? 1 : 1.5);
  return Math.round(base * rate / 100) + add(surg, (a) => {
    const u = Number(a.upsale_revenue || 0);
    return Math.round(u * (u <= 0 ? 0 : u < 5e7 ? (old ? 3 : 2) : u < 1e8 ? 4 : 5) / 100);
  });
}
function teleHH(surg: Row[], bong: Row[], coc: Row[], prior: { bong: Set<string>; coc: Set<string> }) {
  const k = (a: Row) => (a.telesale_id_2 ? 0.5 : 1) * (half(a) ? 0.5 : 1);
  const before = (a: Row) => { const s = phone(a.phone); return !s ? null : prior.coc.has(s) ? 'coc' : prior.bong.has(s) ? 'bong' : null; };
  const dt = surg.reduce((t, a) => t + Number(a.revenue || 0) * k(a), 0);
  const rate = dt <= 0 ? 0 : dt < 5e8 ? 0.5 : dt < 1e9 ? 1 : 1.5;
  let hen = 0;
  const dai = (a: Row) => a.surgery_type === 'Đại phẫu';
  for (const a of bong) if (a.consult_received && !before(a)) hen += (dai(a) ? 200000 : 150000) * k(a);
  for (const a of coc) if (a.consult_received && !before(a)) hen += (dai(a) ? 300000 : 200000) * k(a);
  for (const a of surg) {
    const j = a.bong_date ? 'bong' : a.deposit_date ? 'coc' : before(a);
    hen += (j === 'bong' ? (dai(a) ? 300000 : 150000) : j === 'coc' ? (dai(a) ? 200000 : 100000) : (dai(a) ? 500000 : 300000)) * k(a);
  }
  return Math.round(dt * rate / 100) + Math.round(hen);
}

// d: dữ liệu nguồn của tháng -> 1 dòng lương / nhân sự, tên cột như bảng payroll
export function payrollRows(d: Row, p: { year: number; month: number }): Row[] {
  const ky = `${p.year}-${String(p.month).padStart(2, '0')}`;
  return d.staff.map((s: Row) => {
    const id = s.id, att = d.att.filter((a: Row) => a.staff_id === id);
    const days = add(att, (a) => ['present', 'late', 'early_leave'].includes(a.status) ? 1 : a.status === 'half_day' ? 0.5 : 0);
    const base = Number(s.base_salary || 0) * (s.employment_status === 'probation' ? 0.85 : 1);
    const luong = s.fixed_salary ? Math.round(base) : Math.round(base / 26 * days);
    // Tăng ca: CN 200%, ngày thường 150%, trừ giờ đi muộn / về sớm
    const ot = att.filter((a: Row) => Number(a.overtime_hours) > 0), h = add(ot, (a) => a.overtime_hours);
    const w = add(ot, (a) => Number(a.overtime_hours) * (new Date(a.date).getUTCDay() === 0 ? 2 : 1.5));
    const tangCa = h > 0 ? Math.round(Math.max(0, h - add(att, (a) => a.late_early_hours)) * (w / h) * (Number(s.base_salary || 0) / 26 / 8)) : 0;
    const tele = (a: Row) => a.telesale_id === id || a.telesale_id_2 === id;
    const role = (r: string) =>
      r === 'sale_offline' ? saleHH(d.surg.filter((a: Row) => a.sale_id === id), ky)
      : r === 'telesale' ? teleHH(d.surg.filter(tele), d.bong.filter(tele), d.coc.filter(tele), d.prior)
      : r === 'truc_page' ? add(d.pages.filter((x: Row) => x.staff_id === id), (x) => x.total_interested_phones) * 20000
      : r === 'dieu_duong' ? add(d.surg, (a) => phuMo(a, id) + (a.truc_dem_id === id ? 500000 : 0) + (a.truc_dem_id_2 === id ? 500000 : 0))
      : r === 'bac_si' ? add(d.surg.filter((a: Row) => a.bac_si_id === id), (a) => Math.round(Number(a.revenue || 0) * (a.surgery_type === 'Đại phẫu' ? 0.05 : 0.10)))
      : r === 'seeding' ? Math.round(add(d.surg.filter((a: Row) => a.customer_source === 'Seeding'), (a) => Math.max(0, Number(a.revenue || 0) - Number(a.hospital_fee || 0)) * 0.2))
      : 0;
    const hh = add([...new Set([s.role, s.role_2].filter(Boolean))], role)
      + add(d.clips.filter((c: Row) => c.editor_id === id), (c) => (c.win ? Number(c.win_amount || 0) : 0) + (c.approved_to_run && s.position !== 'Outsource' ? 500000 : 0))
      + add(d.partner, (x) => phuMo(x, id) + (x.bac_si_id === id && x.partner_paid ? Math.round((Number(x.partner_fee) || Number(x.surgery_fee || 0)) * 0.5) : 0))
      + add(d.sp.filter((x: Row) => x.seller_id === id), (x) => x.commission_amount);
    const saved = d.payroll.find((x: Row) => x.staff_id === id);
    const thuong = Number(saved?.other_bonus || 0), tru = Number(saved?.other_deduction || 0), ung = add(d.ung.filter((x: Row) => x.staff_id === id), (x) => x.amount);
    const gross = luong + Number(s.allowance || 0) + hh + tangCa + thuong;
    return { full_name: s.full_name, working_days: days, fixed_salary: s.fixed_salary, salary_by_attendance: luong, allowance: Number(s.allowance || 0), total_commission: hh,
      overtime_pay: tangCa, other_bonus: thuong, salary_advance: ung, other_deduction: tru, gross_income: gross, net_salary: gross - ung - tru };
  });
}

const PAY_STATUS: Record<string, string> = { draft: 'Nháp (tạm tính tới lúc này)', hr_review: 'HR kiểm tra (tạm tính tới lúc này)', manager_review: 'Trưởng phòng duyệt', finance_review: 'Tài chính kiểm tra', approved: 'Đã duyệt', locked: 'Đã khoá', paid: 'Đã chi trả' };
// BẢNG LƯƠNG: kỳ Nháp / HR kiểm tra -> tính tại chỗ như màn Bảng lương; từ bước duyệt trở đi -> số đã lưu (database đã khoá sửa)
async function payrollReport(p: Period): Promise<string[]> {
  const { data: per, error } = await T('payroll_periods', 'status').eq('year', p.year).eq('month', p.month).maybeSingle();
  if (error) throw new Error(error.message);
  const status = (per as Row)?.status || 'draft';
  const payroll = await all(() => T('payroll', '*, staff:profiles!staff_id(full_name, fixed_salary)').eq('year', p.year).eq('month', p.month));
  let rows: Row[];
  if (!['draft', 'hr_review'].includes(status)) rows = payroll.map((r) => ({ ...r, full_name: r.staff?.full_name || 'Nhân sự', fixed_salary: r.staff?.fixed_salary }));
  else {
    const A = 'customer_appointments', care = 'phone, consult_received, telesale_id, telesale_id_2, surgery_type, customer_source';
    const month = (t: string, cols: string, col: string) => all(() => T(t, cols).gte(col, p.from).lte(col, p.to));
    const [staff, att, surg, bong, coc, pages, ung, clips, partner, sp, pb, pc] = await Promise.all([
      all(() => T('profiles', 'id, full_name, role, role_2, position, base_salary, allowance, employment_status, fixed_salary').eq('is_active', true)),
      month('attendance', 'staff_id, status, date, overtime_hours, late_early_hours', 'date'),
      all(() => T(A, 'phone, sale_id, telesale_id, telesale_id_2, revenue, upsale_revenue, hospital_fee, customer_source, bong_date, deposit_date, surgery_type, bac_si_id, phu_mo_1_id, phu_mo_2_id, phu_mo_3_id, truc_dem_id, truc_dem_id_2').eq('status', 'phau_thuat').gte('surgery_date', p.from).lte('surgery_date', p.to)),
      month(A, care, 'bong_date'), month(A, care, 'deposit_date'),
      month('page_daily_reports', 'staff_id, total_interested_phones', 'date'),
      all(() => T('salary_advances', 'staff_id, amount').eq('status', 'approved').eq('month', p.month).eq('year', p.year)),
      all(() => T('media_clips', 'editor_id, win, win_amount, approved_to_run').gte('evaluated_at', p.from).lt('evaluated_at', p.next)),
      month('partner_surgeries', 'surgery_type, partner_fee, surgery_fee, partner_paid, bac_si_id, phu_mo_1_id, phu_mo_2_id, phu_mo_3_id', 'surgery_date'),
      month('product_sales', 'seller_id, commission_amount', 'sold_at'),
      all(() => T(A, 'phone').lt('bong_date', p.from)), all(() => T(A, 'phone').lt('deposit_date', p.from)),
    ]);
    const set = (l: Row[]) => new Set(l.map((x) => phone(x.phone)).filter(Boolean));
    rows = payrollRows({ staff, att, surg, bong, coc, pages, ung, clips, partner, sp, payroll, prior: { bong: set(pb), coc: set(pc) } }, p);
  }
  const has = rows.filter((r) => Number(r.gross_income) || Number(r.net_salary)).sort((a, b) => Number(b.net_salary) - Number(a.net_salary));
  const PARTS: [string, string][] = [['Lương công', 'salary_by_attendance'], ['Phụ cấp', 'allowance'], ['Hoa hồng', 'total_commission'], ['Tăng ca', 'overtime_pay'], ['Thưởng khác', 'other_bonus'], ['Ứng lương', 'salary_advance'], ['Trừ khác', 'other_deduction']];
  const minus = ['salary_advance', 'other_deduction'];
  const lines = [`👥 <b>BẢNG LƯƠNG THÁNG ${p.month}/${p.year}</b>\n🕒 ${p.at}\nTrạng thái: ${PAY_STATUS[status] || status}`,
    `\n<b>TỔNG THỰC NHẬN: ${vnd(add(has, (r) => r.net_salary))}</b> (${has.length} nhân sự)`,
    ...PARTS.filter(([, k]) => add(has, (r) => r[k])).map(([l, k]) => `• ${l}: ${minus.includes(k) ? '−' : ''}${vnd(add(has, (r) => r[k]))}`)];
  has.forEach((r, i) => lines.push(`\n${i + 1}. <b>${esc(r.full_name)}</b>: <b>${vnd(Number(r.net_salary))}</b>\n    ${[r.fixed_salary ? 'Lương cố định' : `${String(Number(r.working_days || 0)).replace('.', ',')} công`,
    ...PARTS.filter(([, k]) => Number(r[k])).map(([l, k]) => `${l} ${minus.includes(k) ? '−' : ''}${vnd(Number(r[k]))}`)].join(', ')}`));
  if (rows.length > has.length) lines.push(`\n${rows.length - has.length} nhân sự chưa có số liệu lương trong tháng.`);
  return split(lines);
}

const SCREEN: Record<Kind, [string, string]> = { doanhthu: ['Mở Doanh thu', 'finance'], congno: ['Mở Công nợ', 'finance&focus=cong_no'], dongtien: ['Mở Dòng tiền', 'cashflow'], bangluong: ['Mở Bảng lương', 'payroll'] };
async function debtNow(): Promise<string[]> {
  return debtReport(await all(() => T('surgery_payments', 'debt_amount, due_date, note, appt:customer_appointments!inner(customer_name, status, sale:profiles!sale_id(full_name, is_active), telesale:profiles!telesale_id(full_name, is_active), telesale2:profiles!telesale_id_2(full_name, is_active))')
    .eq('status', 'debt').eq('appt.status', 'phau_thuat'), 'appointment_id')); // bảng này không có cột id
}

const menu = new Set<string>(); // nhóm đã cài danh sách lệnh (gõ "/" là hiện)
// deno-lint-ignore no-explicit-any
async function answerGroup(msg: any) {
  const me = await getBot();
  const asked = me && askKinds(msg, me);
  if (!asked) return;
  const chat = String(msg.chat.id);
  const { data: cfg, error: cfgErr } = await supabase.from('clinic_settings').select('debt_tg_chat_id, report_tg_chat_id').limit(1).maybeSingle();
  if (cfgErr) throw new Error(cfgErr.message);
  const FIELDS = ['report_tg_chat_id', 'debt_tg_chat_id'] as const;
  let field = FIELDS.find((f) => String(cfg?.[f] || '') === chat);
  // Nhóm có thể vừa lên supergroup nên đổi mã: chỉ tin mã mới do CHÍNH Telegram trả về. Nhóm khác: im lặng.
  for (const f of field ? [] : FIELDS) {
    const old = String(cfg?.[f] || '');
    if (!old) continue;
    const r = await (await api('sendChatAction', { chat_id: old, action: 'typing' })).json();
    if (String(r?.parameters?.migrate_to_chat_id || '') !== chat) continue;
    await supabase.from('clinic_settings').update({ [f]: chat }).eq(f, old);
    field = f; break;
  }
  if (!field) return;
  const manager = field === 'report_tg_chat_id';
  // Nhóm công nợ chỉ được xem công nợ
  const kinds = manager ? asked : asked.filter((k) => k === 'congno');
  if (!manager && !kinds.length && /^\//.test(msg.text)) return;
  // Trả lời đúng tin vừa hỏi; tin hỏi không có thật (webhook bị giả mạo) thì Telegram từ chối -> không gửi gì
  const send = async (text: string, extra: Record<string, unknown> = {}) => {
    const r = await (await api('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_parameters: { message_id: msg.message_id }, ...extra })).json();
    if (!r?.ok) throw new Error(r?.description || 'Telegram lỗi');
  };
  if (manager && !menu.has(chat)) {
    menu.add(chat);
    await api('setMyCommands', { commands: COMMANDS.map(([command, l]) => ({ command, description: `${l} hiện tại` })), scope: { type: 'chat', chat_id: chat } }).catch(() => {});
  }
  if (!kinds.length) {
    if (!manager) return await send(`Anh/chị muốn xem công nợ thì tag em kèm chữ "công nợ", ví dụ:\n@${me!.username} tổng công nợ hiện tại`);
    const no = /\b(lai lo|lo lai|loi nhuan)\b/.test(plain(msg.text).replace(/[/,]/g, ' ').replace(/ +/g, ' ')) ? 'Lãi / lỗ em không gửi vào nhóm, anh/chị xem trên app giúp em.\n\n' : '';
    return await send(`${no}Em gửi được 4 báo cáo:\n${COMMANDS.map(([c, l]) => `/${c} – ${l}`).join('\n')}\n\nHoặc tag em rồi hỏi, ví dụ:\n@${me!.username} doanh thu hiện tại\n@${me!.username} bảng lương tháng trước`);
  }
  const p = askPeriod(msg.text);
  const REPORT: Record<Kind, () => Promise<string[]>> = { doanhthu: () => revenueReport(p), congno: debtNow, dongtien: () => cashReport(p), bangluong: () => payrollReport(p) };
  for (const k of kinds) {
    let parts: string[];
    try { parts = await REPORT[k](); } catch (e) {
      console.error(`bao cao ${k}:`, (e as Error).message);
      await send(`⚠️ Chưa đọc được ${COMMANDS.find(([c]) => c === k)![1].toLowerCase()}, anh/chị thử lại sau ít phút.`);
      continue;
    }
    for (let i = 0; i < parts.length; i++) {
      await send(parts[i], i === parts.length - 1 ? { reply_markup: { inline_keyboard: [[{ text: `🔎 ${SCREEN[k][0]}`, url: `${APP_URL}/?tab=${SCREEN[k][1]}` }]] } } : {});
    }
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
    // 3) Hỏi báo cáo trong nhóm (quản trị viên bật "ẩn danh" thì Telegram ghi người gửi là bot, kèm sender_chat = chính nhóm)
    if (msg?.text && ['group', 'supergroup'].includes(msg.chat?.type) && (!msg.from?.is_bot || msg.sender_chat?.id === msg.chat.id) && !msg.text.startsWith('/start')) {
      await answerGroup(msg).catch((e) => console.error('hoi bao cao:', (e as Error).message));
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
