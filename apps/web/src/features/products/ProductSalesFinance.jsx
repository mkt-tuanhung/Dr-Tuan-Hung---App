// Doanh thu bán sản phẩm (trang Doanh thu → tab Bán sản phẩm) + danh mục sản phẩm (admin / kế toán)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Save, Loader2, Pencil, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/contexts/AuthContext.jsx';
import { CustomerName } from '@/features/crm/Customer360.jsx';
import { money, fmtDay, errText, isPsManager, useProducts, PS_STAGES } from './ProductSales.jsx';

// ---------- Doanh thu bán sản phẩm (trang Doanh thu) ----------
export default function ProductSalesFinance() {
  const { profile } = useAuth();
  const mgr = isPsManager(profile);
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [view, setView] = useState('sales');   // sales | catalog
  const load = useCallback(async () => {
    setLoading(true);
    const ms = `${year}-${String(month).padStart(2, '0')}-01`;
    const me = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const { data, error } = await supabase.from('product_sales').select('*, seller:profiles!seller_id(full_name), creator:profiles!created_by(full_name)')
      .gte('sold_at', ms).lte('sold_at', me).order('sold_at', { ascending: false }).order('created_at', { ascending: false }).limit(5000);
    setErr(error || null); setRows(data || []); setLoading(false);
  }, [month, year]);
  useEffect(() => { load(); }, [load]);
  const shift = (d) => { let m = month + d, y = year; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } setMonth(m); setYear(y); };

  const sum = (arr, k) => arr.reduce((s, r) => s + Number(r[k] || 0), 0);
  const bySeller = useMemo(() => {
    const m = {};
    rows.forEach(r => { const k = r.seller_id; (m[k] = m[k] || { name: r.seller?.full_name || '—', n: 0, amount: 0, hh: 0 }); m[k].n++; m[k].amount += Number(r.amount || 0); m[k].hh += Number(r.commission_amount || 0); });
    return Object.values(m).sort((a, b) => b.amount - a.amount);
  }, [rows]);
  const byProduct = useMemo(() => {
    const m = {};
    rows.forEach(r => { const k = r.product_name; (m[k] = m[k] || { name: k, qty: 0, amount: 0 }); m[k].qty += Number(r.quantity || 0); m[k].amount += Number(r.amount || 0); });
    return Object.values(m).sort((a, b) => b.amount - a.amount);
  }, [rows]);
  const byStage = useMemo(() => {
    const m = {};
    rows.forEach(r => { const k = r.stage || 'khac'; (m[k] = m[k] || { k, n: 0, amount: 0 }); m[k].n++; m[k].amount += Number(r.amount || 0); });
    return Object.values(m).sort((a, b) => b.amount - a.amount);
  }, [rows]);
  const del = async (r) => {
    if (!confirm(`Xoá đơn "${r.product_name}" của ${r.customer_name || 'khách'}?`)) return;
    const { error } = await supabase.from('product_sales').delete().eq('id', r.id);
    if (error) { toast.error('Lỗi: ' + errText(error)); return; }
    toast.success('Đã xoá'); load();
  };
  const customers = new Set(rows.map(r => r.phone_key || r.data_id || r.id)).size;

  return (
    <div className="flex flex-col gap-4">
      <div className="e-toolbar justify-between flex-wrap">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => shift(-1)} className="e-icon-btn w-9 h-9"><ChevronLeft className="w-5 h-5" /></button>
          <span className="text-[14px] font-semibold text-slate-800 px-1">Tháng {month}/{year}</span>
          <button type="button" onClick={() => shift(1)} className="e-icon-btn w-9 h-9"><ChevronRight className="w-5 h-5" /></button>
        </div>
        {mgr && (
          <div className="flex gap-1 p-1 rounded-xl bg-slate-100">
            {[['sales', 'Doanh thu'], ['catalog', 'Danh mục sản phẩm']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setView(k)} className={`h-8 px-3 rounded-lg text-[13px] font-semibold ${view === k ? 'bg-white text-teal-700 shadow-soft' : 'text-slate-500'}`}>{l}</button>
            ))}
          </div>
        )}
      </div>

      {view === 'catalog' && mgr ? <ProductCatalog /> : (<>
        {err && <div className="text-[13px] text-rose-600">{errText(err)}</div>}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[['Doanh thu bán sản phẩm', money(sum(rows, 'amount'))], ['Số đơn', rows.length.toLocaleString('vi-VN')], ['Khách mua', customers.toLocaleString('vi-VN')], ['Hoa hồng người bán', money(sum(rows, 'commission_amount'))]].map(([l, v]) => (
            <div key={l} className="e-card px-4 py-3"><div className="text-[12px] text-slate-500">{l}</div><div className="text-[18px] font-bold text-slate-900 tabular-nums">{v}</div></div>
          ))}
        </div>
        {byStage.length > 0 && (
          <div className="e-card px-4 py-3">
            <div className="text-[13px] font-semibold text-slate-800 mb-2">Bán được ở chặng nào</div>
            <div className="flex flex-wrap gap-2">{byStage.map(st => (
              <span key={st.k} className={`px-3 py-1.5 rounded-xl text-[13px] font-semibold ${PS_STAGES[st.k]?.cls || 'bg-slate-100 text-slate-600'}`}>{PS_STAGES[st.k]?.label || st.k}: {st.n} đơn · {money(st.amount)}</span>
            ))}</div>
          </div>
        )}
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="e-card overflow-hidden"><div className="px-4 py-3 border-b border-slate-100 font-semibold text-slate-800">Theo người bán</div>
            <table className="e-table"><thead><tr><th>Nhân sự</th><th className="num">Đơn</th><th className="num">Doanh thu</th><th className="num">Hoa hồng</th></tr></thead>
              <tbody>{bySeller.length ? bySeller.map(s => <tr key={s.name}><td>{s.name}</td><td className="num">{s.n}</td><td className="num">{money(s.amount)}</td><td className="num text-teal-700">{money(s.hh)}</td></tr>)
                : <tr><td colSpan={4} className="text-center text-slate-400 py-6">Chưa có đơn</td></tr>}</tbody></table></div>
          <div className="e-card overflow-hidden"><div className="px-4 py-3 border-b border-slate-100 font-semibold text-slate-800">Theo sản phẩm</div>
            <table className="e-table"><thead><tr><th>Sản phẩm</th><th className="num">SL</th><th className="num">Doanh thu</th></tr></thead>
              <tbody>{byProduct.length ? byProduct.map(p => <tr key={p.name}><td>{p.name}</td><td className="num">{p.qty}</td><td className="num">{money(p.amount)}</td></tr>)
                : <tr><td colSpan={3} className="text-center text-slate-400 py-6">Chưa có đơn</td></tr>}</tbody></table></div>
        </div>
        <div className="e-card overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 font-semibold text-slate-800">Chi tiết đơn bán tháng {month}/{year}</div>
          <div className="overflow-x-auto"><table className="e-table min-w-[760px]">
            <thead><tr><th>Ngày</th><th>Khách</th><th>Sản phẩm</th><th className="num">SL</th><th className="num">Thành tiền</th><th>Người bán</th><th>Chặng</th><th className="num">HH</th><th></th></tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={9} className="text-center py-6"><Loader2 className="w-5 h-5 animate-spin inline text-teal-500" /></td></tr>
                : rows.length ? rows.map(r => (
                  <tr key={r.id}>
                    <td className="tabular-nums">{fmtDay(r.sold_at)}</td>
                    <td><CustomerName phone={r.phone} name={r.customer_name} className="font-medium text-slate-800 hover:underline">{r.customer_name || '—'}</CustomerName></td>
                    <td>{r.product_name}{r.note && <div className="text-[11.5px] text-slate-400">{r.note}</div>}</td>
                    <td className="num">{Number(r.quantity)}</td>
                    <td className="num font-semibold">{money(r.amount)}</td>
                    <td>{r.seller?.full_name || '—'}{r.created_by && r.created_by !== r.seller_id && r.creator?.full_name && <div className="text-[11px] text-slate-400">ghi bởi {r.creator.full_name}</div>}</td>
                    <td><span className={`px-1.5 py-0.5 rounded-full text-[11.5px] font-semibold ${PS_STAGES[r.stage || 'khac']?.cls || ''}`}>{PS_STAGES[r.stage || 'khac']?.label || r.stage}</span></td>
                    <td className="num text-teal-700">{money(r.commission_amount)} <span className="text-slate-400 text-[11px]">{Number(r.commission_pct)}%</span></td>
                    <td className="text-right">{mgr && <button type="button" onClick={() => del(r)} className="text-slate-300 hover:text-rose-500"><Trash2 className="w-4 h-4" /></button>}</td>
                  </tr>))
                : <tr><td colSpan={9} className="text-center text-slate-400 py-6">Chưa có đơn bán sản phẩm trong tháng. Ghi đơn ngay trong hồ sơ khách (Data khách / Hồ sơ 360 → Sản phẩm).</td></tr>}
            </tbody>
          </table></div>
        </div>
      </>)}
    </div>
  );
}

// ---------- Danh mục sản phẩm (admin / kế toán) ----------
function ProductCatalog() {
  const { products, reloadProducts } = useProducts({ all: true });
  const [edit, setEdit] = useState(null);   // { id?, name, price, commission_pct, is_active }
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!edit?.name?.trim()) { toast.error('Nhập tên sản phẩm'); return; }
    setSaving(true);
    const payload = { name: edit.name.trim(), price: Number(String(edit.price).replace(/\D/g, '') || 0), commission_pct: Number(edit.commission_pct || 0), is_active: edit.is_active !== false };
    const { error } = edit.id ? await supabase.from('products').update(payload).eq('id', edit.id) : await supabase.from('products').insert(payload);
    setSaving(false);
    if (error) { toast.error('Lỗi: ' + errText(error)); return; }
    toast.success('Đã lưu sản phẩm'); setEdit(null); reloadProducts();
  };
  const inp = 'w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-[14px] outline-none focus:border-teal-400';
  return (
    <div className="e-card overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
        <div><div className="font-semibold text-slate-800">Danh mục sản phẩm</div><div className="text-[12px] text-slate-500">Nhân viên gõ tên sản phẩm mới khi bán sẽ tự thêm vào đây với hoa hồng mặc định 10%. Giá bán do người bán tự điền; % hoa hồng áp cho đơn bán mới.</div></div>
        <button type="button" onClick={() => setEdit({ name: '', price: '', commission_pct: 10, is_active: true })} className="e-btn e-btn-primary e-btn-sm"><Plus className="w-4 h-4" /> Thêm sản phẩm</button>
      </div>
      {edit && (
        <div className="p-4 bg-teal-50/40 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-[1fr_160px_120px_auto] gap-2 items-end">
          <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Tên sản phẩm</label><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} className={inp} /></div>
          <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">Giá gợi ý (không bắt buộc)</label><input inputMode="numeric" value={edit.price ? Number(String(edit.price).replace(/\D/g, '')).toLocaleString('vi-VN') : ''} onChange={e => setEdit({ ...edit, price: e.target.value.replace(/\D/g, '') })} className={`${inp} tabular-nums`} /></div>
          <div><label className="block text-[11.5px] font-semibold text-slate-500 mb-1">% hoa hồng</label><input type="number" min="0" max="100" step="0.5" value={edit.commission_pct} onChange={e => setEdit({ ...edit, commission_pct: e.target.value })} className={`${inp} tabular-nums`} /></div>
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={saving} className="e-btn e-btn-primary e-btn-sm h-10">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu</button>
            <button type="button" onClick={() => setEdit(null)} className="e-btn e-btn-outline e-btn-sm h-10">Huỷ</button>
          </div>
        </div>
      )}
      <table className="e-table">
        <thead><tr><th>Sản phẩm</th><th className="num">Giá gợi ý</th><th className="num">% HH</th><th>Trạng thái</th><th></th></tr></thead>
        <tbody>
          {products.length ? products.map(p => (
            <tr key={p.id} className={p.is_active ? '' : 'opacity-50'}>
              <td className="font-medium text-slate-800">{p.name}</td><td className="num">{money(p.price)}</td><td className="num">{Number(p.commission_pct)}%</td>
              <td>{p.is_active ? 'Đang bán' : 'Ngừng bán'}</td>
              <td className="text-right whitespace-nowrap">
                <button type="button" onClick={() => setEdit({ ...p, price: String(Math.round(p.price || 0)) })} className="text-slate-400 hover:text-teal-700 mr-2" title="Sửa"><Pencil className="w-4 h-4" /></button>
                <button type="button" onClick={async () => { const { error } = await supabase.from('products').update({ is_active: !p.is_active }).eq('id', p.id); if (error) toast.error(errText(error)); else reloadProducts(); }} className="text-[12px] font-semibold text-slate-500 hover:text-teal-700">{p.is_active ? 'Ngừng bán' : 'Bán lại'}</button>
              </td>
            </tr>)) : <tr><td colSpan={5} className="text-center text-slate-400 py-6">Chưa có sản phẩm — bấm "Thêm sản phẩm".</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
