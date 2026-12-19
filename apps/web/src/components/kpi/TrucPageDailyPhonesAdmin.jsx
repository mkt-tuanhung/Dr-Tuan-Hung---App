// ============================================================
// ADMIN SỬA "SĐT XIN ĐƯỢC" THEO NGÀY (KPI Trực page → tab "Sửa SĐT theo ngày")
// Từ 13/11/2026 SĐT xin được do hệ thống tự đếm 15 phút/lần. Admin sửa số của 1 ngày
// -> số đó được KHOÁ (bộ đếm tự động và trực page không ghi đè). "Về tự động" để bỏ khoá.
// Dùng ở KPI Trực page và ở Chi phí Ads (bấm vào số). focusDate: mở sẵn ô sửa của ngày đó.
// Máy chủ: RPC admin_set_page_phones (supabase/page_phones_admin_edit.sql).
// ============================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Pencil, RotateCcw, Check, X, Lock } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { vnToday } from '@/lib/vnTime';

const AUTO_FROM = '2026-11-13'; // từ ngày này SĐT xin được do hệ thống đếm
const fmt = (n) => (n || n === 0 ? new Intl.NumberFormat('vi-VN').format(n) : '—');
const dayLabel = (d) => { const [y, m, dd] = d.split('-'); const wd = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(`${d}T00:00:00`).getDay()]; return `${wd} ${dd}/${m}`; };
const stamp = (iso) => iso ? new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';

export default function TrucPageDailyPhonesAdmin({ month, year, staff, canEdit, initialStaffId, focusDate, onSaved }) {
  const [staffId, setStaffId] = useState(initialStaffId || staff[0]?.id || '');
  const focused = useRef(false); // chỉ tự mở ô sửa lần đầu
  const [rows, setRows] = useState(null);       // báo cáo ngày của nhân sự trong tháng
  const [names, setNames] = useState({});       // id -> tên người sửa
  const [editing, setEditing] = useState(null); // { date, value }
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!staffId && staff[0]) setStaffId(staff[0].id); }, [staff, staffId]);

  const days = useMemo(() => {
    const last = new Date(year, month, 0).getDate();
    const today = vnToday();
    const out = [];
    for (let d = last; d >= 1; d--) {
      const ds = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (ds <= today) out.push(ds);
    }
    return out;
  }, [month, year]);

  const load = useCallback(async () => {
    if (!staffId) { setRows([]); return; }
    setRows(null);
    const ms = `${year}-${String(month).padStart(2, '0')}-01`;
    const me = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
    const { data, error } = await supabase.from('page_daily_reports').select('*')
      .eq('staff_id', staffId).gte('date', ms).lte('date', me);
    if (error) { toast.error('Không tải được báo cáo: ' + error.message); setRows([]); return; }
    setRows(data || []);
    if (focusDate && canEdit && !focused.current) {
      focused.current = true;
      setEditing({ date: focusDate, value: String((data || []).find(r => r.date === focusDate)?.total_phones ?? '') });
    }
    const ids = [...new Set((data || []).map(r => r.phones_edited_by).filter(Boolean))];
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, full_name').in('id', ids);
      setNames(Object.fromEntries((ps || []).map(p => [p.id, p.full_name])));
    }
  }, [staffId, month, year, focusDate, canEdit]);
  useEffect(() => { load(); }, [load]);

  const byDate = useMemo(() => Object.fromEntries((rows || []).map(r => [r.date, r])), [rows]);

  const save = async (date, value) => {
    const n = value === null ? null : Number(value);
    if (n !== null && (String(value).trim() === '' || !Number.isInteger(n) || n < 0)) { toast.error('Nhập số nguyên ≥ 0'); return; }
    setBusy(true);
    const { error } = await supabase.rpc('admin_set_page_phones', { p_staff: staffId, p_day: date, p_phones: n });
    setBusy(false);
    if (error) { toast.error('Lưu thất bại: ' + error.message); return; }
    toast.success(n === null ? `Đã trả ${dayLabel(date)} về số hệ thống đếm` : `Đã sửa ${dayLabel(date)}: ${n} SĐT`);
    setEditing(null);
    load();
    onSaved?.();
  };

  const status = (r, date) => {
    if (r?.phones_locked) return <span className="e-badge e-badge-sm e-tone-warning" title={`Admin sửa${r.phones_edited_by ? ' · ' + (names[r.phones_edited_by] || '') : ''} · ${stamp(r.phones_edited_at)}`}><Lock className="w-3 h-3" />Admin sửa</span>;
    if (date >= AUTO_FROM) return <span className="e-badge e-badge-sm e-tone-brand" title={r?.auto_updated_at ? `Cập nhật ${stamp(r.auto_updated_at)}` : ''}>Tự động</span>;
    return r ? <span className="e-badge e-badge-sm e-tone-neutral">Tự báo</span> : <span className="text-slate-300 text-[12px]">—</span>;
  };

  const cell = (date, r) => {
    if (editing?.date === date) {
      return (
        <div className="flex items-center justify-center gap-1.5">
          <input autoFocus type="number" min="0" inputMode="numeric" value={editing.value}
            onFocus={e => e.target.select()}
            onChange={e => setEditing(x => ({ ...x, value: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter') save(date, editing.value); if (e.key === 'Escape') setEditing(null); }}
            className="e-input h-9 w-20 text-center tabular-nums max-lg:text-[16px]" />
          <button type="button" disabled={busy} onClick={() => save(date, editing.value)} className="e-icon-btn w-9 h-9 text-teal-700" aria-label="Lưu"><Check className="w-4 h-4" /></button>
          <button type="button" disabled={busy} onClick={() => setEditing(null)} className="e-icon-btn w-9 h-9" aria-label="Huỷ"><X className="w-4 h-4" /></button>
        </div>
      );
    }
    return <span className={`font-semibold tabular-nums ${r?.phones_locked ? 'text-amber-700' : 'text-teal-700'}`}>{fmt(r ? r.total_phones : null)}</span>;
  };

  const actions = (date, r) => canEdit && editing?.date !== date && (
    <div className="flex items-center justify-end gap-1">
      <button type="button" onClick={() => setEditing({ date, value: String(r?.total_phones ?? '') })} className="e-btn e-btn-ghost e-btn-sm h-8"><Pencil className="w-3.5 h-3.5" />Sửa</button>
      {r?.phones_locked && date >= AUTO_FROM && (
        <button type="button" disabled={busy} onClick={() => save(date, null)} className="e-btn e-btn-ghost e-btn-sm h-8" title="Bỏ số admin sửa, dùng lại số hệ thống đếm"><RotateCcw className="w-3.5 h-3.5" />Về tự động</button>
      )}
    </div>
  );

  const total = (rows || []).reduce((s, r) => s + (Number(r.total_phones) || 0), 0);

  return (
    <div className="e-card overflow-hidden">
      <div className="px-4 lg:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center gap-3">
        <h3 className="text-[16px] font-[650] text-slate-900 mr-auto">SĐT xin được theo ngày ({String(month).padStart(2, '0')}/{year})</h3>
        <select value={staffId} onChange={e => { setStaffId(e.target.value); setEditing(null); }} className="e-input h-9 w-auto max-lg:text-[16px]">
          {staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
      </div>
      <p className="px-4 lg:px-5 pt-3 text-[12.5px] text-slate-500">
        Từ 13/11/2026 hệ thống tự đếm 15 phút/lần. Ngày Admin sửa sẽ <b>khoá</b> số đó (hệ thống và trực page không ghi đè); bấm <b>Về tự động</b> để bỏ khoá.
        {!canEdit && <span className="text-amber-700"> Chỉ Admin được sửa.</span>}
      </p>

      {rows === null ? (
        <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-[3px] border-teal-100 border-t-teal-500 rounded-full animate-spin" /></div>
      ) : (
        <>
          <div className="overflow-x-auto hidden md:block mt-2">
            <table className="e-table whitespace-nowrap">
              <thead>
                <tr>
                  <th className="text-left">Ngày</th>
                  <th className="text-center">SĐT xin được</th>
                  <th className="text-center">Hệ thống đếm</th>
                  <th className="text-center">Nguồn số</th>
                  <th className="text-center">Quan tâm</th>
                  <th className="text-center">Tin nhắn</th>
                  <th className="text-right"></th>
                </tr>
              </thead>
              <tbody>
                {days.map(date => { const r = byDate[date]; return (
                  <tr key={date} className={r?.phones_locked ? 'bg-amber-50/40' : ''}>
                    <td className="text-slate-700 tabular-nums">{dayLabel(date)}</td>
                    <td className="text-center">{cell(date, r)}</td>
                    <td className="text-center text-slate-400 tabular-nums">{date >= AUTO_FROM ? fmt(r?.phones_auto ?? (r && !r.phones_locked ? r.total_phones : null)) : '—'}</td>
                    <td className="text-center">{status(r, date)}</td>
                    <td className="text-center text-lavender-600 tabular-nums">{fmt(r?.total_interested_phones)}</td>
                    <td className="text-center tabular-nums">{fmt(r?.total_messages)}</td>
                    <td className="text-right">{actions(date, r)}</td>
                  </tr>
                ); })}
              </tbody>
              <tfoot>
                <tr><td className="font-semibold">Cả tháng</td><td className="text-center font-bold text-teal-700 tabular-nums">{fmt(total)}</td><td colSpan={5}></td></tr>
              </tfoot>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-100 mt-2">
            {days.map(date => { const r = byDate[date]; return (
              <div key={date} className={`px-4 py-3 ${r?.phones_locked ? 'bg-amber-50/40' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 tabular-nums">{dayLabel(date)}</div>
                    <div className="mt-1">{status(r, date)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[18px]">{cell(date, r)}</div>
                    {date >= AUTO_FROM && r?.phones_locked && <div className="text-[11.5px] text-slate-400">Hệ thống đếm: {fmt(r.phones_auto)}</div>}
                  </div>
                </div>
                <div className="mt-2">{actions(date, r)}</div>
              </div>
            ); })}
            <div className="px-4 py-3 flex justify-between font-semibold"><span>Cả tháng</span><span className="text-teal-700 tabular-nums">{fmt(total)}</span></div>
          </div>
        </>
      )}
    </div>
  );
}
