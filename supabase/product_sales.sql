-- ============================================================
-- BÁN SẢN PHẨM (10/12/2026)
--  • products       : danh mục sản phẩm + % hoa hồng cho người bán (admin / kế toán quản lý)
--  • product_sales  : từng đơn bán gắn với khách (theo SĐT + Data khách), người bán, % hoa hồng chốt lúc bán
--  Hoa hồng = thành tiền × % → cộng vào Bảng lương của người bán theo tháng bán.
--  Idempotent.
-- ============================================================
create table if not exists public.products (
  id uuid default gen_random_uuid() primary key,
  name text not null,
  price numeric not null default 0,
  commission_pct numeric not null default 10,
  is_active boolean not null default true,
  sort int not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz default now()
);

create or replace function public.ps_is_manager() returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from profiles p where p.id = auth.uid()
    and (p.role::text in ('admin', 'accountant') or coalesce(p.role_2::text, '') in ('admin', 'accountant')))
$f$;

alter table public.products enable row level security;
drop policy if exists "prod_select" on public.products;
drop policy if exists "prod_write" on public.products;
create policy "prod_select" on public.products for select using (auth.uid() is not null);
create policy "prod_write" on public.products for all using (public.ps_is_manager()) with check (public.ps_is_manager());

create table if not exists public.product_sales (
  id uuid default gen_random_uuid() primary key,
  data_id uuid references public.marketing_data(id) on delete set null,
  phone text,
  phone_key text generated always as (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9)) stored,
  customer_name text,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  quantity numeric not null default 1,
  unit_price numeric not null default 0,
  amount numeric not null default 0,                 -- thành tiền thực thu (đã trừ giảm giá)
  commission_pct numeric not null default 0,         -- % hoa hồng chốt lúc bán
  commission_amount numeric generated always as (round(amount * commission_pct / 100)) stored,
  seller_id uuid not null references public.profiles(id),
  sold_at date not null default ((now() at time zone 'Asia/Ho_Chi_Minh')::date),
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists idx_ps_phone on public.product_sales(phone_key);
create index if not exists idx_ps_data on public.product_sales(data_id);
create index if not exists idx_ps_sold on public.product_sales(sold_at desc);
create index if not exists idx_ps_seller on public.product_sales(seller_id, sold_at);

-- Kiểm soát: chọn người bán thực tế (lưu người ghi), % lấy theo danh mục, ngày bán trong 3 ngày gần đây,
-- sửa/xoá trong 24 giờ, không ghi vào tháng đã chốt lương. Admin / kế toán được làm mọi thứ.
create or replace function public.ps_guard() returns trigger
language plpgsql security definer set search_path = public as $q$
declare mgr boolean := ps_is_manager(); p record; today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date; k text;
begin
  if tg_op = 'INSERT' then new.created_by := coalesce(auth.uid(), new.created_by); new.created_at := now(); end if;
  new.updated_at := now();
  -- (10/12) Tên sản phẩm gõ tự do: trùng tên danh mục thì gắn vào, chưa có thì TỰ THÊM vào danh mục (hoa hồng mặc định 10%)
  if new.product_id is null and coalesce(trim(new.product_name), '') <> '' then
    select id into new.product_id from products
     where lower(regexp_replace(trim(name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(new.product_name), '\s+', ' ', 'g')) limit 1;
    if new.product_id is null then
      insert into products (name, price, commission_pct, created_by) values (trim(new.product_name), 0, 10, auth.uid()) returning id into new.product_id;
    end if;
  end if;
  if new.product_id is not null then
    select * into p from products where id = new.product_id;
    if found then
      new.product_name := coalesce(nullif(trim(new.product_name), ''), p.name);
      if not mgr then new.commission_pct := p.commission_pct; end if;
    end if;
  end if;
  if coalesce(new.amount, 0) = 0 then new.amount := coalesce(new.quantity, 1) * coalesce(new.unit_price, 0); end if;
  -- gắn khách Data khách theo SĐT nếu chưa có
  k := right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 9);
  if new.data_id is null and length(k) = 9 then
    select id, customer_name into new.data_id, new.customer_name
      from (select id, coalesce(new.customer_name, customer_name) customer_name from marketing_data
             where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 9) = k order by created_at limit 1) x;
  end if;
  -- (10/12) Chỉ bán sản phẩm cho khách ĐÃ PHẪU THUẬT tại phòng khám
  if tg_op = 'INSERT' and not exists (select 1 from customer_appointments ca where ca.status = 'phau_thuat'
       and right(regexp_replace(coalesce(ca.phone, ''), '\D', '', 'g'), 9) = k and length(k) = 9) then
    raise exception 'Khách chưa thực hiện phẫu thuật — chỉ khách đã phẫu thuật mới ghi bán sản phẩm';
  end if;
  if not mgr then
    if new.product_id is null then raise exception 'Nhập tên sản phẩm'; end if;
    -- (10/12) Người ghi chọn được NGƯỜI BÁN thực tế (nhận hoa hồng); created_by lưu người ghi để đối chiếu
    if new.seller_id is null then raise exception 'Chọn người bán (người nhận hoa hồng)'; end if;
    if tg_op = 'UPDATE' and new.seller_id is distinct from old.seller_id then raise exception 'Đổi người bán — nhờ admin / kế toán'; end if;
    if new.sold_at > today or new.sold_at < today - 3 then raise exception 'Ngày bán chỉ được trong 3 ngày gần đây — nhờ admin ghi giúp'; end if;
    if tg_op = 'UPDATE' and old.created_at < now() - interval '24 hours' then raise exception 'Đơn đã quá 24 giờ — nhờ admin sửa'; end if;
    if exists (select 1 from payroll where staff_id = new.seller_id and status = 'locked'
                 and month = extract(month from new.sold_at)::int and year = extract(year from new.sold_at)::int) then
      raise exception 'Tháng này đã chốt lương — nhờ admin / kế toán ghi'; end if;
  end if;
  return new;
end $q$;
drop trigger if exists trg_ps_guard on public.product_sales;
create trigger trg_ps_guard before insert or update on public.product_sales for each row execute function public.ps_guard();

alter table public.product_sales enable row level security;
drop policy if exists "ps_select" on public.product_sales;
drop policy if exists "ps_insert" on public.product_sales;
drop policy if exists "ps_update" on public.product_sales;
drop policy if exists "ps_delete" on public.product_sales;
create policy "ps_select" on public.product_sales for select using (auth.uid() is not null);
create policy "ps_insert" on public.product_sales for insert with check (auth.uid() is not null);
create policy "ps_update" on public.product_sales for update
  using (public.ps_is_manager() or (created_by = auth.uid() and created_at > now() - interval '24 hours'))
  with check (public.ps_is_manager() or created_by = auth.uid());
create policy "ps_delete" on public.product_sales for delete
  using (public.ps_is_manager() or (created_by = auth.uid() and created_at > now() - interval '24 hours'));

-- (10/12) Chặng chăm sóc nơi bán được: tu_van | phau_thuat | hau_phau | cskh | khac  + ca (lịch hẹn) liên quan
alter table public.product_sales add column if not exists stage text,
  add column if not exists appointment_id uuid references public.customer_appointments(id) on delete set null;
create index if not exists idx_ps_appt on public.product_sales(appointment_id);

do $$ begin alter publication supabase_realtime add table public.product_sales; exception when others then null; end $$;
notify pgrst, 'reload schema';
