// ============================================================
// MENU "BÁN SẢN PHẨM" — mọi nhân sự đều xem được doanh thu bán sản phẩm của nhau
//   • Tab "Tất cả" + tab từng nhân sự bán được
//   • Thống kê + biểu đồ: nhân sự bán nhiều nhất (doanh thu / hoa hồng), sản phẩm bán chạy,
//     xu hướng theo ngày, bán ở chặng nào, khách mua nhiều nhất, chi tiết từng đơn
//   • Danh mục sản phẩm (% hoa hồng) — admin / kế toán
// ============================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Save, Loader2, Pencil, ChevronLeft, ChevronRight, ShoppingBag, Trophy, Package, Users, Coins, Receipt } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/contexts/AuthContext.jsx';
import { useRealtimeReload } from '@/hooks/useRealtimeReload';
import { CustomerName } from '@/features/crm/Customer360.jsx';
import { money, fmtDay, errText, isPsManager, useProducts, PS_STAGES } from './ProductSales.jsx';

const PALETTE = ['#12A4A5', '#5B8DD6', '#8B7BD8', '#E5A13C', '#D9635C', '#5BAE7B', '#C46FB0', '#64748b'];
const short = (n) => { const v = Number(n || 0); if (v >= 1e9) return (v / 1e9).toFixed(1).replace('.0', '') + ' tỷ'; if (v >= 1e6) return (v / 1e6).toFixed(1).replace('.0', '') + 'tr'; if (v >= 1e3) return Math.round(v / 1e3) + 'k'; return String(v); };
const initials = (n) => (n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase();

// Thanh xếp hạng (tiền) — dễ đọc trên điện thoại hơn biểu đồ cột
const RankBars = ({ items, valueKey = 'amount', sub, color = '#12A4A5', empty = 'Chưa có dữ liệu', onPick }) => {
  const max = Math.max(1, ...items.map(i => Number(i[valueKey] || 0)));
  if (!items.length) return <div className="text-center text-slate-400 text-[13px] py-6">{empty}</div>;
  return (
    <div className="space-y-2.5">
      {items.map((it, i) => (
        <button type="button" key={it.key || it.name} onClick={() => onPick?.(it)} disabled={!onPick} className="w-full text-left group disabled:cursor-default">
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="min-w-0 truncate"><span className={`inline-grid place-items-center w-5 h-5 rounded-full text-[10.5px] font-bold mr-1.5 ${i === 0 ? 'bg-amber-100 text-amber-700' : i === 1 ? 'bg-slate-200 text-slate-600' : i === 2 ? 'bg-orange-100 text-orange-700' : 'bg-slate-100 text-slate-500'}`}>{i + 1}</span><b className="text-slate-800 group-enabled:group-hover:text-teal-700">{it.name}</b></span>
            <span className="shrink-0 font-bold text-slate-900 tabular-nums">{money(it[valueKey])}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(Number(it[valueKey] || 0) / max) * 100}%`, background: it.color || color }} /></div>
          {sub && <div className="text-[11.5px] text-slate-500 mt-0.5">{sub(it)}</div>}
        </button>
      ))}
    </div>
  );
};

const Card = ({ title, icon: Icon, children, right }) => (
  <div className="e-card p-4">
    <div className="flex items-center justify-between gap-2 mb-3">
      <div className="font-semibold text-slate-800 flex items-center gap-2">{Icon && <Icon className="w-4 h-4 text-teal-600" />}{title}</div>{right}
    </div>
    {children}
  </div>
);

export default function ProductSalesPage() {
  const { profile } = useAuth();
  const mgr = isPsManager(profile);
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [wholeYear, setWholeYear] = useState(false);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [staffTab, setStaffTab] = useState('all');       // 'all' | seller_id
  const [view, setView] = useState('stats');             // stats | catalog

  const load = useCallback(async () => {
    setLoading(true);
    const ms = wholeYear ? `${year}-01-01` : `${year}-${String(month).padStart(2, '0')}-01`;
    const me = wholeYear ? `${year}-12-31` : new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const { data, error } = await supabase.from('product_sales')
      .select('*, seller:profiles!seller_id(full_name, role, role_2), creator:profiles!created_by(full_name)')
      .gte('sold_at', ms).lte('sold_at', me).order('sold_at', { ascending: false }).order('created_at', { ascending: false }).limit(10000);
    setErr(error || null); setRows(data || []); setLoading(false);
  }, [month, year, wholeYear]);
  useEffect(() => { load(); }, [load]);
  useRealtimeReload('product_sales', load);
  const shift = (d) => {
    if (wholeYear) { setYear(y => y + d); return; }
    let m = month + d, y = year; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } setMonth(m); setYear(y);
  };
  const periodLabel = wholeYear ? `Năm ${year}` : `Tháng ${month}/${year}`;

  // ---- Tab nhân sự: ai bán được trong kỳ (xếp theo doanh thu) ----
  const sellers = useMemo(() => {
    const m = {};
    rows.forEach(r => {
      const k = r.seller_id; if (!k) return;
      (m[k] = m[k] || { key: k, name: r.seller?.full_name || '—', n: 0, amount: 0, hh: 0, customers: new Set() });
      m[k].n++; m[k].amount += Number(r.amount || 0); m[k].hh += Number(r.commission_amount || 0); m[k].customers.add(r.phone_key || r.data_id || r.id);
    });
    return Object.values(m).map((s, i) => ({ ...s, kh: s.customers.size, color: PALETTE[i % PALETTE.length] })).sort((a, b) => b.amount - a.amount);
  }, [rows]);
  useEffect(() => { if (staffTab !== 'all' && !sellers.some(s => s.key === staffTab)) setStaffTab('all'); }, [sellers, staffTab]);
  const view_rows = staffTab === 'all' ? rows : rows.filter(r => r.seller_id === staffTab);

  const sum = (arr, k) => arr.reduce((s, r) => s + Number(r[k] || 0), 0);
  const stats = {
    amount: sum(view_rows, 'amount'), hh: sum(view_rows, 'commission_amount'), n: view_rows.length,
    kh: new Set(view_rows.map(r => r.phone_key || r.data_id || r.id)).size,
  };
  const byProduct = useMemo(() => {
    const m = {};
    view_rows.forEach(r => { const k = r.product_name || '—'; (m[k] = m[k] || { key: k, name: k, qty: 0, amount: 0, n: 0 }); m[k].qty += Number(r.quantity || 0); m[k].amount += Number(r.amount || 0); m[k].n++; });
    return Object.values(m).sort((a, b) => b.amount - a.amount).map((p, i) => ({ ...p, color: PALETTE[i % PALETTE.length] }));
  }, [view_rows]);
  const byStage = useMemo(() => {
    const m = {};
    view_rows.forEach(r => { const k = r.stage || 'khac'; (m[k] = m[k] || { key: k, name: PS_STAGES[k]?.label || k, n: 0, amount: 0 }); m[k].n++; m[k].amount += Number(r.amount || 0); });
    return Object.values(m).sort((a, b) => b.amount - a.amount).map((s, i) => ({ ...s, color: PALETTE[(i + 3) % PALETTE.length] }));
  }, [view_rows]);
  const byCustomer = useMemo(() => {
    const m = {};
    view_rows.forEach(r => { const k = r.phone_key || r.data_id || r.id; (m[k] = m[k] || { key: k, name: r.customer_name || 'Khách', phone: r.phone, n: 0, amount: 0 }); m[k].n++; m[k].amount += Number(r.amount || 0); });
    return Object.values(m).sort((a, b) => b.amount - a.amount).slice(0, 8);
  }, [view_rows]);
  const trend = useMemo(() => {
    const m = {};
    view_rows.forEach(r => {
      const key = wholeYear ? String(r.sold_at).slice(5, 7) : String(r.sold_at).slice(8, 10);
      (m[key] = m[key] || { key, amount: 0, hh: 0 }); m[key].amount += Number(r.amount || 0); m[key].hh += Number(r.commission_amount || 0);
    });
    const n = wholeYear ? 12 : new Date(year, month, 0).getDate();
    return Array.from({ length: n }, (_, i) => { const key = String(i + 1).padStart(2, '0'); return { label: wholeYear ? `T${i + 1}` : String(i + 1), amount: m[key]?.amount || 0, hh: m[key]?.hh || 0 }; });
  }, [view_rows, wholeYear, month, year]);
  const me = sellers.find(s => s.key === profile?.id);
  const myRank = me ? sellers.indexOf(me) + 1 : null;

  const del = async (r) => {
    if (!confirm(`Xoá đơn "${r.product_name}" của ${r.customer_name || 'khách'}?`)) return;
    const { error } = await supabase.from('product_sales').delete().eq('id', r.id);
    if (error) { toast.error('Lỗi: ' + errText(error)); return; }
    toast.success('Đã xoá'); load();
  };
  const canDel = (r) => mgr || (r.created_by === profile?.id && Date.now() - new Date(r.created_at).getTime() < 24 * 3600_000);
  const tabBtn = (on) => `shrink-0 h-9 px-3 rounded-full text-[13px] font-semibold border transition inline-flex items-center gap-1.5 ${on ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300'}`;

  return (
    <div className="flex flex-col gap-4">
      <p className="e-page-desc">Doanh thu bán sản phẩm của từng nhân sự — ai cũng xem được. Ghi đơn ngay trong hồ sơ khách đã phẫu thuật (Khách tư vấn, Khách phẫu thuật, Hậu phẫu / CSKH, Hồ sơ 360).</p>

      <div className="e-toolbar justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => shift(-1)} className="e-icon-btn w-9 h-9" title="Kỳ trước"><ChevronLeft className="w-5 h-5" /></button>
          <span className="text-[14px] font-semibold text-slate-800 px-1 min-w-[110px] text-center">{periodLabel}</span>
          <button type="button" onClick={() => shift(1)} className="e-icon-btn w-9 h-9" title="Kỳ sau"><ChevronRight className="w-5 h-5" /></button>
          <div className="flex gap-1 p-1 rounded-xl bg-slate-100 ml-1">
            {[[false, 'Tháng'], [true, 'Cả năm']].map(([v, l]) => <button key={l} type="button" onClick={() => setWholeYear(v)} className={`h-7 px-2.5 rounded-lg text-[12.5px] font-semibold ${wholeYear === v ? 'bg-white text-teal-700 shadow-soft' : 'text-slate-500'}`}>{l}</button>)}
          </div>
        </div>
        {mgr && (
          <div className="flex gap-1 p-1 rounded-xl bg-slate-100">
            {[['stats', 'Thống kê'], ['catalog', 'Danh mục sản phẩm']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setView(k)} className={`h-8 px-3 rounded-lg text-[13px] font-semibold ${view === k ? 'bg-white text-teal-700 shadow-soft' : 'text-slate-500'}`}>{l}</button>
            ))}
          </div>
        )}
      </div>

      {view === 'catalog' && mgr ? <ProductCatalog /> : (<>
        {/* Tab nhân sự */}
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide -mx-1 px-1 pb-0.5">
          <button type="button" onClick={() => setStaffTab('all')} className={tabBtn(staffTab === 'all')}><Users className="w-4 h-4" />Tất cả <span className="opacity-70">({rows.length})</span></button>
          {sellers.map(s => (
            <button type="button" key={s.key} onClick={() => setStaffTab(s.key)} className={tabBtn(staffTab === s.key)}>
              <span className="w-5 h-5 rounded-full grid place-items-center text-[9.5px] font-bold text-white" style={{ background: s.color }}>{initials(s.name)}</span>{s.name}<span className="opacity-70">({s.n})</span>
            </button>
          ))}
        </div>

        {err && <div className="text-[13px] text-rose-600">{errText(err)}</div>}
        {staffTab === 'all' && me && <div className="rounded-2xl bg-teal-50 border border-teal-100 px-4 py-2.5 text-[13px] text-teal-800">🏅 Bạn đang đứng <b>#{myRank}</b> {periodLabel.toLowerCase()} — {money(me.amount)} doanh thu · hoa hồng <b>{money(me.hh)}</b></div>}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[[Receipt, 'Doanh thu bán SP', money(stats.amount)], [ShoppingBag, 'Số đơn', stats.n.toLocaleString('vi-VN')], [Users, 'Khách mua', stats.kh.toLocaleString('vi-VN')], [Coins, 'Hoa hồng', money(stats.hh)]].map(([Ic, l, v]) => (
            <div key={l} className="e-card px-4 py-3 flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-full bg-teal-50 text-teal-600 grid place-items-center shrink-0"><Ic className="w-5 h-5" /></span>
              <div className="min-w-0"><div className="text-[12px] text-slate-500 truncate">{l}</div><div className="text-[17px] font-bold text-slate-900 tabular-nums truncate">{v}</div></div>
            </div>
          ))}
        </div>

        {loading ? <div className="py-10 grid place-items-center"><Loader2 className="w-6 h-6 animate-spin text-teal-500" /></div> : (<>
          <Card title={`Doanh thu theo ${wholeYear ? 'tháng' : 'ngày'}`} icon={Receipt}>
            {stats.n ? (
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trend} margin={{ top: 4, right: 4, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f6" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94a3b8' }} interval={wholeYear ? 0 : 'preserveStartEnd'} />
                    <YAxis tickFormatter={short} tick={{ fontSize: 11, fill: '#94a3b8' }} width={44} />
                    <Tooltip formatter={(v, k) => [money(v), k === 'amount' ? 'Doanh thu' : 'Hoa hồng']} labelFormatter={(l) => (wholeYear ? `Tháng ${String(l).slice(1)}` : `Ngày ${l}`)} />
                    <Bar dataKey="amount" fill="#12A4A5" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="hh" fill="#E5A13C" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <div className="text-center text-slate-400 text-[13px] py-8">Chưa có đơn bán sản phẩm {periodLabel.toLowerCase()}.</div>}
            {stats.n > 0 && <div className="flex gap-4 text-[12px] text-slate-500 mt-1"><span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-[#12A4A5] mr-1" />Doanh thu</span><span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-[#E5A13C] mr-1" />Hoa hồng</span></div>}
          </Card>

          <div className="grid lg:grid-cols-2 gap-4">
            {staffTab === 'all' ? (<>
              <Card title="Nhân sự bán nhiều nhất" icon={Trophy}>
                <RankBars items={sellers} onPick={(s) => setStaffTab(s.key)} sub={(s) => `${s.n} đơn · ${s.kh} khách · hoa hồng ${money(s.hh)}`} />
              </Card>
              <Card title="Hoa hồng theo nhân sự" icon={Coins}>
                <RankBars items={[...sellers].sort((a, b) => b.hh - a.hh)} valueKey="hh" color="#E5A13C" onPick={(s) => setStaffTab(s.key)} sub={(s) => `từ ${money(s.amount)} doanh thu`} />
              </Card>
            </>) : (
              <Card title={`Khách mua của ${sellers.find(s => s.key === staffTab)?.name || ''}`} icon={Users}>
                <RankBars items={byCustomer} sub={(c) => `${c.n} đơn`} />
              </Card>
            )}
            <Card title="Sản phẩm bán chạy nhất" icon={Package}>
              <RankBars items={byProduct.slice(0, 10)} sub={(p) => `${p.qty} sản phẩm · ${p.n} đơn`} />
            </Card>
            <Card title="Bán được ở chặng nào" icon={ShoppingBag}>
              <RankBars items={byStage} sub={(s) => `${s.n} đơn`} />
            </Card>
            {staffTab === 'all' && (
              <Card title="Khách mua nhiều nhất" icon={Users}>
                <RankBars items={byCustomer} sub={(c) => `${c.n} đơn`} />
              </Card>
            )}
          </div>

          {/* Chi tiết đơn */}
          <div className="e-card overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-semibold text-slate-800">Chi tiết đơn bán · {periodLabel}{staffTab !== 'all' && ` · ${sellers.find(s => s.key === staffTab)?.name || ''}`}</div>
            {/* Điện thoại: thẻ */}
            <div className="md:hidden divide-y divide-slate-100">
              {view_rows.length ? view_rows.map(r => (
                <div key={r.id} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="min-w-0 text-[13.5px] font-semibold text-slate-900 truncate">{r.product_name}{Number(r.quantity) !== 1 && <span className="font-normal text-slate-500"> × {Number(r.quantity)}</span>}</div>
                    <div className="shrink-0 font-bold tabular-nums">{money(r.amount)}</div>
                  </div>
                  <div className="text-[12px] text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
                    <span>{fmtDay(r.sold_at)}</span>
                    <CustomerName phone={r.phone} name={r.customer_name} className="text-slate-700 font-medium">{r.customer_name || 'Khách'}</CustomerName>
                    <span>· Bán: <b className="text-slate-700">{r.seller?.full_name || '—'}</b></span>
                    <span className="text-teal-700">· HH {money(r.commission_amount)}</span>
                    {r.stage && <span className={`px-1.5 rounded-full text-[11px] font-semibold ${PS_STAGES[r.stage]?.cls || ''}`}>{PS_STAGES[r.stage]?.label || r.stage}</span>}
                  </div>
                  {canDel(r) && <button type="button" onClick={() => del(r)} className="text-[12px] text-rose-500 mt-1">Xoá đơn</button>}
                </div>
              )) : <div className="text-center text-slate-400 text-[13px] py-6">Chưa có đơn.</div>}
            </div>
            <div className="hidden md:block overflow-x-auto"><table className="e-table min-w-[860px]">
              <thead><tr><th>Ngày</th><th>Khách</th><th>Sản phẩm</th><th className="num">SL</th><th className="num">Thành tiền</th><th>Người bán</th><th>Chặng</th><th className="num">Hoa hồng</th><th></th></tr></thead>
              <tbody>
                {view_rows.length ? view_rows.map(r => (
                  <tr key={r.id}>
                    <td className="tabular-nums">{fmtDay(r.sold_at)}</td>
                    <td><CustomerName phone={r.phone} name={r.customer_name} className="font-medium text-slate-800 hover:underline">{r.customer_name || '—'}</CustomerName></td>
                    <td>{r.product_name}{r.note && <div className="text-[11.5px] text-slate-400">{r.note}</div>}</td>
                    <td className="num">{Number(r.quantity)}</td>
                    <td className="num font-semibold">{money(r.amount)}</td>
                    <td>{r.seller?.full_name || '—'}{r.created_by && r.created_by !== r.seller_id && r.creator?.full_name && <div className="text-[11px] text-slate-400">ghi bởi {r.creator.full_name}</div>}</td>
                    <td><span className={`px-1.5 py-0.5 rounded-full text-[11.5px] font-semibold ${PS_STAGES[r.stage || 'khac']?.cls || ''}`}>{PS_STAGES[r.stage || 'khac']?.label || r.stage}</span></td>
                    <td className="num text-teal-700">{money(r.commission_amount)} <span className="text-slate-400 text-[11px]">{Number(r.commission_pct)}%</span></td>
                    <td className="text-right">{canDel(r) && <button type="button" onClick={() => del(r)} className="text-slate-300 hover:text-rose-500" title="Xoá đơn"><Trash2 className="w-4 h-4" /></button>}</td>
                  </tr>))
                  : <tr><td colSpan={9} className="text-center text-slate-400 py-6">Chưa có đơn bán sản phẩm {periodLabel.toLowerCase()}.</td></tr>}
              </tbody>
            </table></div>
          </div>
        </>)}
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
