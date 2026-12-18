// ============================================================
// DỊCH VỤ THEO TỪNG THẺ + GIÁ — quy tắc dùng chung cho mọi màn.
//   service_items       = dự kiến (đặt lịch / tư vấn / cọc) -> Bill dự kiến
//   service_items_final = đã chốt (Đánh giá -> Phẫu thuật)  -> Doanh thu, Upsale
//   1 thẻ = { name, price, upsale }; price '' / null = chưa báo giá; upsale NẰM TRONG doanh thu.
// Phải khớp với trigger appt_service_items_sync (supabase/service_items.sql) — DB tính lại lần cuối.
// ============================================================
import { norm, splitServices } from '@/lib/serviceText';

const PRICERS = ['sale_offline', 'admin'];
// Người được điền GIÁ dịch vụ khi đặt lịch / đánh giá: Sale + Admin (tính cả vai trò phụ)
export const canPriceServices = (p) => [p?.role, p?.role_2].some(r => PRICERS.includes(r));

const hasPrice = (it) => it?.price !== '' && it?.price != null;
export const isRecheckText = (s) => /^\[Tái khám\]/i.test(String(s || ''));

// "GỌT HÀM" -> "Gọt hàm"; chữ viết tắt ngắn (PRP, HIFU) giữ nguyên
export const tidyServiceName = (s) => {
  const t = String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().replace(/^[-–•*.\s]+|[-–:.\s]+$/g, '');
  if (!t) return '';
  const base = t === t.toUpperCase() && (t.includes(' ') || t.length > 4) ? t.toLowerCase() : t;
  return base.charAt(0).toUpperCase() + base.slice(1);
};

export const cleanItems = (items) => (Array.isArray(items) ? items : [])
  .map(it => ({ name: String(it?.name || '').replace(/\s+/g, ' ').trim(), price: hasPrice(it) ? Number(it.price) : null, upsale: !!it?.upsale }))
  .filter(it => it.name);
export const sumItems = (items) => cleanItems(items).reduce((s, it) => s + (it.price || 0), 0);
export const sumUpsale = (items) => cleanItems(items).reduce((s, it) => s + (it.upsale ? it.price || 0 : 0), 0);
export const anyPrice = (items) => cleanItems(items).some(it => it.price != null);
export const itemsText = (items) => cleanItems(items).map(it => it.name).join(', ');

// Khách cũ chỉ có 1 dòng chữ -> tách thành thẻ chưa có giá (1 dịch vụ duy nhất thì lấy luôn tổng tiền)
const fromText = (text, total) => {
  const names = splitServices(text).map(tidyServiceName).filter(Boolean);
  return names.map(name => ({ name, price: names.length === 1 && Number(total) > 0 ? Number(total) : '', upsale: false }));
};
const copy = (items) => cleanItems(items).map(it => ({ ...it, price: it.price ?? '' }));

// Thẻ ban đầu khi mở form DỰ KIẾN
export const expectedItemsOf = (app) => {
  if (!app || isRecheckText(app.service)) return [];
  return app.service_items?.length ? copy(app.service_items) : fromText(app.service, app.expected_bill);
};
// Thẻ ban đầu khi mở form CHỐT: đã chốt trước đó -> lấy lại; chưa -> chép từ dự kiến cho sale sửa
export const finalItemsOf = (app) => {
  if (!app) return [];
  if (app.service_items_final?.length) return copy(app.service_items_final);
  if (Number(app.revenue) > 0) {
    const rev = Number(app.revenue);
    const up = Math.min(Number(app.upsale_revenue) || 0, rev);
    const items = fromText(app.service, rev);
    if (items.length !== 1 || !up) return items;
    return up === rev ? [{ ...items[0], upsale: true }] : [{ ...items[0], price: rev - up }, { name: 'Upsale', price: up, upsale: true }];
  }
  return expectedItemsOf(app).map(it => ({ ...it, upsale: false }));
};

export const itemsError = (items, { final = false } = {}) => {
  const list = cleanItems(items);
  if (!list.length) return 'Thêm ít nhất 1 dịch vụ';
  const seen = new Set();
  for (const it of list) {
    const k = norm(it.name);
    if (seen.has(k)) return `Dịch vụ "${it.name}" bị trùng`;
    seen.add(k);
    if (final && it.price == null) return `Chưa điền giá: ${it.name}`;
  }
  return null;
};

// Phần dữ liệu gửi lên DB (kèm cột cũ để màn chưa đọc thẻ vẫn đúng)
export const expectedPatch = (items, fallbackBill) => {
  const list = cleanItems(items);
  return {
    service_items: list.length ? list : null,
    service: itemsText(list) || null,
    ...(anyPrice(list) ? { expected_bill: sumItems(list) } : fallbackBill !== undefined ? { expected_bill: Number(fallbackBill) || 0 } : {}),
  };
};
export const finalPatch = (items) => {
  const list = cleanItems(items);
  return { service_items_final: list, service: itemsText(list), revenue: sumItems(list), upsale_revenue: sumUpsale(list) };
};
export const sameItems = (a, b) => JSON.stringify(cleanItems(a)) === JSON.stringify(cleanItems(b));

// SỬA 1 lịch đang có: thẻ không đổi -> không gửi gì (khách cũ giữ nguyên chữ + số tổng)
export const expectedChange = (app, items) => (app && sameItems(items, expectedItemsOf(app)) ? {} : expectedPatch(items));
export const finalChange = (app, items) => (app?.status === 'phau_thuat' && sameItems(items, finalItemsOf(app)) ? {} : finalPatch(items));
// Lỗi khi chốt phẫu thuật (ca cũ đã mổ, không sửa thẻ -> không bắt điền lại giá)
export const finalError = (app, items) => (app?.status === 'phau_thuat' && sameItems(items, finalItemsOf(app)) ? null : itemsError(items, { final: true }));

// Số tổng của khách cũ (chưa có thẻ) để form nhắc lại
export const legacyBill = (app) => (app && !app.service_items?.length ? Number(app.expected_bill) || 0 : 0);
export const legacyOf = (app) => (app && !app.service_items_final?.length && Number(app.revenue) > 0
  ? { legacyTotal: Number(app.revenue), legacyUpsale: Number(app.upsale_revenue) || 0 } : {});

// Dòng để thống kê theo từng dịch vụ: có thẻ chốt -> mỗi thẻ 1 dòng; khách cũ -> giữ nguyên cả cụm
export const revenueLines = (a, total) => {
  const list = cleanItems(a?.service_items_final);
  return list.length ? list.map(it => ({ name: it.name, revenue: it.price || 0 })) : [{ name: String(a?.service || '').trim(), revenue: total }];
};
