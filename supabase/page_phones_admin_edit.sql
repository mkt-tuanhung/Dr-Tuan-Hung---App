-- ============================================================
-- ADMIN SỬA "SĐT XIN ĐƯỢC" THEO NGÀY (Báo cáo số trực page) — 2026-11-30
-- Từ 13/11/2026 SĐT xin được do hệ thống tự đếm 15 phút/lần (page_phones_auto.sql) và GHI ĐÈ
-- page_daily_reports.total_phones. File này cho Admin sửa tay số của từng ngày và KHOÁ số đó:
--   - phones_locked = true  -> bộ đếm tự động và trực page lưu báo cáo đều KHÔNG ghi đè được
--   - phones_auto            -> số hệ thống đếm được (luôn cập nhật, để đối chiếu)
--   - phones_edited_by / _at -> ai sửa, lúc nào
--   - admin_set_page_phones(staff, ngày, số)  : sửa + khoá;  số = null -> "Về tự động" (bỏ khoá, đếm lại)
-- Chạy 1 lần trên Supabase (SQL Editor). An toàn chạy lại.
-- ============================================================

alter table public.page_daily_reports add column if not exists phones_locked    boolean not null default false;
alter table public.page_daily_reports add column if not exists phones_auto      int;
alter table public.page_daily_reports add column if not exists phones_edited_by uuid references public.profiles(id);
alter table public.page_daily_reports add column if not exists phones_edited_at timestamptz;

-- Admin = role HOẶC role_2 là admin
create or replace function public.is_admin_any() returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from profiles where id = auth.uid() and is_active
                 and (role::text = 'admin' or coalesce(role_2::text, '') = 'admin'));
$f$;

-- ---------- Chặn ghi đè số admin đã khoá ----------
-- Người không phải admin (trực page lưu báo cáo, cron đếm tự động — auth.uid() null) không đổi được
-- cờ khoá; ngày đã khoá thì total_phones giữ nguyên số admin nhập.
create or replace function public.page_phones_guard() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if public.is_admin_any() then return new; end if;
  if tg_op = 'INSERT' then
    new.phones_locked := false; new.phones_edited_by := null; new.phones_edited_at := null;
    return new;
  end if;
  new.phones_locked := old.phones_locked;
  new.phones_edited_by := old.phones_edited_by;
  new.phones_edited_at := old.phones_edited_at;
  if old.phones_locked then new.total_phones := old.total_phones; end if;
  return new;
end $f$;
drop trigger if exists trg_page_phones_guard on public.page_daily_reports;
create trigger trg_page_phones_guard before insert or update on public.page_daily_reports
  for each row execute function public.page_phones_guard();

-- ---------- Bộ đếm 15 phút: luôn ghi phones_auto; ngày đã khoá giữ số admin ----------
create or replace function public.refresh_page_phones(p_day date default (now() at time zone 'Asia/Ho_Chi_Minh')::date) returns int
language plpgsql security definer set search_path = public as $f$
declare s record; n int; tele uuid; k int := 0;
begin
  select case when count(*) = 1 then min(id::text)::uuid end into tele
    from profiles where is_active and (role::text = 'telesale' or coalesce(role_2::text, '') = 'telesale');
  for s in select id from profiles where is_active and (role::text = 'truc_page' or coalesce(role_2::text, '') = 'truc_page') loop
    n := page_phones_count(s.id, p_day);
    if n = 0 and not exists (select 1 from page_daily_reports where staff_id = s.id and date = p_day) then continue; end if;
    insert into page_daily_reports (staff_id, date, total_phones, phones_auto, auto_updated_at, telesale_id)
    values (s.id, p_day, n, n, now(), tele)
    on conflict (staff_id, date) do update
      set total_phones = case when page_daily_reports.phones_locked then page_daily_reports.total_phones else excluded.total_phones end,
          phones_auto = excluded.phones_auto, auto_updated_at = now(),
          telesale_id = coalesce(page_daily_reports.telesale_id, excluded.telesale_id);
    k := k + 1;
  end loop;
  return k;
end $f$;

-- ---------- Admin sửa / bỏ sửa ----------
create or replace function public.admin_set_page_phones(p_staff uuid, p_day date, p_phones int) returns jsonb
language plpgsql security definer set search_path = public as $f$
declare n int; tele uuid;
begin
  if not public.is_admin_any() then raise exception 'Chỉ admin được sửa SĐT xin được'; end if;
  if p_phones is not null and (p_phones < 0 or p_phones > 100000) then raise exception 'Số SĐT không hợp lệ'; end if;
  n := page_phones_count(p_staff, p_day);
  if p_phones is null then
    -- Về tự động: bỏ khoá, lấy lại số hệ thống đếm
    update page_daily_reports
       set phones_locked = false, total_phones = n, phones_auto = n, auto_updated_at = now(),
           phones_edited_by = auth.uid(), phones_edited_at = now()
     where staff_id = p_staff and date = p_day;
  else
    select case when count(*) = 1 then min(id::text)::uuid end into tele
      from profiles where is_active and (role::text = 'telesale' or coalesce(role_2::text, '') = 'telesale');
    insert into page_daily_reports (staff_id, date, total_phones, phones_auto, phones_locked, phones_edited_by, phones_edited_at, telesale_id)
    values (p_staff, p_day, p_phones, n, true, auth.uid(), now(), tele)
    on conflict (staff_id, date) do update
      set total_phones = excluded.total_phones, phones_auto = excluded.phones_auto, phones_locked = true,
          phones_edited_by = excluded.phones_edited_by, phones_edited_at = excluded.phones_edited_at,
          telesale_id = coalesce(page_daily_reports.telesale_id, excluded.telesale_id);
  end if;
  return jsonb_build_object('ok', true, 'auto', n);
end $f$;
grant execute on function public.admin_set_page_phones(uuid, date, int) to authenticated;

notify pgrst, 'reload schema';
