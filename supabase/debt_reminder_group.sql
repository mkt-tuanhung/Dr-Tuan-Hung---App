-- ============================================================
-- NHẮC CÔNG NỢ VÀO NHÓM TELEGRAM, 3 NGÀY / LẦN (2026-12-18) — thay cho remind_sale_debts() nhắc riêng 7 ngày / lần.
--   8:30 sáng: có khoản nợ nào đã 3 ngày chưa nhắc -> 1 tin vào nhóm, gom TẤT CẢ khách còn nợ theo từng sale (có gắn tên sale).
--   Nhắc xong mọi khoản cùng tính lại 3 ngày -> nhóm nhận tối đa 1 tin / 3 ngày. Hết nợ thì không nhắc.
-- Nhóm: clinic_settings.debt_tg_chat_id (ĐẶT TRÊN SUPABASE, không ghi mã nhóm vào repo); tắt: debt_tg_enabled = false.
-- Gửi: Edge Function debt-telegram (gọi {"check":true} để kiểm tra bot có gửi được vào nhóm không, không gửi tin).
-- Cần chạy surgery_payments.sql trước. Chạy 1 lần, an toàn chạy lại.
-- ============================================================
alter table public.clinic_settings add column if not exists debt_tg_chat_id text;
alter table public.clinic_settings add column if not exists debt_tg_enabled boolean not null default true;

-- Bỏ kiểu nhắc riêng 7 ngày / lần
select cron.unschedule(jobid) from cron.job where jobname = 'debt-remind-sale';
drop function if exists public.remind_sale_debts(date);

-- Danh sách cần nhắc hôm nay (null = chưa tới hạn nhắc / hết nợ)
create or replace function public.debt_reminder_due(p_today date default (now() at time zone 'Asia/Ho_Chi_Minh')::date) returns jsonb
language sql stable security definer set search_path = public as $f$
  with d as (
    select p.appointment_id, a.customer_name, p.debt_amount, p.due_date, greatest(p_today - p.due_date, 0) as late,
           coalesce(p.reminded_on, p.debt_since) <= p_today - 3 as den_han, s.id as sale_id, s.full_name as sale, s.telegram_chat_id as tg
      from surgery_payments p
      join customer_appointments a on a.id = p.appointment_id
      left join lateral (select x.id, x.full_name, x.telegram_chat_id
                           from unnest(array[a.sale_id, a.telesale_id, a.telesale_id_2]) with ordinality u(uid, o)
                           join profiles x on x.id = u.uid and x.is_active order by u.o limit 1) s on true
     where p.status = 'debt' and a.status::text = 'phau_thuat')
  select case when bool_or(den_han) then jsonb_agg(to_jsonb(d) - 'den_han' order by sale nulls last, sale_id, due_date) end from d
$f$;
create or replace function public.debt_reminder_done(p_ids uuid[], p_today date default (now() at time zone 'Asia/Ho_Chi_Minh')::date) returns void
language sql security definer set search_path = public as $f$
  update surgery_payments set reminded_on = p_today where appointment_id = any(p_ids) and status = 'debt'
$f$;
revoke all on function public.debt_reminder_due(date), public.debt_reminder_done(uuid[], date) from public, anon, authenticated;
grant execute on function public.debt_reminder_due(date), public.debt_reminder_done(uuid[], date) to service_role;

-- 8:30 sáng giờ Việt Nam (01:30 UTC). Chép cách gọi hàm (URL + key) từ lịch getfly-sync-10min nên không phải dán key.
do $$
declare cmd text;
begin
  select command into cmd from cron.job where jobname = 'getfly-sync-10min';
  if cmd is null or position('/functions/v1/getfly-sync' in cmd) = 0 then
    raise exception 'Không có lịch getfly-sync-10min để chép cấu hình — tạo lịch debt-remind-group thủ công';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'debt-remind-group';
  perform cron.schedule('debt-remind-group', '30 1 * * *', replace(cmd, '/functions/v1/getfly-sync', '/functions/v1/debt-telegram'));
end $$;

notify pgrst, 'reload schema';
