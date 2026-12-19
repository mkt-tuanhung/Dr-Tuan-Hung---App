-- ============================================================
-- NHÓM TELEGRAM BÁO CÁO QUẢN LÝ (2026-12-19): hỏi bot doanh thu, công nợ, dòng tiền, bảng lương.
-- Bot CHỈ trả lời các báo cáo này trong đúng nhóm report_tg_chat_id. Ai trong nhóm cũng thấy -> chỉ thêm người được xem lương, dòng tiền.
-- Mã nhóm ĐẶT TRÊN SUPABASE (không ghi vào repo):
--   update public.clinic_settings set report_tg_chat_id = '<mã nhóm>';
-- Tắt: đặt lại null. Trả lời: Edge Function telegram-webhook. Chạy 1 lần, an toàn chạy lại.
-- ============================================================
alter table public.clinic_settings add column if not exists report_tg_chat_id text;
notify pgrst, 'reload schema';
