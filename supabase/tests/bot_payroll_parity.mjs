// So công thức lương của bot (supabase/functions/telegram-webhook) với công thức của app (apps/web/src/lib/kpiCalc.js)
// trên dữ liệu ngẫu nhiên. Chạy từ thư mục gốc: node supabase/tests/bot_payroll_parity.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';

globalThis.Deno = { env: { get: () => 'x' }, serve: () => {} };
const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /supabase/ }, (a) => (a.kind === 'entry-point' ? null : { path: 'x', namespace: 's' }));
    b.onLoad({ filter: /.*/, namespace: 's' }, () => ({ contents: 'export const supabase = {}; export const createClient = () => ({});' }));
  } }] });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'));
};
const bot = await load('supabase/functions/telegram-webhook/index.ts');
const app = await load('apps/web/src/lib/kpiCalc.js');

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (...l) => l[Math.floor(rnd() * l.length)];
const many = (n, f) => Array.from({ length: n }, f);
const ROLES = ['sale_offline', 'telesale', 'truc_page', 'dieu_duong', 'bac_si', 'seeding', 'editor', 'admin'];
let paid = 0;
for (let round = 0; round < 400; round++) {
  const p = pick({ year: 2026, month: 9 }, { year: 2026, month: 10 }, { year: 2026, month: 12 }, { year: 2027, month: 1 });
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], who = () => pick(...ids, null), ph = () => pick('0901', '84901234567', '0901234567', '+84 909 111 222', '0909111222', '', null);
  const day = () => `${p.year}-${String(p.month).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`;
  const staff = ids.map((id, i) => { const role_2 = pick(null, null, ...ROLES); return { id, role: ROLES[i], role_2: role_2 === ROLES[i] ? null : role_2, position: pick(null, 'Outsource'), base_salary: pick(0, 7000000, 12345678), allowance: pick(null, 500000), employment_status: pick('official', 'probation'), fixed_salary: pick(true, false, false) }; });
  const khach = () => ({ phone: ph(), consult_received: pick(true, false), sale_id: who(), telesale_id: who(), telesale_id_2: pick(null, who()), surgery_type: pick('Đại phẫu', 'Tiểu phẫu', null), customer_source: pick('Ads', 'Người quen', 'CTV', 'Seeding', null), revenue: pick(null, 0, 33333333, 250000000, 700000000), upsale_revenue: pick(null, 0, 15555555, 60000000, 120000000), hospital_fee: pick(null, 5000000, 40000000), bong_date: pick(null, day()), deposit_date: pick(null, day()), bac_si_id: who(), phu_mo_1_id: who(), phu_mo_2_id: who(), phu_mo_3_id: who(), truc_dem_id: who(), truc_dem_id_2: who() });
  const att = many(60, () => ({ staff_id: who(), date: day(), status: pick('present', 'late', 'early_leave', 'half_day', 'leave', 'absent'), overtime_hours: pick(null, 0, 1.5, 4), late_early_hours: pick(null, 0, 0.5, 2) }));
  const surg = many(12, khach), bong = many(5, khach), coc = many(5, khach);
  const pages = many(10, () => ({ staff_id: who(), telesale_id: who(), total_interested_phones: pick(null, 3, 17) }));
  const ung = many(3, () => ({ staff_id: who(), amount: pick(1000000, 2500000) }));
  const clips = many(5, () => ({ editor_id: who(), win: pick(true, false), win_amount: pick(null, 1000000), approved_to_run: pick(true, false) }));
  const partner = many(4, () => ({ surgery_type: pick('Đại phẫu', 'Tiểu phẫu'), partner_fee: pick(0, 25000001), surgery_fee: pick(null, 9000000), partner_paid: pick(true, false), bac_si_id: who(), phu_mo_1_id: who(), phu_mo_2_id: who(), phu_mo_3_id: who() }));
  const sp = many(4, () => ({ seller_id: who(), commission_amount: pick(null, 45000) }));
  const payroll = ids.slice(0, 4).map((staff_id) => ({ staff_id, other_bonus: pick(null, 300000), other_deduction: pick(null, 200000) }));
  const prior = { bong: new Set(['0901234567']), coc: new Set(['0909111222']) };
  const rows = bot.payrollRows({ staff, att, surg, bong, coc, pages, ung, clips, partner, sp, payroll, prior }, p);
  staff.forEach((s, i) => {
    const a = app.computePayrollRow({ staff: s, period: p, att, surg, bong, coc, pages, salAdv: ung, contentWins: clips, partner, productSales: sp, prior, seeding: surg.filter((x) => x.customer_source === 'Seeding'), saved: payroll.find((x) => x.staff_id === s.id) });
    for (const k of ['working_days', 'salary_by_attendance', 'allowance', 'total_commission', 'overtime_pay', 'other_bonus', 'other_deduction', 'salary_advance', 'gross_income', 'net_salary']) assert.equal(rows[i][k], a[k], `${k} vòng ${round} ${JSON.stringify(s)}`);
    if (a.total_commission) paid++;
  });
}
console.log(`CONG THUC LUONG BOT = APP: 3200 dòng lương khớp, ${paid} dòng có hoa hồng`);
