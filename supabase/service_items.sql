-- ============================================================
-- DỊCH VỤ THEO TỪNG THẺ + GIÁ (2026-12-18)
--   customer_appointments.service_items        : dịch vụ DỰ KIẾN  (đặt lịch / tư vấn / cọc)
--   customer_appointments.service_items_final  : dịch vụ ĐÃ CHỐT  (Đánh giá -> Phẫu thuật)
--   Mỗi thẻ: {"name":"Hạ gò má","price":37000000,"upsale":false}   (price null = chưa báo giá)
--
-- Trigger tự tính để các màn / bảng lương / báo cáo cũ chạy y nguyên:
--   service_items       -> expected_bill = tổng giá,  service = "Hạ gò, Hạ gò má"
--   service_items_final -> revenue = tổng giá, upsale_revenue = tổng thẻ đánh dấu upsale, service = tên các thẻ
--   (upsale NẰM TRONG doanh thu — đúng quy ước bảng lương: phần cơ bản = revenue - upsale_revenue)
-- Giá chỉ người có vai trò sale_offline / admin điền; kế toán + marketing giữ quyền sửa doanh thu đang có.
-- Nơi khác sửa thẳng service / revenue (Hồ sơ 360, nhập CSV, app bản cũ) mà lệch với thẻ -> bỏ thẻ, giữ số mới.
-- Khách cũ: không đổi gì (hai cột để trống). Chạy 1 lần, an toàn chạy lại.
-- ============================================================
alter table public.customer_appointments add column if not exists service_items jsonb;
alter table public.customer_appointments add column if not exists service_items_final jsonb;

-- Chuẩn hoá danh sách thẻ: bỏ thẻ không tên, giá âm / sai kiểu -> null; rỗng -> null
create or replace function public.svc_items_clean(p jsonb) returns jsonb
language sql immutable set search_path = public as $f$
  select case when jsonb_typeof(p) = 'array' then (
    select jsonb_agg(jsonb_build_object(
             'name', btrim(regexp_replace(e ->> 'name', '\s+', ' ', 'g')),
             'price', case when (e ->> 'price') ~ '^\d{1,12}$' then (e ->> 'price')::bigint end,
             'upsale', coalesce(e ->> 'upsale', '') = 'true') order by o)
      from jsonb_array_elements(p) with ordinality t(e, o)
     where jsonb_typeof(e) = 'object' and btrim(coalesce(e ->> 'name', '')) <> '') end
$f$;
create or replace function public.svc_items_text(p jsonb) returns text
language sql immutable set search_path = public as $f$
  select string_agg(e ->> 'name', ', ' order by o) from jsonb_array_elements(coalesce(p, '[]')) with ordinality t(e, o)
$f$;
create or replace function public.svc_items_sum(p jsonb, p_upsale_only boolean default false) returns numeric
language sql immutable set search_path = public as $f$
  select sum((e ->> 'price')::numeric) from jsonb_array_elements(coalesce(p, '[]')) e
   where not p_upsale_only or (e ->> 'upsale')::boolean
$f$;

create or replace function public.appt_service_items_sync() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  ins boolean := tg_op = 'INSERT';
  e_new boolean; f_new boolean;       -- lần ghi này có đổi thẻ dự kiến / thẻ chốt không
  known jsonb := '[]'; old_bill numeric; old_rev numeric; pricer boolean; bad text;
begin
  new.service_items := svc_items_clean(new.service_items);
  new.service_items_final := svc_items_clean(new.service_items_final);
  if ins then
    e_new := new.service_items is not null;
    f_new := new.service_items_final is not null;
  else
    e_new := new.service_items is distinct from old.service_items;
    f_new := new.service_items_final is distinct from old.service_items_final;
    known := coalesce(old.service_items, '[]') || coalesce(old.service_items_final, '[]');
    old_bill := old.expected_bill; old_rev := old.revenue;
  end if;

  -- Ai được điền giá (auth.uid() null = cron / service role: cho qua)
  if (e_new or f_new) and auth.uid() is not null then
    select exists (select 1 from profiles where id = auth.uid()
             and (role::text in ('sale_offline', 'admin', 'accountant', 'marketing')
               or coalesce(role_2::text, '') in ('sale_offline', 'admin', 'accountant', 'marketing'))) into pricer;
    if not pricer then
      select e ->> 'name' into bad
        from jsonb_array_elements(case when e_new then coalesce(new.service_items, '[]') else '[]' end
                               || case when f_new then coalesce(new.service_items_final, '[]') else '[]' end) e
       where e ->> 'price' is not null
         and (e ->> 'price')::numeric is distinct from old_bill and (e ->> 'price')::numeric is distinct from old_rev   -- khách cũ 1 dịch vụ: giá = tổng đã có
         and not exists (select 1 from jsonb_array_elements(known) k
                          where lower(k ->> 'name') = lower(e ->> 'name') and k ->> 'price' = e ->> 'price')
       limit 1;
      if bad is not null then raise exception 'Chỉ Sale hoặc Admin được điền giá dịch vụ (%)', bad; end if;
    end if;
  end if;

  -- Thẻ DỰ KIẾN
  if e_new and new.service_items is not null then
    new.expected_bill := coalesce(svc_items_sum(new.service_items), new.expected_bill, 0);
    if new.service_items_final is null then new.service := svc_items_text(new.service_items);
    elsif not f_new then new.service := svc_items_text(new.service_items_final); end if;   -- đã chốt: tên theo thẻ chốt
  elsif not ins and new.service_items is not null and (
        (new.expected_bill is distinct from old.expected_bill
           and coalesce(new.expected_bill, 0) <> coalesce(svc_items_sum(new.service_items), 0))
     or (new.service is distinct from old.service and not f_new and new.service_items_final is null
           and old.service_items_final is null and new.service is distinct from svc_items_text(new.service_items))) then
    new.service_items := null;
  end if;

  -- Thẻ ĐÃ CHỐT
  if f_new and new.service_items_final is not null then
    select e ->> 'name' into bad from jsonb_array_elements(new.service_items_final) e where e ->> 'price' is null limit 1;
    if bad is not null then raise exception 'Dịch vụ "%" chưa có giá', bad; end if;
    new.service := svc_items_text(new.service_items_final);
    new.revenue := svc_items_sum(new.service_items_final);
    new.upsale_revenue := coalesce(svc_items_sum(new.service_items_final, true), 0);
  elsif f_new and new.service_items is not null then        -- bỏ chốt (về Cọc / Bong): tên dịch vụ quay lại theo thẻ dự kiến
    new.service := svc_items_text(new.service_items);
  elsif not ins and new.service_items_final is not null and (
        new.service is distinct from svc_items_text(new.service_items_final)
     or coalesce(new.revenue, 0) <> svc_items_sum(new.service_items_final)
     or coalesce(new.upsale_revenue, 0) <> coalesce(svc_items_sum(new.service_items_final, true), 0)) then
    new.service_items_final := null;
  end if;
  return new;
end $f$;

drop trigger if exists ab_service_items on public.customer_appointments;
create trigger ab_service_items before insert or update on public.customer_appointments
  for each row execute function public.appt_service_items_sync();

notify pgrst, 'reload schema';
