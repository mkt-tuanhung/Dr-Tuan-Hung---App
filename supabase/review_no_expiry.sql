-- ============================================================
-- MÃ XIN ĐÁNH GIÁ (QR / link /danh-gia/...) KHÔNG HẾT HẠN (2026-12-18)
--   expires_at = null nghĩa là vô thời hạn (các hàm chỉ chặn khi expires_at < now()).
--   Khách đánh giá xong: submit_review() chuyển phiếu sang 'completed' -> mã tự khoá, không dùng lại được.
--   Mã cũ chưa đánh giá: bỏ hạn; mã đã quá hạn: mở lại. Mã đã đánh giá / đã huỷ: giữ nguyên.
-- Chạy SAU service_reviews_fix_missing_columns.sql. Chạy 1 lần, an toàn chạy lại.
-- ============================================================
alter table public.service_review_invitations alter column expires_at drop not null;
alter table public.service_review_invitations alter column expires_at drop default;

update public.service_review_invitations
   set expires_at = null,
       status = case when status <> 'expired' then status when opened_at is not null then 'opened' else 'pending' end
 where status in ('pending', 'opened', 'expired') and (expires_at is not null or status = 'expired');

-- Phiếu khảo sát lại: như bản cũ, chỉ bỏ hạn 30 ngày
create or replace function public.create_resurvey(p_ticket_id uuid, p_created_by uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  t   service_review_tickets%rowtype;
  inv service_review_invitations%rowtype;
  v_tk text;
begin
  select * into t from service_review_tickets where id = p_ticket_id;
  if not found then return null; end if;

  -- Dùng lại phiếu khảo sát lại chưa hoàn thành nếu có
  select token into v_tk from service_review_invitations
   where ticket_id = p_ticket_id and is_resurvey = true and status in ('pending', 'opened')
   order by created_at desc limit 1;
  if v_tk is not null then return v_tk; end if;

  select * into inv from service_review_invitations where id = t.invitation_id;
  insert into service_review_invitations
    (appointment_id, customer_name, phone, service, surgery_date, staff_snapshot,
     milestone, channel, created_by, is_resurvey, ticket_id)
  values
    (inv.appointment_id, coalesce(t.customer_name, inv.customer_name), inv.phone, inv.service, inv.surgery_date, '{}'::jsonb,
     'post_resolution', 'qr', p_created_by, true, p_ticket_id)
  returning token into v_tk;
  return v_tk;
end;
$$;

notify pgrst, 'reload schema';
