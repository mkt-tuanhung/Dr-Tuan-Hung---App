// ============================================================
// Hàm tính KPI & hoa hồng dùng chung (admin + nhân sự phải khớp số)
// Bot Telegram báo lương có BẢN SAO công thức (supabase/functions/telegram-webhook, hàm payrollRows): đổi ở đây thì đổi cả ở đó,
// rồi chạy: node supabase/tests/bot_payroll_parity.mjs
// ============================================================
import { supabase } from '@/lib/supabaseClient';

// Chuẩn hoá SĐT để so trùng khách giữa các tháng (bỏ ký tự thừa, +84 -> 0)
export const normPhone = (p) => {
  let s = String(p || '').replace(/\D/g, '');
  if (s.startsWith('84') && s.length > 9) s = '0' + s.slice(2);
  return s;
};

// Lịch sử bong/cọc TRƯỚC đầu tháng (ms = 'YYYY-MM-01') — theo SĐT.
// Dùng để KHÔNG thưởng lịch hẹn lặp: khách đã tới tư vấn từ tháng trước (đã bong/cọc)
// mà tháng này tái tư vấn vẫn bong/cọc thì không được cộng thưởng lần nữa.
// RLS tự giới hạn: telesale chỉ đọc được khách của mình -> lịch sử cũng là khách của mình.
export const fetchTelesalePrior = async (ms) => {
  const prior = { bong: new Set(), coc: new Set() };
  for (const [key, col] of [['bong', 'bong_date'], ['coc', 'deposit_date']]) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('customer_appointments')
        .select(`phone, ${col}`)
        .lt(col, ms)
        .range(from, from + 999);
      if (error || !data || data.length === 0) break;
      data.forEach(r => { const ph = normPhone(r.phone); if (ph) prior[key].add(ph); });
      if (data.length < 1000) break;
    }
  }
  return prior;
};

export const PHONE_COMMISSION = 20000; // 20.000đ / 1 SĐT quan tâm (Trực page)

// Thưởng upsale Sale Offline — bậc thang theo upsale CỦA TỪNG KHÁCH:
//   < 50tr = 2%  |  50tr – < 100tr = 4%  |  ≥ 100tr = 5%
// Bậc < 50tr: 3% đến hết 09/2026, 2% từ kỳ lương 10/2026 (period = { month, year } của kỳ đang tính;
// không truyền = áp mức hiện hành). Tháng đã CHỐT lấy số đã lưu nên không bị tính lại.
export const UPSALE_LOW_2PCT_FROM = '2026-10';
const periodKey = (p) => (p?.month && p?.year ? `${p.year}-${String(p.month).padStart(2, '0')}` : null);
export const saleUpsaleRate = (u, period) => {
  if (u <= 0) return 0;
  if (u < 50_000_000) { const k = periodKey(period); return k && k < UPSALE_LOW_2PCT_FROM ? 3 : 2; }
  if (u < 100_000_000) return 4;
  return 5;
};

// Tính bộ chỉ số Trực page từ các báo cáo ngày (page_daily_reports) trong tháng
export const computeTrucPage = (reports = []) => {
  const phones = reports.reduce((s, r) => s + Number(r.total_phones || 0), 0);            // SĐT xin được
  const interested = reports.reduce((s, r) => s + Number(r.total_interested_phones || 0), 0); // SĐT quan tâm
  const messages = reports.reduce((s, r) => s + Number(r.total_messages || 0), 0);        // tin nhắn tiếp nhận
  const spam = reports.reduce((s, r) => s + Number(r.total_spam_messages || 0), 0);       // tin nhắn spam
  const rate = messages > 0 ? (phones / messages) * 100 : 0;                              // tỉ lệ xin số
  const hh = interested * PHONE_COMMISSION;                                               // hoa hồng
  return { phones, interested, messages, spam, rate, hh };
};

// Hoa hồng doanh thu Sale Offline (bậc thang theo doanh thu cá nhân trong tháng):
//   từ kỳ lương 10/2026 : < 1 tỷ = 1%  |  ≥ 1 tỷ = 1.5%   (không còn bậc 2%)
//   đến hết 09/2026     : < 500tr = 1%  |  500tr – < 1 tỷ = 1.5%  |  ≥ 1 tỷ = 2%
// period = { month, year } của kỳ đang tính; không truyền = áp bảng hiện hành.
export const SALE_REV_NEW_TIERS_FROM = '2026-10';
const saleRevOldTiers = (period) => { const k = periodKey(period); return !!k && k < SALE_REV_NEW_TIERS_FROM; };
export const saleRevCommissionRate = (rev, period) => {
  if (rev <= 0) return 0;
  if (saleRevOldTiers(period)) {
    if (rev < 500_000_000) return 1;
    if (rev < 1_000_000_000) return 1.5;
    return 2;
  }
  return rev < 1_000_000_000 ? 1 : 1.5;
};
// Chữ mô tả bậc thưởng doanh thu cho màn KPI (đúng bảng của kỳ đang xem)
export const saleRevTiersText = (period) => (saleRevOldTiers(period)
  ? '<500tr = 1% · 500tr–<1 tỷ = 1.5% · ≥1 tỷ = 2%'
  : '<1 tỷ = 1% · ≥1 tỷ = 1.5%');

// Lịch tái khám được đánh dấu bằng service bắt đầu "[Tái khám]"
export const isRecheck = (a) => (a?.service || '').startsWith('[Tái khám]');

// ===================== ĐIỀU DƯỠNG =====================
// Thưởng trực đêm: 500k/khách
// Thưởng phụ mổ theo loại phẫu thuật & vị trí phụ:
//   Đại phẫu: P1 500k · P2 250k · P3 150k   |   Tiểu phẫu: P1 300k · P2 150k · P3 100k
const TRUC_DEM_BONUS = 500000;
const PHU_MO_BONUS = {
  'Đại phẫu': { 1: 500000, 2: 250000, 3: 150000 },
  'Tiểu phẫu': { 1: 300000, 2: 150000, 3: 100000 },
};

// surgeries: các ca phẫu thuật trong tháng (status=phau_thuat, surgery_date trong tháng)
export const computeDieuDuong = (surgeries = [], nurseId) => {
  let trucDem = 0, pm1 = 0, pm2 = 0, pm3 = 0, hauPhau = 0;
  let thuongTrucDem = 0, thuongPhuMo = 0;
  const perCase = [];
  for (const s of surgeries) {
    const tier = PHU_MO_BONUS[s.surgery_type] || PHU_MO_BONUS['Tiểu phẫu'];
    const roles = []; let bonus = 0;
    if (s.truc_dem_id === nurseId) { trucDem++; thuongTrucDem += TRUC_DEM_BONUS; roles.push('Trực đêm'); bonus += TRUC_DEM_BONUS; }
    if (s.truc_dem_id_2 === nurseId) { trucDem++; thuongTrucDem += TRUC_DEM_BONUS; roles.push('Trực đêm'); bonus += TRUC_DEM_BONUS; }
    if (s.phu_mo_1_id === nurseId) { pm1++; thuongPhuMo += tier[1]; roles.push('Phụ mổ 1'); bonus += tier[1]; }
    if (s.phu_mo_2_id === nurseId) { pm2++; thuongPhuMo += tier[2]; roles.push('Phụ mổ 2'); bonus += tier[2]; }
    if (s.phu_mo_3_id === nurseId) { pm3++; thuongPhuMo += tier[3]; roles.push('Phụ mổ 3'); bonus += tier[3]; }
    if (s.hau_phau_id === nurseId || (s.additional_hau_phau_ids || []).includes(nurseId)) { hauPhau++; roles.push('Hậu phẫu'); }
    if (roles.length) perCase.push({ name: s.customer_name || '—', surgeryType: s.surgery_type || 'Tiểu phẫu', roles, bonus });
  }
  return { trucDem, pm1, pm2, pm3, hauPhau, thuongTrucDem, thuongPhuMo, tongHH: thuongTrucDem + thuongPhuMo, perCase };
};

// ===================== MỔ ĐỐI TÁC =====================
// Khách của đối tác thuê phòng khám mổ.
//   • Bác sĩ mổ: 50% tiền nhận từ đối tác (partner_fee).
//   • Phụ mổ điều dưỡng: theo bậc PHU_MO_BONUS (Đại/Tiểu) — như khách nội bộ.
export const PARTNER_BACSI_RATE = 0.5;
export const computePartner = (partnerRows = [], staffId) => {
  let bacSiCong = 0, phuMoBonus = 0;
  const bacSiCases = [], phuMoCases = [];
  for (const s of partnerRows) {
    const tier = PHU_MO_BONUS[s.surgery_type] || PHU_MO_BONUS['Tiểu phẫu'];
    // Công BS = 50% TỔNG THU ĐỐI TÁC (partner_fee = tiền PT + vật tư), chỉ khi đối tác đã thanh toán
    const partnerTotal = Number(s.partner_fee) || (Number(s.surgery_fee || 0) + Number(s.material_fee || 0));
    if (s.bac_si_id === staffId && s.partner_paid) {
      const cong = Math.round(partnerTotal * PARTNER_BACSI_RATE);
      bacSiCong += cong;
      bacSiCases.push({ name: s.customer_name || '—', surgeryType: s.surgery_type || 'Tiểu phẫu', partner: s.partner_name || '', fee: partnerTotal, cong });
    }
    const roles = []; let bonus = 0;
    if (s.phu_mo_1_id === staffId) { roles.push('Phụ mổ 1'); bonus += tier[1]; }
    if (s.phu_mo_2_id === staffId) { roles.push('Phụ mổ 2'); bonus += tier[2]; }
    if (s.phu_mo_3_id === staffId) { roles.push('Phụ mổ 3'); bonus += tier[3]; }
    if (roles.length) {
      phuMoBonus += bonus;
      phuMoCases.push({ name: s.customer_name || '—', surgeryType: s.surgery_type || 'Tiểu phẫu', partner: s.partner_name || '', roles, bonus });
    }
  }
  return { bacSiCong, phuMoBonus, tongHH: bacSiCong + phuMoBonus, bacSiCases, phuMoCases };
};

// ===================== SEEDING =====================
// Team seeding dùng CHUNG 1 tài khoản (không tách theo người).
// Hoa hồng = 20% × (Doanh thu − Viện phí) cho mỗi ca mổ nguồn "Seeding".
export const SEEDING_RATE = 0.2;
export const computeSeeding = (surgeries = []) => {
  let tongHH = 0;
  const perCase = [];
  for (const s of surgeries) {
    const cong = Math.max(0, Number(s.revenue || 0) - Number(s.hospital_fee || 0)) * SEEDING_RATE;
    tongHH += cong;
    perCase.push({ name: s.customer_name || '—', revenue: Number(s.revenue || 0), fee: Number(s.hospital_fee || 0), cong });
  }
  return { tongHH: Math.round(tongHH), perCase };
};

// ===================== BÁC SĨ (công mổ) =====================
// Công mổ theo doanh thu ca: Tiểu phẫu 10% · Đại phẫu 5%.
// surgeries: ca phẫu thuật trong tháng; doctorId: bác sĩ mổ (bac_si_id).
export const bacSiRate = (surgeryType) => (surgeryType === 'Đại phẫu' ? 0.05 : 0.10);
export const computeBacSi = (surgeries = [], doctorId) => {
  let tongHH = 0;
  const perCase = [];
  for (const s of surgeries) {
    if (s.bac_si_id !== doctorId) continue;
    const rate = bacSiRate(s.surgery_type);
    const rev = Number(s.revenue || 0);
    const cong = Math.round(rev * rate);
    tongHH += cong;
    perCase.push({ name: s.customer_name || '—', surgeryType: s.surgery_type || 'Tiểu phẫu', revenue: rev, ratePct: rate * 100, cong });
  }
  return { tongHH, perCase };
};

// ===================== TELESALE =====================
// Thưởng doanh thu telesale theo bậc tổng doanh thu: <500tr=0.5% | <1 tỷ=1% | ≥1 tỷ=1.5%
export const telesaleRevRate = (rev) => {
  if (rev <= 0) return 0;
  if (rev < 500_000_000) return 0.5;
  if (rev < 1_000_000_000) return 1;
  return 1.5;
};

// Tính chỉ số + hoa hồng Telesale.
//   phones   : tổng SĐT nhận trong tháng (từ page_daily_reports tag telesale)
//   appts    : lịch hẹn theo appointment_date trong tháng (ĐÃ loại tái khám)
//   bongRows : khách bị đánh giá BONG trong tháng (bong_date trong tháng)
//   cocRows  : khách bị đánh giá CỌC trong tháng (deposit_date trong tháng)
//   surgRows : khách phẫu thuật trong tháng (surgery_date trong tháng)
// Phần chia của 1 telesale trên 1 khách: 1/2 nếu có 2 telesale phụ trách, ngược lại = 1
export const telesaleShare = (row) => (row?.telesale_id_2 ? 0.5 : 1);

// Nguồn khách "quen/CTV" → telesale (giống sale offline) chỉ nhận 50% hoa hồng ca đó
// (áp dụng cho CẢ thưởng doanh thu LẪN thưởng hẹn).
export const isHalfSource = (a) => SALE_HALF_SOURCES.includes(a?.customer_source);
// Hệ số hoa hồng telesale/khách = chia sẻ co-care (½ nếu 2 telesale) × (½ nếu nguồn quen/CTV)
export const telesaleFactor = (row) => telesaleShare(row) * (isHalfSource(row) ? 0.5 : 1);

// QUY TẮC THƯỞNG LỊCH HẸN (áp dụng khi caller truyền `prior` + rows có phone/consult_received):
//   1) Giai đoạn Bong/Cọc CHỈ thưởng khi khách đã được TIẾP NHẬN TƯ VẤN (consult_received).
//   2) Khách đã bong/cọc từ TRƯỚC tháng này (so theo SĐT) mà tháng này tái tư vấn vẫn
//      bong/cọc (không lên phẫu thuật) -> KHÔNG thưởng lại. Chỉ khi lên PHẪU THUẬT
//      mới cộng nốt PHẦN CÒN LẠI của hành trình (tránh phát sinh chi phí trùng).
export const computeTelesale = ({ phones = 0, appts = [], bongRows = [], cocRows = [], surgRows = [], prior = null }) => {
  const tongLichHen = appts.length; // số lịch hẹn (đếm đủ, không chia)
  const tyLeChotHen = phones > 0 ? (tongLichHen / phones) * 100 : 0;

  // Giai đoạn đã tính thưởng TRƯỚC tháng này của khách (so theo SĐT): 'coc' | 'bong' | null
  const priorStage = (a) => {
    if (!prior) return null;
    const ph = normPhone(a?.phone);
    if (!ph) return null;
    if (prior.coc.has(ph)) return 'coc';
    if (prior.bong.has(ph)) return 'bong';
    return null;
  };
  // Lý do KHÔNG thưởng giai đoạn bong/cọc trong tháng (null = được thưởng)
  const stageBlock = (a) => {
    if (prior && !a.consult_received) return 'Chưa tiếp nhận tư vấn';
    const ps = priorStage(a);
    if (ps) return 'Đã tính từ tháng trước';
    return null;
  };

  // Doanh thu cá nhân: chia đều nếu 2 telesale + giảm 50% nếu nguồn quen/CTV
  const doanhThu = surgRows.reduce((s, a) => s + Number(a.revenue || 0) * telesaleFactor(a), 0);

  const dtRate = telesaleRevRate(doanhThu);
  const thuongDoanhThu = Math.round(doanhThu * dtRate / 100);

  // Thưởng hẹn khách — trả theo từng giai đoạn (bong/cọc → phẫu thuật).
  // Tổng mỗi ca: Đại phẫu 500k, Tiểu phẫu 300k. Co-care 2 telesale → chia đôi.
  //   Tiểu: bong 150k (+150k khi PT) | cọc 200k (+100k khi PT) | trực tiếp 300k
  //   Đại : bong 200k (+300k khi PT) | cọc 300k (+200k khi PT) | trực tiếp 500k
  const isDai = (a) => a?.surgery_type === 'Đại phẫu';
  let thuongLichHen = 0;
  let bongPaid = 0, cocPaid = 0;
  // Khách bị BONG (chưa lên PT) — chỉ thưởng khi đủ điều kiện (tiếp nhận TV + lần đầu)
  for (const a of bongRows) {
    if (stageBlock(a)) continue;
    thuongLichHen += (isDai(a) ? 200000 : 150000) * telesaleFactor(a); bongPaid++;
  }
  // Khách CỌC (chưa lên PT)
  for (const a of cocRows) {
    if (stageBlock(a)) continue;
    thuongLichHen += (isDai(a) ? 300000 : 200000) * telesaleFactor(a); cocPaid++;
  }
  // Khi lên PHẪU THUẬT — cộng phần còn lại tùy hành trình.
  // Hành trình lấy từ chính dòng khách (bong_date/deposit_date) HOẶC lịch sử tháng trước
  // theo SĐT (khách tái tư vấn tạo lịch mới không mang theo mốc cũ).
  let direct = 0, fromBong = 0, fromCoc = 0;
  const surgJourney = (a) => {
    if (a.bong_date) return 'bong';
    if (a.deposit_date) return 'coc';
    return priorStage(a); // 'coc' | 'bong' | null
  };
  for (const a of surgRows) {
    const sh = telesaleFactor(a);
    const dai = isDai(a);
    const j = surgJourney(a);
    if (j === 'bong') { thuongLichHen += (dai ? 300000 : 150000) * sh; fromBong++; }
    else if (j === 'coc') { thuongLichHen += (dai ? 200000 : 100000) * sh; fromCoc++; }
    else { thuongLichHen += (dai ? 500000 : 300000) * sh; direct++; }
  }
  thuongLichHen = Math.round(thuongLichHen);

  const tongHH = thuongDoanhThu + thuongLichHen;

  // Chi tiết thưởng theo TỪNG khách (để bảng lương hiển thị chi tiết)
  const perCustomer = [];
  for (const a of surgRows) {
    const sh = telesaleShare(a); const half = isHalfSource(a); const factor = telesaleFactor(a);
    const dai = isDai(a);
    const rev = Number(a.revenue || 0) * factor;
    const hhRev = Math.round(rev * dtRate / 100);
    const j = surgJourney(a);
    let hhHen, journey;
    if (j === 'bong') { hhHen = (dai ? 300000 : 150000) * factor; journey = a.bong_date ? 'Bong → PT' : 'Bong tháng trước → PT'; }
    else if (j === 'coc') { hhHen = (dai ? 200000 : 100000) * factor; journey = a.deposit_date ? 'Cọc → PT' : 'Cọc tháng trước → PT'; }
    else { hhHen = (dai ? 500000 : 300000) * factor; journey = 'Trực tiếp'; }
    hhHen = Math.round(hhHen);
    perCustomer.push({ name: a.customer_name || '—', stage: 'Phẫu thuật', journey, dai, share: sh, half, source: a.customer_source || '', revenue: rev, hhRev, hhHen, hh: hhRev + hhHen });
  }
  for (const a of bongRows) {
    const factor = telesaleFactor(a); const half = isHalfSource(a);
    const block = stageBlock(a);
    const hhHen = block ? 0 : Math.round((isDai(a) ? 200000 : 150000) * factor);
    perCustomer.push({ name: a.customer_name || '—', stage: 'Bong', journey: block ? `Bong — ${block} (0đ)` : 'Bong (chưa PT)', dai: isDai(a), share: telesaleShare(a), half, source: a.customer_source || '', revenue: 0, hhRev: 0, hhHen, hh: hhHen });
  }
  for (const a of cocRows) {
    const factor = telesaleFactor(a); const half = isHalfSource(a);
    const block = stageBlock(a);
    const hhHen = block ? 0 : Math.round((isDai(a) ? 300000 : 200000) * factor);
    perCustomer.push({ name: a.customer_name || '—', stage: 'Cọc', journey: block ? `Cọc — ${block} (0đ)` : 'Cọc (chưa PT)', dai: isDai(a), share: telesaleShare(a), half, source: a.customer_source || '', revenue: 0, hhRev: 0, hhHen, hh: hhHen });
  }

  return {
    phones, tongLichHen, tyLeChotHen, doanhThu, dtRate,
    thuongDoanhThu, thuongLichHen, tongHH,
    bongCount: bongRows.length, cocCount: cocRows.length, ptCount: surgRows.length,
    bongPaid, cocPaid,
    direct, fromBong, fromCoc, perCustomer,
  };
};

// Tính bộ chỉ số Sale Offline cho 1 nhân sự.
//   appts     : lịch hẹn trong tháng theo appointment_date (ĐÃ loại tái khám)
//   surgeries : khách phẫu thuật trong tháng theo surgery_date (status=phau_thuat)
// Nguồn khách "quen/CTV" → Sale Offline chỉ tính 50% phần doanh thu cơ bản (upsale vẫn 100%)
export const SALE_HALF_SOURCES = ['Người quen', 'CTV'];
const saleBaseOf = (a) => {
  let base = Number(a.revenue || 0) - Number(a.upsale_revenue || 0);
  if (base < 0) base = 0;
  if (SALE_HALF_SOURCES.includes(a.customer_source)) base = base / 2;
  return base;
};

export const computeSaleOffline = (appts = [], surgeries = [], period = null) => {
  const total = appts.length;                 // Tổng lịch hẹn (mẫu số tỉ lệ chốt)
  const cntPT = surgeries.length;             // Khách phẫu thuật (tử số)
  const cntCoc = appts.filter(a => a.status === 'coc').length;
  const cntBong = appts.filter(a => a.status === 'bong').length;
  const closeRate = total > 0 ? (cntPT / total) * 100 : 0;

  const upsale = surgeries.reduce((s, a) => s + Number(a.upsale_revenue || 0), 0);
  // Tổng phần cơ bản (đã giảm 50% với nguồn quen/CTV)
  const sumBase = surgeries.reduce((s, a) => s + saleBaseOf(a), 0);
  // Doanh thu cá nhân ghi nhận KPI = phần cơ bản (đã điều chỉnh) + upsale
  const doanhThu = sumBase + upsale;

  // Thưởng doanh thu = phần cơ bản × A% (A theo bậc doanh thu cá nhân)
  const dtRate = saleRevCommissionRate(doanhThu, period);
  const hhDoanhThu = Math.round(sumBase * dtRate / 100);

  // Thưởng upsale = Σ (upsale từng khách × B% theo bậc upsale của khách đó)
  const hhUpsale = surgeries.reduce((s, a) => {
    const u = Number(a.upsale_revenue || 0);
    return s + Math.round(u * saleUpsaleRate(u, period) / 100);
  }, 0);

  const tongHH = hhDoanhThu + hhUpsale;

  // Chi tiết hoa hồng theo TỪNG khách (để hiển thị bảng lương chi tiết)
  const perCustomer = surgeries.map(a => {
    const base = saleBaseOf(a);
    const u = Number(a.upsale_revenue || 0);
    const upRate = saleUpsaleRate(u, period);
    const hhBase = Math.round(base * dtRate / 100);
    const hhUp = Math.round(u * upRate / 100);
    return {
      name: a.customer_name || '—',
      source: a.customer_source || '',
      service: a.service || '',
      revenue: Number(a.revenue || 0),
      upsale: u,
      base,                       // phần cơ bản đã điều chỉnh (quen/CTV × 50%)
      dtRate, upRate,
      hhBase, hhUp,
      hh: hhBase + hhUp,
    };
  });

  return { total, cntPT, cntCoc, cntBong, closeRate, doanhThu, upsale, dtRate, hhDoanhThu, hhUpsale, tongHH, perCustomer };
};

// ============================================================
// Tính 1 DÒNG LƯƠNG cho 1 nhân sự từ dữ liệu nguồn.
// Dùng chung cho Bảng lương (admin) và trang "Lương của tôi" (tính live).
// Trả về đúng tên trường như bảng `payroll` để hiển thị thống nhất.
// ============================================================
export const PAYROLL_STANDARD_DAYS = 26;

// Lương tăng ca: mỗi ngày tính theo hệ số (CN 200% | thường 150%).
// TỔNG giờ đi muộn/về sớm trong tháng được TRỪ khỏi tổng giờ tăng ca,
// phần còn lại tính theo hệ số trung bình của các ca tăng ca.
//   VD: tăng ca 10h, đi muộn/về sớm 3h -> chỉ trả 7h tăng ca.
export const computeOvertime = (records = [], base = 0, D = PAYROLL_STANDARD_DAYS) => {
  const unit = Number(base || 0) / D / 8; // lương 1 giờ thường
  let otHours = 0, weighted = 0, leHours = 0;
  for (const a of records) {
    const ot = Number(a.overtime_hours || 0);
    if (ot > 0) { const rate = new Date(a.date).getDay() === 0 ? 2 : 1.5; otHours += ot; weighted += ot * rate; }
    leHours += Number(a.late_early_hours || 0);
  }
  const netHours = Math.max(0, otHours - leHours);
  const avgRate = otHours > 0 ? weighted / otHours : 0;
  const pay = Math.round(netHours * avgRate * unit);
  return { otHours, leHours, netHours, avgRate, unit, pay };
};
export const CLIP_APPROVE_BONUS = 500000; // thưởng editor mỗi clip được Ads duyệt chạy Ads

// Hoa hồng BÁN SẢN PHẨM của 1 nhân sự: tổng commission_amount các đơn họ bán (đã lọc theo tháng)
export const productSalesHH = (rows = [], staffId) => {
  const mine = (rows || []).filter(r => r.seller_id === staffId);
  return {
    tongHH: mine.reduce((s, r) => s + Number(r.commission_amount || 0), 0),
    doanhSo: mine.reduce((s, r) => s + Number(r.amount || 0), 0),
    perOrder: mine.map(r => ({ name: r.customer_name || 'Khách', product: r.product_name, qty: Number(r.quantity || 1), amount: Number(r.amount || 0), pct: Number(r.commission_pct || 0), hh: Number(r.commission_amount || 0), date: r.sold_at })),
  };
};

export const computePayrollRow = ({ staff, att = [], appts = [], surg = [], bong = [], coc = [], pages = [], adv = [], salAdv = [], contentWins = [], partner = [], seeding = [], productSales = [], prior = null, saved = null, period = null }) => {
  const D = PAYROLL_STANDARD_DAYS;
  // Số công = ngày CÓ MẶT (present/muộn/về sớm = 1) + nghỉ nửa ngày (0.5)
  const workingDays = att.filter(a => a.staff_id === staff.id)
    .reduce((s, a) => s + (['present', 'late', 'early_leave'].includes(a.status) ? 1 : a.status === 'half_day' ? 0.5 : 0), 0);
  const effectiveBase = Number(staff.base_salary || 0) * (staff.employment_status === 'probation' ? 0.85 : 1);
  // Lương cố định: nhận đủ lương tháng, KHÔNG trừ theo ngày công (khớp Bảng lương admin)
  const luongCong = staff.fixed_salary ? Math.round(effectiveBase) : Math.round(effectiveBase / D * workingDays);
  const phuCap = Number(staff.allowance || 0);
  // Tăng ca (đã trừ giờ đi muộn/về sớm) — xem computeOvertime
  const overtime = computeOvertime(att.filter(a => a.staff_id === staff.id), staff.base_salary, D).pay;

  const commissionForRole = (role) => {
    if (role === 'sale_offline') return computeSaleOffline(appts.filter(a => a.sale_id === staff.id && !isRecheck(a)), surg.filter(a => a.sale_id === staff.id), period).tongHH;
    if (role === 'telesale') {
      const mine = (a) => a.telesale_id === staff.id || a.telesale_id_2 === staff.id;
      const phones = pages.filter(p => p.telesale_id === staff.id).reduce((x, p) => x + Number(p.total_phones || 0), 0);
      return computeTelesale({ phones, appts: appts.filter(a => mine(a) && !isRecheck(a)), bongRows: bong.filter(mine), cocRows: coc.filter(mine), surgRows: surg.filter(mine), prior }).tongHH;
    }
    if (role === 'truc_page') return computeTrucPage(pages.filter(p => p.staff_id === staff.id)).hh;
    if (role === 'dieu_duong') return computeDieuDuong(surg, staff.id).tongHH;
    if (role === 'bac_si') return computeBacSi(surg, staff.id).tongHH; // công mổ (trước đây thiếu -> "Lương của tôi" lệch Bảng lương)
    // Team seeding dùng chung 1 tài khoản → hoa hồng tính trên TẤT CẢ ca nguồn Seeding
    if (role === 'seeding') return computeSeeding(seeding).tongHH;
    return 0;
  };
  // Thưởng content cho editor: Win (win_amount) + Duyệt chạy Ads (500k/clip).
  // Editor OUTSOURCE không nhận 500k/clip duyệt (đã trả theo hợp đồng ngoài).
  const isOutsource = staff.position === 'Outsource';
  const winBonus = contentWins.filter(w => w.editor_id === staff.id)
    .reduce((s, w) => s + (w.win ? Number(w.win_amount || 0) : 0) + (w.approved_to_run && !isOutsource ? CLIP_APPROVE_BONUS : 0), 0);
  // Mổ đối tác: BS 50% tiền đối tác + phụ mổ điều dưỡng (áp dụng cho mọi nhân sự được phân)
  const partnerHH = computePartner(partner, staff.id).tongHH;
  // Hoa hồng bán sản phẩm: mọi nhân sự bán được (product_sales.seller_id), tính theo tháng bán
  const productHH = productSalesHH(productSales, staff.id).tongHH;
  const commission = [staff.role, staff.role_2].filter(Boolean).reduce((sum, role) => sum + commissionForRole(role), 0) + winBonus + partnerHH + productHH;

  const otherBonus = Number(saved?.other_bonus || 0);
  const otherDeduction = Number(saved?.other_deduction || 0);
  const advance = adv.filter(a => a.staff_id === staff.id).reduce((s, a) => s + Number(a.amount || 0), 0);       // tạm ứng chi (chi hộ) → CỘNG
  const salaryAdvance = salAdv.filter(a => a.staff_id === staff.id).reduce((s, a) => s + Number(a.amount || 0), 0); // ứng lương → TRỪ
  const gross = luongCong + phuCap + commission + overtime + advance + otherBonus;
  const net = gross - salaryAdvance - otherDeduction;

  return {
    base_salary: Number(staff.base_salary || 0), working_days: workingDays, salary_by_attendance: luongCong,
    allowance: phuCap, total_commission: commission, overtime_pay: overtime, unpaid_advance: advance,
    salary_advance: salaryAdvance, other_bonus: otherBonus, other_deduction: otherDeduction,
    gross_income: gross, total_deductions: salaryAdvance + otherDeduction, net_salary: net,
  };
};
