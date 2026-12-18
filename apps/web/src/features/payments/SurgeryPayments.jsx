// ============================================================
// ĐÃ THANH TOÁN ĐỦ / CÔNG NỢ của ca phẫu thuật
//   <PaymentBadge>      : nhãn Đã thanh toán đủ / Còn nợ … / Quá hạn / Chưa xác nhận
//   <PaymentModal>      : Kế toán / Admin xác nhận đủ hoặc ghi công nợ + ngày trả dự kiến (kèm lịch sử)
//   <DebtPanel>         : tab "Công nợ" trong Doanh thu (sale chỉ thấy khách của mình — RLS)
//   <AppointmentPayment>: dòng thanh toán trong Hồ sơ 360
// Máy chủ: supabase/surgery_payments.sql (RPC confirm_surgery_payment), debt_reminder_group.sql (nhắc nhóm Telegram 3 ngày / lần)
// ============================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { X, Check, HandCoins } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/contexts/AuthContext.jsx';
import MoneyInput from '@/components/MoneyInput.jsx';
import { EmptyState, SearchInput } from '@/components/ds';
import { CustomerName } from '@/features/crm/Customer360.jsx';
import { useRealtimeReload } from '@/hooks/useRealtimeReload';
import { vnToday } from '@/lib/vnTime';
import { norm } from '@/lib/serviceText';

const vnd = (n) => `${new Intl.NumberFormat('vi-VN').format(Number(n) || 0)}đ`;
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');
const daysLate = (d) => Math.round((new Date(`${vnToday()}T00:00:00Z`) - new Date(`${d}T00:00:00Z`)) / 864e5);
const one = (p) => (Array.isArray(p) ? p[0] : p) || null;   // PostgREST trả object hoặc mảng 1 phần tử
export const canConfirmPayment = (p) => [p?.role, p?.role_2].some(r => r === 'admin' || r === 'accountant');
// Doanh thu bị sửa sau khi đã xác nhận -> số cũ không còn đúng
const isStale = (pay, revenue) => pay && Number(pay.revenue) !== (Number(revenue) || 0);

export function PaymentBadge({ pay: raw, revenue }) {
  const pay = one(raw);
  if (!pay) return <span className="e-badge e-badge-sm e-tone-neutral">Chưa xác nhận</span>;
  if (isStale(pay, revenue)) return <span className="e-badge e-badge-sm e-tone-warning" title={`Lúc xác nhận: ${vnd(pay.revenue)}`}>Doanh thu đã đổi, cần xác nhận lại</span>;
  if (pay.status === 'paid') return <span className="e-badge e-badge-sm e-tone-success"><Check className="w-3 h-3" />Đã thanh toán đủ</span>;
  const late = daysLate(pay.due_date);
  return <span className={`e-badge e-badge-sm ${late > 0 ? 'e-tone-danger' : 'e-tone-warning'}`}>Còn nợ {vnd(pay.debt_amount)}{late > 0 ? ` · quá hạn ${late} ngày` : ''}</span>;
}

export function PaymentModal({ appt, onClose, onSaved }) {
  const pay = one(appt.pay);
  const revenue = Number(appt.revenue) || 0;
  const [f, setF] = useState({ status: pay?.status || 'paid', debt: pay?.debt_amount ? String(Number(pay.debt_amount)) : '', due: pay?.due_date || '', note: pay?.note || '' });
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState([]);
  useEffect(() => {
    let live = true;
    supabase.from('surgery_payment_logs').select('id, status, debt_amount, due_date, note, created_at, by:profiles!created_by(full_name)')
      .eq('appointment_id', appt.id).order('created_at', { ascending: false }).limit(20).then(({ data }) => { if (live) setLogs(data || []); });
    return () => { live = false; };
  }, [appt.id]);

  const debt = Number(f.debt) || 0;
  const save = async () => {
    if (f.status === 'debt') {
      if (debt <= 0) return toast.error('Nhập số tiền khách còn nợ');
      if (debt > revenue) return toast.error('Số nợ lớn hơn doanh thu của ca');
      if (!f.due) return toast.error('Chọn ngày trả dự kiến');
    }
    setBusy(true);
    const { error } = await supabase.rpc('confirm_surgery_payment', { p_appt: appt.id, p_status: f.status, p_debt: f.status === 'debt' ? debt : 0, p_due: f.status === 'debt' ? f.due : null, p_note: f.note || null });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(f.status === 'paid' ? 'Đã xác nhận thanh toán đủ' : `Đã ghi công nợ ${vnd(debt)}`);
    onSaved();
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center sm:p-4">
      <div className="e-modal-backdrop" onClick={() => !busy && onClose()} />
      <div role="dialog" aria-modal="true" aria-label="Xác nhận thanh toán" className="e-modal sm:max-w-md max-sm:rounded-b-none flex flex-col max-h-[92vh]">
        <div className="e-modal-header">
          <div className="min-w-0"><div className="e-modal-title">Xác nhận thanh toán</div><div className="text-[12.5px] text-slate-500 mt-0.5 truncate">{appt.customer_name} · mổ {dmy(appt.surgery_date)}</div></div>
          <button type="button" onClick={onClose} disabled={busy} className="e-icon-btn w-9 h-9 shrink-0" aria-label="Đóng"><X className="w-4 h-4" /></button>
        </div>
        <div className="e-modal-body overflow-y-auto flex-1 space-y-4">
          <div className="e-subtle px-3.5 py-3 text-[13.5px] space-y-1">
            <div className="text-slate-600 truncate">{appt.service || '—'}</div>
            <div className="flex justify-between"><span className="text-slate-500">Doanh thu</span><b className="tabular-nums text-slate-900">{vnd(revenue)}</b></div>
            {Number(appt.deposit_amount) > 0 && <div className="flex justify-between"><span className="text-slate-500">Trong đó đã cọc</span><span className="tabular-nums">{vnd(appt.deposit_amount)}</span></div>}
            {f.status === 'debt' && debt > 0 && debt <= revenue && <div className="flex justify-between"><span className="text-slate-500">Khách đã trả</span><span className="tabular-nums">{vnd(revenue - debt)}</span></div>}
          </div>
          <div className="e-seg w-full">
            {[['paid', 'Đã thanh toán đủ', 'bg-success-50 text-success-600 font-semibold'], ['debt', 'Công nợ', 'bg-warning-50 text-warning-600 font-semibold']].map(([k, l, on]) => (
              <button key={k} type="button" aria-pressed={f.status === k} onClick={() => setF(p => ({ ...p, status: k }))} className={`e-seg-item flex-1 h-10 ${f.status === k ? on : 'text-slate-500'}`}>{l}</button>
            ))}
          </div>
          {f.status === 'debt' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block"><span className="e-label">Còn nợ (VNĐ) <span className="text-danger-500">*</span></span>
                <MoneyInput value={f.debt} onChange={v => setF(p => ({ ...p, debt: v }))} className="e-input font-semibold tabular-nums max-lg:!h-11 max-lg:!text-[16px]" /></label>
              <label className="block"><span className="e-label">Ngày trả dự kiến <span className="text-danger-500">*</span></span>
                <input type="date" value={f.due} onChange={e => setF(p => ({ ...p, due: e.target.value }))} className="e-input max-lg:!h-11 max-lg:!text-[16px]" /></label>
            </div>
          )}
          <label className="block"><span className="e-label">{f.status === 'debt' ? 'Lý do hẹn trả / ghi chú' : 'Ghi chú'}</span>
            <textarea rows={2} value={f.note} onChange={e => setF(p => ({ ...p, note: e.target.value }))} className="e-textarea resize-none max-lg:!text-[16px]" placeholder="VD: khách chuyển khoản phần còn lại khi cắt chỉ" /></label>
          {f.status === 'debt' && <p className="text-[12.5px] text-slate-500">Sale phụ trách được nhắc 3 ngày một lần trong nhóm Telegram đến khi khách trả đủ. Khách trả bớt thì sửa lại số còn nợ.</p>}
          {logs.length > 0 && (
            <div>
              <div className="e-caption mb-1.5">Lịch sử xác nhận</div>
              <ul className="divide-y divide-slate-100 text-[12.5px]">
                {logs.map(l => (
                  <li key={l.id} className="py-1.5">
                    <div className="flex justify-between gap-3"><span className="font-medium text-slate-800">{l.status === 'paid' ? 'Đã thanh toán đủ' : `Còn nợ ${vnd(l.debt_amount)}, hẹn ${dmy(l.due_date)}`}</span>
                      <span className="text-slate-400 shrink-0 tabular-nums">{new Date(l.created_at).toLocaleDateString('vi-VN')}</span></div>
                    <div className="text-slate-500">{[l.by?.full_name, l.note].filter(Boolean).join(' · ')}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2.5 px-5 py-3.5 border-t border-slate-100 max-sm:pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
          <button type="button" onClick={onClose} disabled={busy} className="e-btn e-btn-secondary max-lg:h-11">Huỷ</button>
          <button type="button" onClick={save} disabled={busy} className="e-btn e-btn-primary max-lg:h-11">{busy ? 'Đang lưu…' : 'Xác nhận'}</button>
        </div>
      </div>
    </div>, document.body);
}

const APPT = 'id, customer_name, phone, service, surgery_date, revenue, deposit_amount, sale:profiles!sale_id(full_name), telesale:profiles!telesale_id(full_name)';
const FILTERS = [['debt', 'Còn nợ'], ['late', 'Quá hạn'], ['todo', 'Chưa xác nhận'], ['paid', 'Đã đủ']];

// Còn nợ / Quá hạn: MỌI tháng. Chưa xác nhận / Đã đủ: ca mổ trong tháng đang chọn.
export function DebtPanel({ month, year, monthPicker }) {
  const { profile } = useAuth();
  const canConfirm = canConfirmPayment(profile);
  const [tab, setTab] = useState('debt');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);   // { debts, monthRows }
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    const mm = `${year}-${String(month).padStart(2, '0')}`;
    const [d, m] = await Promise.all([
      supabase.from('customer_appointments').select(`${APPT}, pay:surgery_payments!inner(*)`).eq('status', 'phau_thuat').eq('pay.status', 'debt').limit(1000),
      supabase.from('customer_appointments').select(`${APPT}, pay:surgery_payments(*)`).eq('status', 'phau_thuat')
        .gte('surgery_date', `${mm}-01`).lte('surgery_date', `${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`).order('surgery_date', { ascending: false }).limit(1000),
    ]);
    const err = d.error || m.error;
    if (err) toast.error('Không tải được công nợ: ' + err.message);
    const fix = (rows) => (rows || []).map(r => ({ ...r, pay: one(r.pay) }));
    setData({ debts: fix(d.data).sort((a, b) => a.pay.due_date.localeCompare(b.pay.due_date)), monthRows: fix(m.data) });
  }, [month, year]);
  useEffect(() => { load(); }, [load]);
  useRealtimeReload('customer_appointments', load);

  const lists = useMemo(() => {
    const { debts = [], monthRows = [] } = data || {};
    return {
      debt: debts, late: debts.filter(r => daysLate(r.pay.due_date) > 0),
      todo: monthRows.filter(r => !r.pay || (r.pay.status === 'paid' && isStale(r.pay, r.revenue))),
      paid: monthRows.filter(r => r.pay?.status === 'paid' && !isStale(r.pay, r.revenue)),
    };
  }, [data]);
  const sum = (l) => l.reduce((s, r) => s + Number(r.pay?.debt_amount || 0), 0);
  const rows = lists[tab].filter(r => !q.trim() || norm(`${r.customer_name} ${r.phone} ${r.sale?.full_name || ''}`).includes(norm(q)));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="e-card e-card-pad"><div className="text-[13px] text-slate-500">Tổng công nợ</div><div className="text-[20px] sm:text-[24px] font-bold text-warning-600 tabular-nums">{data ? vnd(sum(lists.debt)) : '…'}</div><div className="text-[12.5px] text-slate-500">{lists.debt.length} khách còn nợ</div></div>
        <div className="e-card e-card-pad"><div className="text-[13px] text-slate-500">Quá hạn trả</div><div className="text-[20px] sm:text-[24px] font-bold text-danger-600 tabular-nums">{data ? vnd(sum(lists.late)) : '…'}</div><div className="text-[12.5px] text-slate-500">{lists.late.length} khách quá hạn</div></div>
      </div>
      <div className="e-card overflow-hidden">
        <div className="px-4 lg:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`h-9 px-3.5 rounded-full border text-[13px] transition ${tab === k ? 'bg-teal-50 border-teal-500 text-teal-800 font-semibold' : 'bg-white border-slate-200 text-slate-600 font-medium hover:border-teal-300'}`}>{l} <span className="tabular-nums text-slate-400">{lists[k].length}</span></button>
            ))}
          </div>
          <div className="flex-1 min-w-[180px]"><SearchInput value={q} onChange={setQ} placeholder="Tìm khách, sale…" /></div>
          {(tab === 'todo' || tab === 'paid') && monthPicker}
        </div>
        {!data ? <div className="py-10 text-center text-[13px] text-slate-400">Đang tải…</div> : rows.length === 0 ? (
          <EmptyState icon={HandCoins} title={tab === 'debt' ? 'Không có khách nào còn nợ' : tab === 'late' ? 'Không có khoản nào quá hạn' : 'Không có ca nào'} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map(r => (
              <li key={r.id} className="px-4 lg:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex-1 min-w-[200px]">
                  <CustomerName phone={r.phone} name={r.customer_name} className="block text-[14.5px] font-semibold !text-slate-900 truncate" />
                  <div className="text-[12.5px] text-slate-500 truncate">{r.service || '—'}</div>
                  <div className="text-[12px] text-slate-400">Mổ {dmy(r.surgery_date)} · {r.sale?.full_name ? `Sale ${r.sale.full_name}` : r.telesale?.full_name ? `Telesale ${r.telesale.full_name}` : 'Chưa có sale'}</div>
                </div>
                <div className="min-w-[180px] text-[13px]">
                  <PaymentBadge pay={r.pay} revenue={r.revenue} />
                  <div className="mt-1 text-slate-500 tabular-nums">Doanh thu {vnd(r.revenue)}</div>
                  {r.pay?.status === 'debt' && <div className="text-slate-700">Hẹn trả <b>{dmy(r.pay.due_date)}</b></div>}
                  {r.pay?.note && <div className="text-slate-500 max-w-[260px]">{r.pay.note}</div>}
                </div>
                {canConfirm && <button type="button" onClick={() => setEdit(r)} className="e-btn e-btn-outline e-btn-sm max-lg:h-11 max-sm:w-full">{r.pay ? 'Cập nhật' : 'Xác nhận'}</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!canConfirm && <p className="text-[12.5px] text-slate-500">Kế toán hoặc Admin xác nhận thanh toán.</p>}
      {edit && <PaymentModal appt={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

export function AppointmentPayment({ appt }) {
  const [pay, setPay] = useState(undefined);
  useEffect(() => {
    let live = true;
    supabase.from('surgery_payments').select('*').eq('appointment_id', appt.id).maybeSingle().then(({ data, error }) => { if (live && !error) setPay(data); });
    return () => { live = false; };
  }, [appt.id, appt.revenue]);
  if (pay === undefined) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]"><span className="text-slate-500">Thanh toán</span><PaymentBadge pay={pay} revenue={appt.revenue} />{pay?.status === 'debt' && <span className="text-slate-600">hẹn trả {dmy(pay.due_date)}</span>}</div>;
}
