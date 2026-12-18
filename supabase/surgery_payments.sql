-- ============================================================
-- ĐÃ THANH TOÁN ĐỦ / CÔNG NỢ theo ca phẫu thuật (2026-12-18)
--   surgery_payments      : tình trạng hiện tại của 1 ca (chưa có dòng = chưa xác nhận)
--   surgery_payment_logs  : lịch sử mọi lần xác nhận (ai, lúc nào, còn nợ bao nhiêu)
--   confirm_surgery_payment(ca, 'paid' | 'debt', số còn nợ, ngày trả dự kiến, ghi chú) : CHỈ Kế toán / Admin
--   remind_sale_debts()   : mỗi sáng 8:30 xét; sale nào có khoản nợ đã 7 ngày chưa nhắc -> 1 thông báo gom
--                           TẤT CẢ khoản còn nợ của sale đó (chuông + đẩy + Telegram cá nhân qua bảng notifications)
--   Ca không có sale -> nhắc telesale; không có ai -> nhắc Kế toán + Admin.
-- Xem: ai xem được lịch hẹn của khách thì xem được công nợ của khách đó (RLS của customer_appointments).
-- Chạy 1 lần, an toàn chạy lại.
-- ============================================================
create table if not exists public.surgery_payments (
  appointment_id uuid primary key references public.customer_appointments(id) on delete cascade,
  status       text not null check (status in ('paid', 'debt')),
  revenue      numeric not null default 0,   -- doanh thu LÚC xác nhận (doanh thu sửa sau đó -> app báo cần xác nhận lại)
  debt_amount  numeric not null default 0,
  due_date     date,                         -- ngày khách hẹn trả
  note         text,
  debt_since   date,                         -- bắt đầu nợ (mốc tính 7 ngày đầu tiên)
  reminded_on  date,                         -- lần nhắc sale gần nhất
  confirmed_by uuid references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  constraint surgery_payments_ok check ((status = 'paid' and debt_amount = 0) or (status = 'debt' and debt_amount > 0 and due_date is not null))
);
create index if not exists idx_surgery_payments_debt on public.surgery_payments(due_date) where status = 'debt';

create table if not exists public.surgery_payment_logs (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.customer_appointments(id) on delete cascade,
  status text not null, revenue numeric, debt_amount numeric, due_date date, note text,
  created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create index if not exists idx_surgery_payment_logs on public.surgery_payment_logs(appointment_id, created_at desc);

alter table public.surgery_payments enable row level security;
alter table public.surgery_payment_logs enable row level security;
drop policy if exists sp_read on public.surgery_payments;
create policy sp_read on public.surgery_payments for select to authenticated
  using (exists (select 1 from public.customer_appointments a where a.id = appointment_id));
drop policy if exists spl_read on public.surgery_payment_logs;
create policy spl_read on public.surgery_payment_logs for select to authenticated
  using (exists (select 1 from public.customer_appointments a where a.id = appointment_id));
revoke all on public.surgery_payments, public.surgery_payment_logs from anon, authenticated;   -- ghi: chỉ qua RPC
grant select on public.surgery_payments, public.surgery_payment_logs to authenticated;

create or replace function public.confirm_surgery_payment(p_appt uuid, p_status text, p_debt numeric default 0, p_due date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $f$
declare a record; today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date; n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_active
                 and (role::text in ('admin', 'accountant') or coalesce(role_2::text, '') in ('admin', 'accountant'))) then
    raise exception 'Chỉ Kế toán hoặc Admin được xác nhận thanh toán';
  end if;
  select id, status::text st, coalesce(revenue, 0) rev into a from customer_appointments where id = p_appt;
  if a.id is null then raise exception 'Không tìm thấy ca phẫu thuật'; end if;
  if a.st <> 'phau_thuat' then raise exception 'Khách chưa phẫu thuật, chưa có doanh thu để xác nhận'; end if;
  if p_status = 'debt' then
    if coalesce(p_debt, 0) <= 0 then raise exception 'Nhập số tiền khách còn nợ'; end if;
    if p_debt > a.rev then raise exception 'Số nợ lớn hơn doanh thu của ca'; end if;
    if p_due is null then raise exception 'Chọn ngày trả dự kiến'; end if;
  elsif p_status is distinct from 'paid' then raise exception 'Trạng thái không hợp lệ';
  end if;

  insert into surgery_payments as s (appointment_id, status, revenue, debt_amount, due_date, note, debt_since, confirmed_by)
  values (p_appt, p_status, a.rev, case when p_status = 'debt' then p_debt else 0 end, case when p_status = 'debt' then p_due end, n,
          case when p_status = 'debt' then today end, auth.uid())
  on conflict (appointment_id) do update
    set status = excluded.status, revenue = excluded.revenue, debt_amount = excluded.debt_amount, due_date = excluded.due_date, note = excluded.note,
        -- còn nợ tiếp (trả bớt / dời ngày): giữ mốc nhắc cũ; nợ mới: tính lại từ hôm nay
        debt_since  = case when s.status = 'debt' and excluded.status = 'debt' then s.debt_since else excluded.debt_since end,
        reminded_on = case when s.status = 'debt' and excluded.status = 'debt' then s.reminded_on end,
        confirmed_by = excluded.confirmed_by, confirmed_at = now();
  insert into surgery_payment_logs (appointment_id, status, revenue, debt_amount, due_date, note, created_by)
  select appointment_id, status, revenue, debt_amount, due_date, note, auth.uid() from surgery_payments where appointment_id = p_appt;
  return jsonb_build_object('ok', true);
end $f$;
revoke all on function public.confirm_surgery_payment(uuid, text, numeric, date, text) from public, anon;
grant execute on function public.confirm_surgery_payment(uuid, text, numeric, date, text) to authenticated;

create or replace function public.remind_sale_debts(p_today date default (now() at time zone 'Asia/Ho_Chi_Minh')::date) returns int
language plpgsql security definer set search_path = public as $f$
declare g record; k int := 0;
begin
  for g in
    with d as (
      select p.*, a.customer_name,
             (select x.id from unnest(array[a.sale_id, a.telesale_id, a.telesale_id_2]) with ordinality u(uid, o)
                join profiles x on x.id = u.uid and x.is_active order by u.o limit 1) as person
        from surgery_payments p join customer_appointments a on a.id = p.appointment_id
       where p.status = 'debt' and a.status::text = 'phau_thuat')
    select person, count(*) n, sum(debt_amount) total, count(*) filter (where due_date < p_today) late,
           array_agg(appointment_id) ids,
           (array_agg(customer_name || ': ' || replace(to_char(debt_amount, 'FM999,999,999,999'), ',', '.') || 'đ, hẹn trả ' || to_char(due_date, 'DD/MM/YYYY')
              || case when due_date < p_today then ' (quá hạn ' || (p_today - due_date) || ' ngày)' else '' end order by due_date))[1:10] as rows
      from d group by person
    having bool_or(coalesce(reminded_on, debt_since) <= p_today - 7)
  loop
    insert into notifications (user_id, type, title, body, link)
    select u.id, 'debt_reminder',
           'Công nợ: còn ' || g.n || ' khách chưa trả, tổng ' || replace(to_char(g.total, 'FM999,999,999,999'), ',', '.') || 'đ'
             || case when g.late > 0 then ' (' || g.late || ' khách quá hạn)' else '' end,
           case when g.person is null then E'Các ca này chưa có sale phụ trách.\n' else '' end
             || array_to_string(g.rows, E'\n') || case when g.n > 10 then E'\n… và ' || (g.n - 10) || ' khách khác' else '' end,
           'finance#cong_no'
      from profiles u
     where u.is_active and (u.id = g.person or (g.person is null and (u.role::text in ('admin', 'accountant') or coalesce(u.role_2::text, '') in ('admin', 'accountant'))));
    update surgery_payments set reminded_on = p_today where appointment_id = any(g.ids);
    k := k + 1;
  end loop;
  return k;
end $f$;
revoke all on function public.remind_sale_debts(date) from public, anon, authenticated;

-- 8:30 sáng giờ Việt Nam (01:30 UTC)
select cron.unschedule(jobid) from cron.job where jobname = 'debt-remind-sale';
select cron.schedule('debt-remind-sale', '30 1 * * *', $c$ select public.remind_sale_debts(); $c$);

notify pgrst, 'reload schema';
