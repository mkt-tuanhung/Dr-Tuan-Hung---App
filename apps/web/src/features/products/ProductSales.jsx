// ============================================================
// BÁN SẢN PHẨM — dùng chung cho hồ sơ khách (Data khách), Hồ sơ 360, Doanh thu, Bảng lương
//   • products      : danh mục + % hoa hồng (admin / kế toán quản lý)
//   • product_sales : đơn bán gắn khách (SĐT + Data khách) + người bán + % chốt lúc bán
//   DB: supabase/product_sales.sql (trigger ps_guard kiểm soát quyền, ngày, tháng đã chốt lương)
// ============================================================
import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ShoppingBag, Plus, Trash2, Save, Loader2, Package, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/contexts/AuthContext.jsx';
import { useStaff } from '@/features/crm/C360Editors.jsx';

export const money = (n) => `${Math.round(Number(n || 0)).toLocaleString('vi-VN')}đ`;
export const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, d) => new Date(Date.parse(ymd + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
export const fmtDay = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
export const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);
// Chặng chăm sóc nơi bán được sản phẩm (mỗi hành trình tự ghi đơn của mình)
export const PS_STAGES = {
  tu_van: { label: 'Sale tư vấn', cls: 'bg-blue-50 text-blue-700' },
  phau_thuat: { label: 'Ca phẫu thuật', cls: 'bg-violet-50 text-violet-700' },
  hau_phau: { label: 'Hậu phẫu', cls: 'bg-teal-50 text-teal-700' },
  cskh: { label: 'CSKH', cls: 'bg-amber-50 text-amber-700' },
  khac: { label: 'Hồ sơ khách', cls: 'bg-slate-100 text-slate-600' },
};
// Chặng mặc định theo bộ phận người ghi (khi ghi từ Hồ sơ 360 / Data khách)
export const stageOfProfile = (p) => {
  const r = [p?.role, p?.role_2];
  if (r.includes('cskh')) return 'cskh';
  if (r.includes('dieu_duong')) return 'hau_phau';
  if (r.includes('sale_offline') || r.includes('telesale')) return 'tu_van';
  return 'khac';
};
// % hoa hồng mặc định cho sản phẩm gõ mới (chưa có trong danh mục) — admin chỉnh từng sản phẩm ở Danh mục
export const DEFAULT_PCT = 10;
const normName = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const isPsManager = (profile) => ['admin', 'accountant'].some(r => [profile?.role, profile?.role_2].includes(r));
export const errText = (e) => (/product_sales|products/.test(e?.message || '') && /does not exist|schema cache/.test(e?.message || '')
  ? 'Chưa bật tính năng Bán sản phẩm trên database (chạy supabase/product_sales.sql)' : (e?.message || String(e)));

// ---------- Danh mục sản phẩm ----------
export function useProducts({ all = false } = {}) {
  const [list, setList] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let q = supabase.from('products').select('*').order('sort').order('name');
    if (!all) q = q.eq('is_active', true);
    q.then(({ data }) => setList(data || []));
  }, [all, tick]);
  return { products: list, reloadProducts: () => setTick(t => t + 1) };
}

// ---------- Đơn bán của 1 khách (theo SĐT 9 số cuối + Data khách) ----------
export function useCustomerProductSales({ phone, dataId }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const k = phoneKey(phone);
  const reload = useCallback(async () => {
    if (k.length < 9 && !dataId) { setRows([]); setLoading(false); return; }
    setLoading(true);
    const conds = [];
    if (k.length === 9) conds.push(`phone_key.eq.${k}`);
    if (dataId) conds.push(`data_id.eq.${dataId}`);
    const { data, error: e } = await supabase.from('product_sales')
      .select('*, seller:profiles!seller_id(full_name), creator:profiles!created_by(full_name)').or(conds.join(','))
      .order('sold_at', { ascending: false }).order('created_at', { ascending: false });
    setError(e || null); setRows(data || []); setLoading(false);
  }, [k, dataId]);
  useEffect(() => { reload(); }, [reload]);
  return { rows, loading, error, reload };
}

// ---------- Khối "Sản phẩm" trong hồ sơ khách ----------
export function CustomerProductsPanel({ phone, dataId, customerName, ps, onChanged, stage, appointmentId, defaultOpen = false }) {
  const { profile } = useAuth();
  const mgr = isPsManager(profile);
  const { products } = useProducts();
  const staff = useStaff();
  const sellers = staff.filter(s => s.is_active !== false);
  const [open, setOpen] = useState(defaultOpen);
  const today = vnToday();
  const blank = { product_name: '', quantity: '1', unit_price: '', amount: '', seller_id: profile?.id || '', sold_at: today, note: '' };
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  // Sản phẩm: gõ tự do hoặc chọn gợi ý; trùng tên danh mục thì lấy % hoa hồng của sản phẩm đó
  const prod = products.find(p => normName(p.name) === normName(f.product_name));
  const amountAuto = Number(f.quantity || 0) * Number(String(f.unit_price).replace(/\D/g, '') || 0);
  const amount = f.amount !== '' ? Number(String(f.amount).replace(/\D/g, '')) : amountAuto;
  const pct = prod ? Number(prod.commission_pct || 0) : DEFAULT_PCT;
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));

  const save = async () => {
    if (!f.product_name.trim()) { toast.error('Nhập tên sản phẩm'); return; }
    if (!(Number(f.quantity) > 0)) { toast.error('Nhập số lượng'); return; }
    if (!(amount > 0)) { toast.error('Nhập đơn giá / thành tiền'); return; }
    if (!f.seller_id) { toast.error('Chọn người bán — người nhận hoa hồng'); return; }
    setSaving(true);
    const { error } = await supabase.from('product_sales').insert({
      data_id: dataId || null, phone: phone || null, customer_name: customerName || null,
      product_id: prod?.id || null, product_name: prod?.name || f.product_name.trim(), quantity: Number(f.quantity),
      unit_price: Number(String(f.unit_price).replace(/\D/g, '') || 0), amount, commission_pct: pct,
      seller_id: f.seller_id, sold_at: f.sold_at || today, note: f.note.trim() || null,
      stage: stage || stageOfProfile(profile), appointment_id: appointmentId || null,
    });
    setSaving(false);
    if (error) { toast.error('Lỗi: ' + errText(error)); return; }
    toast.success('Đã ghi bán sản phẩm');
    setF(blank); setOpen(false); ps.reload(); onChanged?.();
  };
  const del = async (r) => {
    if (!confirm(`Xoá đơn "${r.product_name}" ${money(r.amount)}?`)) return;
    const { error } = await supabase.from('product_sales').delete().eq('id', r.id);
    if (error) { toast.error('Lỗi: ' + errText(error)); return; }
    toast.success('Đã xoá'); ps.reload(); onChanged?.();
  };
  const canDel = (r) => mgr || (r.created_by === profile?.id && Date.now() - new Date(r.created_at).getTime() < 24 * 3600_000);
  const seeHH = (r) => mgr || r.seller_id === profile?.id || r.created_by === profile?.id;
  const total = ps.rows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const inp = 'w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-[14px] outline-none focus:border-teal-400';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-[13.5px] text-slate-600">
          <ShoppingBag className="w-4 h-4 inline -mt-0.5 mr-1 text-teal-600" />
          {ps.rows.length ? <>Đã mua <b>{ps.rows.length}</b> lần · tổng <b className="text-teal-700">{money(total)}</b></> : 'Chưa mua sản phẩm nào'}
        </div>
        {!open && <button type="button" onClick={() => { setF({ ...blank, seller_id: profile?.id || '' }); setOpen(true); }} className="e-btn e-btn-primary e-btn-sm"><Plus className="w-4 h-4" /> Ghi bán sản phẩm</button>}
      </div>

      {open && (
        <div className="rounded-2xl border border-teal-100 bg-teal-50/40 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between"><div className="text-[13.5px] font-bold text-slate-800">Ghi bán sản phẩm cho {customerName || 'khách'}</div>
            <button type="button" aria-label="Đóng" onClick={() => setOpen(false)} className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:bg-white"><X className="w-4 h-4" /></button></div>
          <>
            <div>
              <label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Sản phẩm * <span className="font-normal text-slate-400">(gõ tên hoặc chọn gợi ý)</span></label>
              <input list={`ps-products-${dataId || phone || 'x'}`} value={f.product_name} onChange={e => setF(x => ({ ...x, product_name: e.target.value, amount: '' }))} placeholder="VD: Kem phục hồi sau mổ, Đai định hình…" className={inp} />
              <datalist id={`ps-products-${dataId || phone || 'x'}`}>{products.map(p => <option key={p.id} value={p.name} />)}</datalist>
              {f.product_name.trim() && <div className="text-[11.5px] mt-1 text-slate-500">{prod ? <>Có trong danh mục · hoa hồng {pct}%{Number(prod.price) > 0 ? ` · giá gợi ý ${money(prod.price)}` : ''}</> : <>Sản phẩm mới · hoa hồng mặc định {pct}% (tự thêm vào danh mục)</>}</div>}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Số lượng</label>
                <input type="number" min="1" value={f.quantity} onChange={e => { set('quantity', e.target.value); set('amount', ''); }} className={`${inp} tabular-nums`} /></div>
              <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Giá bán *</label>
                <input inputMode="numeric" placeholder={prod && Number(prod.price) > 0 ? Number(prod.price).toLocaleString('vi-VN') : 'Tự điền'} value={f.unit_price ? Number(String(f.unit_price).replace(/\D/g, '')).toLocaleString('vi-VN') : ''} onChange={e => { set('unit_price', e.target.value.replace(/\D/g, '')); set('amount', ''); }} className={`${inp} tabular-nums`} /></div>
              <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Thành tiền thực thu</label>
                <input inputMode="numeric" value={amount ? amount.toLocaleString('vi-VN') : ''} onChange={e => set('amount', e.target.value.replace(/\D/g, ''))} className={`${inp} tabular-nums font-semibold`} title="Sửa nếu có giảm giá" /></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Người bán * <span className="font-normal text-slate-400">(nhận hoa hồng)</span></label>
                <select value={f.seller_id} onChange={e => set('seller_id', e.target.value)} className={`${inp} ${f.seller_id && f.seller_id !== profile?.id ? 'border-amber-300 bg-amber-50/50' : ''}`}>
                  <option value="">— Chọn người bán —</option>
                  {sellers.map(s => <option key={s.id} value={s.id}>{s.full_name}{s.id === profile?.id ? ' (tôi)' : ''}</option>)}
                </select>
              </div>
              <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Ngày bán</label>
                <input type="date" value={f.sold_at} max={today} min={mgr ? undefined : addDays(today, -3)} onChange={e => set('sold_at', e.target.value)} className={inp} /></div>
            </div>
            <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Ghi chú</label>
              <input value={f.note} onChange={e => set('note', e.target.value)} placeholder="VD: tặng kèm, giảm 10%…" className={inp} /></div>
            {f.product_name.trim() && amount > 0 && <div className="text-[12.5px] text-slate-600">Hoa hồng cho <b>{sellers.find(x => x.id === f.seller_id)?.full_name || 'người bán'}</b>: <b className="text-teal-700">{money(Math.round(amount * pct / 100))}</b> ({pct}%) — cộng vào lương tháng {f.sold_at.slice(5, 7)}/{f.sold_at.slice(0, 4)}</div>}
            <button type="button" onClick={save} disabled={saving} className="w-full h-11 rounded-xl bg-teal-600 text-white font-bold text-[14px] inline-flex items-center justify-center gap-2 disabled:opacity-60">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu đơn bán
            </button>
          </>
        </div>
      )}

      {ps.error ? <div className="text-[13px] text-rose-600">{errText(ps.error)}</div>
        : ps.loading ? <div className="py-6 grid place-items-center"><Loader2 className="w-5 h-5 animate-spin text-teal-500" /></div>
        : ps.rows.length > 0 && (
          <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
            {ps.rows.map(r => (
              <div key={r.id} className="px-3.5 py-2.5 flex items-start gap-3">
                <span className="w-9 h-9 rounded-full bg-teal-50 text-teal-600 grid place-items-center shrink-0"><Package className="w-4 h-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-[13.5px] font-semibold text-slate-900 truncate">{r.product_name}{Number(r.quantity) !== 1 && <span className="text-slate-500 font-normal"> × {Number(r.quantity)}</span>}</div>
                    <div className="text-[13.5px] font-bold text-slate-900 tabular-nums shrink-0">{money(r.amount)}</div>
                  </div>
                  <div className="text-[12px] text-slate-500 flex flex-wrap gap-x-2">
                    <span>{fmtDay(r.sold_at)}</span><span>· Người bán: <b className="text-slate-700">{r.seller?.full_name || '—'}</b></span>
                    {r.created_by && r.created_by !== r.seller_id && r.creator?.full_name && <span>· Ghi bởi {r.creator.full_name}</span>}
                    {r.stage && PS_STAGES[r.stage] && <span className={`px-1.5 rounded-full text-[11px] font-semibold ${PS_STAGES[r.stage].cls}`}>Bán ở: {PS_STAGES[r.stage].label}</span>}
                    {seeHH(r) && <span className="text-teal-700">· HH {money(r.commission_amount)} ({Number(r.commission_pct)}%)</span>}
                  </div>
                  {r.note && <div className="text-[12px] text-slate-500 mt-0.5">{r.note}</div>}
                </div>
                {canDel(r) && <button type="button" onClick={() => del(r)} title="Xoá đơn" className="text-slate-300 hover:text-rose-500 shrink-0 mt-1"><Trash2 className="w-4 h-4" /></button>}
              </div>
            ))}
          </div>
        )}
    </div>
  );
}

// ---------- Nút "Ghi bán sản phẩm" đặt ở từng chặng chăm sóc (tư vấn, ca mổ, hậu phẫu, CSKH) ----------
// Mở bảng nổi (portal ra ngoài <form> của trang) gồm form ghi đơn + các sản phẩm khách đã mua.
export function ProductSaleButton({ phone, dataId, customerName, appointmentId, stage, className = '', label = 'Ghi bán sản phẩm' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`e-btn e-btn-outline e-btn-sm ${className}`}><ShoppingBag className="w-4 h-4" /> {label}</button>
      {open && <ProductSaleModal phone={phone} dataId={dataId} customerName={customerName} appointmentId={appointmentId} stage={stage} onClose={() => setOpen(false)} />}
    </>
  );
}
function ProductSaleModal({ phone, dataId, customerName, appointmentId, stage, onClose }) {
  const ps = useCustomerProductSales({ phone, dataId });
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return createPortal(
    <div data-back-close className="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="shrink-0 px-5 py-3.5 border-b flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-bold text-slate-900 truncate">Sản phẩm · {customerName || 'Khách hàng'}</div>
            {stage && PS_STAGES[stage] && <div className="text-[12px] text-slate-500">Ghi ở chặng: {PS_STAGES[stage].label}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 grid place-items-center"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
          <CustomerProductsPanel phone={phone} dataId={dataId} customerName={customerName} ps={ps} stage={stage} appointmentId={appointmentId} defaultOpen />
        </div>
      </div>
    </div>,
    document.body,
  );
}
