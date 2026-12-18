-- ============================================================
-- BÁO NHÓM TELEGRAM NGAY khi Kế toán / Admin: xác nhận ĐÃ THANH TOÁN ĐỦ, GHI công nợ, CẬP NHẬT công nợ (2026-12-18)
--   Mỗi lần xác nhận ghi 1 dòng surgery_payment_logs -> trigger gọi Edge Function debt-telegram {"log_id": ...}.
--   Xác nhận lại y hệt lần trước (không đổi gì) -> không gửi. tg_sent_at: đã xử lý, mỗi dòng chỉ gửi 1 lần.
--   Gọi hàm lỗi KHÔNG làm hỏng việc xác nhận; dòng chưa gửi được lịch 8:30 sáng gửi bù (trong 2 ngày).
-- Cần chạy surgery_payments.sql + debt_reminder_group.sql trước và deploy debt-telegram bản mới. An toàn chạy lại.
-- ============================================================
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'surgery_payment_logs' and column_name = 'tg_sent_at') then
    -- các lần xác nhận TRƯỚC khi có tính năng này: coi như đã xử lý, không báo lại
    alter table public.surgery_payment_logs add column tg_sent_at timestamptz default now();
    alter table public.surgery_payment_logs alter column tg_sent_at drop default;
  end if;
end $$;

create or replace function public.notify_debt_event() returns trigger
language plpgsql security definer set search_path = public as $f$
declare cmd text; call text;
begin
  begin
    -- Chép URL + key từ lịch debt-remind-group, chỉ thay nội dung gửi
    select command into cmd from cron.job where jobname = 'debt-remind-group';
    call := regexp_replace(cmd, $r$'\{[^{}']*\}'::jsonb$r$, quote_literal(jsonb_build_object('log_id', new.id)::text) || '::jsonb');
    if call is null or position(new.id::text in call) = 0 then raise exception 'không dựng được lệnh gọi debt-telegram'; end if;
    execute call;
  exception when others then
    raise warning 'notify_debt_event: %', sqlerrm;
  end;
  return null;
end $f$;
revoke all on function public.notify_debt_event() from public, anon, authenticated;
drop trigger if exists trg_debt_event_tg on public.surgery_payment_logs;
create trigger trg_debt_event_tg after insert on public.surgery_payment_logs for each row execute function public.notify_debt_event();
grant select, update on public.surgery_payment_logs to service_role;
