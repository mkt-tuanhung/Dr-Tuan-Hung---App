// ============================================================
// THẺ DỊCH VỤ + GIÁ (dùng chung mọi màn)
//   <ServiceItemsEditor>  : nhập nhiều thẻ cùng lúc, tự cộng tổng
//       - gõ tên rồi Enter; gõ / dán "Gọt hàm, hạ gò má" -> ra 2 thẻ; hoặc chạm các gợi ý bên dưới
//       - final: form CHỐT phẫu thuật -> bắt buộc có giá, đánh dấu Upsale từng thẻ
//       - canPrice=false (telesale…): chỉ chọn tên, giá Sale / Admin điền
//   <ServiceItemsList>    : hiển thị "• Hạ gò má: 37.000.000đ" + tổng
// Quy tắc tính: src/lib/serviceItems.js
// ============================================================
import React, { useEffect, useMemo, useState } from 'react';
import { Plus, X, Lock } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import MoneyInput from '@/components/MoneyInput.jsx';
import { norm, splitServices } from '@/lib/serviceText';
import { cleanItems, sumItems, sumUpsale, anyPrice, tidyServiceName, isRecheckText } from '@/lib/serviceItems';

const vnd = (n) => `${new Intl.NumberFormat('vi-VN').format(Number(n) || 0)}đ`;

// Gợi ý tên dịch vụ: vài dịch vụ chính + các tên hay dùng nhất trong lịch hẹn (tải 1 lần / phiên)
const BASE = ['Gọt hàm', 'Hạ gò má', 'Độn cằm', 'Nâng mũi', 'Cắt mí', 'Nâng ngực', 'Hút mỡ', 'Độn hố lê', 'Hàm hô'];
let suggestCache = null;
let suggestLoading = null;
const loadSuggestions = () => {
  if (suggestCache) return Promise.resolve(suggestCache);
  suggestLoading ||= supabase.from('customer_appointments').select('service').not('service', 'is', null)
    .order('created_at', { ascending: false }).limit(600)
    .then(({ data, error }) => {
      if (error) { suggestLoading = null; return BASE; }
      const map = new Map(BASE.map(n => [norm(n), { name: n, n: 1 }]));
      (data || []).filter(r => !isRecheckText(r.service)).forEach(r => splitServices(r.service).forEach(part => {
        const name = tidyServiceName(part);
        const k = norm(name);
        if (!k || name.length > 40) return;
        const e = map.get(k);
        if (e) e.n += 1; else map.set(k, { name, n: 1 });
      }));
      suggestCache = [...map.values()].sort((a, b) => b.n - a.n).map(e => e.name).slice(0, 120);
      return suggestCache;
    });
  return suggestLoading;
};

export function ServiceItemsEditor({ items, onChange, final = false, canPrice = true, expectedTotal = 0, legacyTotal = 0, legacyUpsale = 0, label, required = false }) {
  const [draft, setDraft] = useState('');
  const [suggest, setSuggest] = useState(suggestCache || BASE);
  useEffect(() => { let live = true; loadSuggestions().then(s => { if (live) setSuggest(s); }); return () => { live = false; }; }, []);

  const used = useMemo(() => new Set(items.map(it => norm(it.name))), [items]);
  const q = norm(draft);
  const chips = useMemo(() => suggest.filter(n => !used.has(norm(n)) && (!q || norm(n).includes(q))).slice(0, q ? 8 : 10), [suggest, used, q]);

  const add = (names) => {
    const have = new Set(used);
    const fresh = [];
    names.forEach(raw => {
      const k = norm(tidyServiceName(raw));
      if (!k || have.has(k)) return;
      have.add(k);
      fresh.push({ name: suggest.find(n => norm(n) === k) || tidyServiceName(raw), price: '', upsale: false });
    });
    if (fresh.length) onChange([...items, ...fresh]);
  };
  const commit = (text = draft) => { if (text.trim()) add(text.split(/[,;\n]+/)); setDraft(''); };
  const patch = (i, p) => onChange(items.map((it, j) => (j === i ? { ...it, ...p } : it)));

  const total = sumItems(items);
  const upsale = sumUpsale(items);
  const missing = items.filter(it => it.price === '' || it.price == null).length;
  const diff = final && expectedTotal > 0 && anyPrice(items) ? total - expectedTotal : 0;

  return (
    <div>
      <div className="e-label">{label || (final ? 'Dịch vụ đã chốt' : 'Dịch vụ dự kiến')}{required && <span className="text-danger-500"> *</span>}</div>

      {items.length > 0 && (
        <ul className="space-y-2 mb-2.5">
          {items.map((it, i) => (
            <li key={i} className={`rounded-xl border px-3 py-2 ${it.upsale ? 'border-info-200 bg-info-50/40' : 'border-slate-200 bg-white'}`}>
              <div className="flex items-center gap-2">
                <input value={it.name} onChange={e => patch(i, { name: e.target.value })} onBlur={e => patch(i, { name: tidyServiceName(e.target.value) })}
                  aria-label={`Tên dịch vụ ${i + 1}`} className="flex-1 min-w-0 bg-transparent outline-none text-[14px] max-lg:text-[16px] font-semibold text-slate-900 rounded focus:ring-2 focus:ring-teal-200" />
                {canPrice ? (
                  <div className="relative w-[136px] sm:w-[150px] shrink-0">
                    <MoneyInput value={it.price} onChange={v => patch(i, { price: v })} placeholder="Giá" aria-label={`Giá ${it.name}`}
                      className="e-input !h-10 !pr-6 text-right font-semibold tabular-nums max-lg:!text-[16px]" />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-slate-400 pointer-events-none">đ</span>
                  </div>
                ) : (
                  <span className="shrink-0 text-[13px] text-slate-500 tabular-nums">{it.price !== '' && it.price != null ? vnd(it.price) : 'Chưa có giá'}</span>
                )}
                <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Bỏ ${it.name}`} className="w-9 h-9 -mr-1.5 grid place-items-center rounded-lg text-slate-400 hover:bg-danger-50 hover:text-danger-600 shrink-0"><X className="w-4 h-4" /></button>
              </div>
              {final && (
                <label className="inline-flex items-center gap-2 mt-1 py-1 text-[12.5px] text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={!!it.upsale} disabled={!canPrice} onChange={e => patch(i, { upsale: e.target.checked })} className="w-4 h-4 accent-teal-600" /> Upsale
                </label>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        <input value={draft} enterKeyHint="done"
          onChange={e => { const v = e.target.value; if (/[,;\n]/.test(v)) commit(v); else setDraft(v); }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit(); } }}
          onBlur={() => commit()}
          placeholder={items.length ? 'Thêm dịch vụ khác…' : 'Gõ tên dịch vụ rồi Enter'} aria-label="Thêm dịch vụ" className="e-input flex-1 min-w-0 max-lg:!h-11 max-lg:!text-[16px]" />
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => commit()} disabled={!draft.trim()} className="e-btn e-btn-secondary shrink-0 max-lg:h-11"><Plus className="w-4 h-4" />Thêm</button>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {chips.map(n => (
            <button key={n} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { add([n]); setDraft(''); }}
              className="h-8 px-3 rounded-full border border-slate-200 bg-white text-[12.5px] font-medium text-slate-600 hover:border-teal-300 hover:text-teal-800 active:scale-95 transition">+ {n}</button>
          ))}
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-semibold text-slate-700">{final ? 'Doanh thu' : 'Tổng dự kiến'}</span>
            <span className="text-[17px] font-bold text-teal-700 tabular-nums">{anyPrice(items) ? vnd(total) : legacyTotal > 0 ? vnd(legacyTotal) : '—'}</span>
          </div>
          {final && upsale > 0 && <div className="flex justify-between gap-3 mt-0.5 text-slate-500"><span>Trong đó upsale</span><span className="font-semibold text-info-600 tabular-nums">{vnd(upsale)}</span></div>}
          {final && expectedTotal > 0 && (
            <div className="flex justify-between gap-3 mt-0.5 text-slate-500"><span>Dự kiến lúc tư vấn</span>
              <span className="tabular-nums">{vnd(expectedTotal)}{diff !== 0 && <b className={diff > 0 ? 'text-success-600' : 'text-danger-600'}> ({diff > 0 ? '+' : '−'}{vnd(Math.abs(diff))})</b>}</span></div>
          )}
          {legacyTotal > 0 && (!anyPrice(items) || total !== legacyTotal || (final && upsale !== legacyUpsale)) && (
            <div className="mt-0.5 text-[12px] text-slate-500">Số đã nhập trước đây: {vnd(legacyTotal)}{legacyUpsale > 0 ? `, trong đó upsale ${vnd(legacyUpsale)}` : ''}, chưa chia theo từng dịch vụ</div>
          )}
          {canPrice && anyPrice(items) && missing > 0 && <div className="mt-0.5 text-[12px] text-warning-600">{missing} dịch vụ chưa có giá</div>}
        </div>
      )}
      {!canPrice && <p className="mt-2 text-[12px] text-slate-500 flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 shrink-0" />Giá dịch vụ do Sale hoặc Admin điền</p>}
    </div>
  );
}

// Danh sách thẻ để XEM. Trả null khi khách cũ chưa có thẻ -> nơi gọi tự hiện dòng chữ cũ.
export function ServiceItemsList({ items, totalLabel = 'Tổng', className = '' }) {
  const list = cleanItems(items);
  if (!list.length) return null;
  return (
    <div className={className}>
      <ul className="space-y-1">
        {list.map((it, i) => (
          <li key={i} className="flex items-baseline justify-between gap-3 text-[13.5px]">
            <span className="min-w-0 text-slate-800">• {it.name}{it.upsale && <span className="ml-1.5 e-badge e-badge-sm e-tone-info align-middle">Upsale</span>}</span>
            <span className="shrink-0 font-semibold text-slate-900 tabular-nums">{it.price == null ? <span className="font-normal text-slate-400">chưa có giá</span> : vnd(it.price)}</span>
          </li>
        ))}
      </ul>
      {list.length > 1 && anyPrice(list) && (
        <div className="flex justify-between gap-3 mt-1.5 pt-1.5 border-t border-slate-100 text-[13.5px] font-semibold"><span className="text-slate-600">{totalLabel}</span><span className="text-teal-700 tabular-nums">{vnd(sumItems(list))}</span></div>
      )}
    </div>
  );
}
