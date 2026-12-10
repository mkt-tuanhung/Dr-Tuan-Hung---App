import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { nurseOptions, pickList, hasRole } from '@/lib/staffPick';
import LoadOlderBar, { ymdShift } from '@/components/LoadOlderBar.jsx';
import { useRealtimeReload } from '@/hooks/useRealtimeReload';
import { toast } from 'sonner';
import { Clock, MessageCircle, X, CheckCircle, Calendar, Phone, Image as ImageIcon, Loader2, UserPlus, Plus, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Upload, Download, QrCode, Copy, Printer, Star, Share2, Users, CalendarClock, ShieldCheck, Heart, Activity, AlertTriangle, ClipboardList, CircleDot, Check, Headset, SlidersHorizontal, List, LayoutGrid, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ds';
import QRCode from 'qrcode';
import { uploadToR2, R2_PUBLIC_URL } from '@/lib/r2Client';
import { parseCSV, downloadCsv } from '@/lib/csv';
import { useAuth } from '@/contexts/AuthContext.jsx';
import MediaCustomerButton from '@/components/MediaCustomerButton.jsx';
import { vnToday } from '@/lib/vnTime';
import { askReason } from '@/components/ReasonPrompt.jsx';
import { Customer360Button, CustomerName } from '@/features/crm/Customer360.jsx';
import { ProductSaleButton } from '@/features/products/ProductSales.jsx';
import { useCustomerFilters, applyCustomerFilters, CustomerFilterBar, useServerSearch, mergeById, searchOrCond } from '@/features/crm/customerFilters.jsx';

// Ô "Lịch tái khám tiếp theo" (datetime-local) <-> timestamptz, luôn theo giờ Việt Nam
// (trước đây hiển thị theo giờ UTC -> mỗi lần lưu lại bị lùi 7 tiếng)
const recheckToInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const v = new Date(d.getTime() + 7 * 3600e3);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${v.getUTCFullYear()}-${p2(v.getUTCMonth() + 1)}-${p2(v.getUTCDate())}T${p2(v.getUTCHours())}:${p2(v.getUTCMinutes())}`;
};
const recheckFromInput = (v) => (v ? new Date(`${v}:00+07:00`).toISOString() : null);

const IMPORT_HEADERS = ['ngay_mo', 'ten_khach_hang', 'so_dien_thoai', 'dich_vu', 'ma_dieu_duong', 'ghi_chu'];
const IMPORT_TEMPLATE = IMPORT_HEADERS.join(',') + '\n' +
  '2026-05-10,Nguyễn Thị A,0901234567,Nâng mũi,NV010,Khách cũ chăm sóc lại\n' +
  '2026-04-22,Trần Văn B,0907654321,Gọt hàm,NV010,\n';

const TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'Đang theo dõi', label: 'Đang theo dõi' },
  { id: 'Tái khám', label: 'Tái khám' },
  { id: 'Đã ổn định', label: 'Đã ổn định' },
  { id: 'Có biến chứng', label: 'Có biến chứng' }
];

// Màu cho chip trạng thái
const STATUS_STYLE = {
  'Đang theo dõi': 'bg-warning-50 text-warning-600 border-warning-100',
  'Tái khám': 'bg-lavender-50 text-lavender-600 border-lavender-100',
  'Đã ổn định': 'bg-success-50 text-success-600 border-success-100',
  'Có biến chứng': 'bg-danger-50 text-danger-600 border-danger-100',
};

// Thẻ ghi chú nhanh theo mốc chăm sóc hậu phẫu
const QUICK_NOTES = [
  'Vết thương khô, sạch', 'Đã cắt chỉ', 'Hết sưng nề', 'Ăn ngủ tốt',
  'Còn sưng nhẹ', 'Đã thay băng', 'Uống thuốc đầy đủ', 'Ổn định, bình thường',
  'Hẹn tái khám', 'Có dấu hiệu bất thường',
];

// CSKH: phân loại khách hàng
const CSKH_TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'Hài lòng', label: 'Hài lòng' },
  { id: 'Không hài lòng', label: 'Không hài lòng' },
  { id: 'Bình thường', label: 'Bình thường' },
  { id: 'Tiềm năng', label: 'Tiềm năng' },
  { id: 'Gặp vấn đề', label: 'Gặp vấn đề' },
];
const CSKH_STATUS_STYLE = {
  'Hài lòng': 'bg-success-50 text-success-600 border-success-100',
  'Không hài lòng': 'bg-danger-50 text-danger-600 border-danger-100',
  'Bình thường': 'bg-slate-100 text-slate-600 border-slate-200',
  'Tiềm năng': 'bg-peach-50 text-peach-600 border-peach-100',
  'Gặp vấn đề': 'bg-warning-50 text-warning-600 border-warning-100',
};
const CSKH_QUICK_NOTES = [
  'Đã gọi hỏi thăm', 'Khách hài lòng kết quả', 'Nhắc lịch tái khám',
  'Tư vấn dịch vụ mới', 'Khách phản hồi tốt', 'Cần theo dõi thêm',
  'Đã gửi ưu đãi', 'Khách hẹn quay lại',
];

// Các mốc hồi phục sau phẫu thuật
const MILESTONE_DEFS = [
  { key: 'd0', label: 'Ngày phẫu thuật', off: 0, desc: 'Phẫu thuật, theo dõi sinh hiệu' },
  { key: 'd1', label: 'Ngày 1', off: 1, desc: 'Theo dõi đau, chảy máu' },
  { key: 'd2', label: 'Ngày 2', off: 2, desc: 'Thay băng, vệ sinh vết mổ' },
  { key: 'd7', label: 'Ngày 7', off: 7, desc: 'Cắt chỉ, đánh giá tổng quan' },
  { key: 'd14', label: 'Ngày 14', off: 14, desc: 'Tái khám, đánh giá hồi phục' },
  { key: 'd30', label: 'Ngày 30', off: 30, desc: 'Đánh giá kết quả & lưu hồ sơ' },
];

// Dấu hiệu cần lưu ý (tick nhiều → nguy cơ cao)
const WARNING_SIGNS = ['Sốt ≥ 38°C', 'Chảy máu kéo dài', 'Sưng đau tăng dần', 'Chảy dịch/mủ', 'Tê bì kéo dài'];

const RISK_STYLE = {
  'Thấp': { c: 'text-success-600', bg: 'bg-success-50', ring: '#18A875', dot: 'bg-success-500' },
  'Trung bình': { c: 'text-warning-600', bg: 'bg-warning-50', ring: '#F2A93B', dot: 'bg-warning-500' },
  'Cao': { c: 'text-danger-600', bg: 'bg-danger-50', ring: '#E95757', dot: 'bg-danger-500' },
};

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const initialsOf = (n) => (n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase();

// ===== (4) MẪU MỐC CHĂM SÓC (bác sĩ duyệt) — nạp từ bảng care_templates =====
let CARE_TEMPLATES = [];
const templateFor = (app) => {
  const ok = CARE_TEMPLATES.filter(t => t.status === 'approved' && Array.isArray(t.milestones) && t.milestones.length);
  return ok.find(t => t.service_group && t.service_group === app?.service_group) || ok.find(t => !t.service_group) || null;
};
// Mốc của 1 ca: bản kế hoạch đã CHỐT (care_plan) -> mẫu đã duyệt -> mặc định
const planDefs = (app) => {
  if (Array.isArray(app?.care_plan) && app.care_plan.length) return app.care_plan;
  return templateFor(app)?.milestones || MILESTONE_DEFS;
};
const LEGACY_CUTOFF = '2026-10-13';   // ca mổ trước ngày này đã sang CSKH theo cách cũ (≥1 tháng)
// Ca thuộc CSKH: CSKH đã ký nhận bàn giao, hoặc ca cũ trước khi có quy trình bàn giao
const inCskh = (c) => c.handover_status === 'da_nhan' || (!c.handover_status && !!c.surgery_date && String(c.surgery_date).slice(0, 10) < LEGACY_CUTOFF);

// Dựng danh sách mốc (kết hợp mốc đã lưu + tính ngày theo ngày mổ)
const buildMilestones = (app) => {
  const saved = Array.isArray(app?.care_milestones) ? app.care_milestones : [];
  const savedMap = {}; saved.forEach(m => { if (m?.key) savedMap[m.key] = m; });
  const surg = app?.surgery_date ? startOfDay(app.surgery_date) : null;
  const today = startOfDay(new Date());
  return planDefs(app).map(def => {
    const s = savedMap[def.key] || {};
    const date = surg ? new Date(surg.getTime() + Number(def.off || 0) * 86400000) : null;
    let status = 'pending', overdueDays = 0;
    if (s.done) status = 'done';
    else if (date && startOfDay(date).getTime() === today.getTime()) status = 'active';      // đến hạn hôm nay
    else if (date && startOfDay(date) < today) { status = 'overdue'; overdueDays = Math.round((today - startOfDay(date)) / 86400000); }
    return { ...def, date, status, overdueDays, done: !!s.done, nurse_id: s.nurse_id || null, note: s.note || '', done_at: s.done_at || null };
  });
};
const overdueOf = (app) => (inCskh(app) || app.handover_status ? [] : buildMilestones(app).filter(m => m.status === 'overdue' && m.off > 0));
// (5) Đủ điều kiện bàn giao: đã tới mốc cuối (vd D30)
const handoverDue = (app) => { const ms = buildMilestones(app); const last = ms[ms.length - 1]; return !!last?.date && startOfDay(last.date) <= startOfDay(new Date()); };

// Chỉ số tự tính từ mốc + dấu hiệu + đánh giá
const computeMetrics = (app, ms, satisfaction) => {
  const total = ms.length;
  const reached = ms.filter(m => m.status !== 'pending');   // gồm hoàn thành, đến hạn, quá hạn
  const done = ms.filter(m => m.done);
  const progress = total ? Math.round((reached.length / total) * 100) : 0;
  const careScore = reached.length ? Math.round((done.length / reached.length) * 100) : 0;
  const signs = Array.isArray(app?.warning_signs) ? app.warning_signs.length : 0;
  let risk = 'Thấp';
  if (app?.post_op_status === 'Có biến chứng' || signs >= 3) risk = 'Cao';
  else if (signs >= 1) risk = 'Trung bình';
  return { progress, careScore, risk, reached: reached.length, total, satisfaction };
};

const HauPhauPage = () => {
  const { profile } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [nurses, setNurses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('all');
  const [mainTab, setMainTab] = useState('hau_phau'); // 'hau_phau' (<1 tháng) | 'cskh' (≥1 tháng)
  // Tìm tên / SĐT + lọc dịch vụ, nhóm dịch vụ
  const filters = useCustomerFilters();
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('hp_view_mode') || 'list'); // 'list' | 'card'
  useEffect(() => { localStorage.setItem('hp_view_mode', viewMode); }, [viewMode]);

  const isHeadNurse = profile?.role === 'dieu_duong' && profile?.position === 'Trưởng bộ phận';
  const [templates, setTemplates] = useState([]);
  const loadTemplates = useCallback(async () => {
    const { data } = await supabase.from('care_templates').select('*, approver:profiles!approved_by(full_name)').order('created_at');
    CARE_TEMPLATES = data || []; setTemplates(CARE_TEMPLATES);
  }, []);
  useEffect(() => { loadTemplates(); }, [loadTemplates]);
  const [tplOpen, setTplOpen] = useState(false);
  const isDoctor = [profile?.role, profile?.role_2].includes('bac_si');
  const isAdmin = profile?.role === 'admin';
  const isCskh = profile?.role === 'cskh' || profile?.role_2 === 'cskh';
  const isDieuDuong = profile?.role === 'dieu_duong' || profile?.role_2 === 'dieu_duong';
  const canSeeAll = isAdmin || isHeadNurse || isCskh;
  const canEditHauPhau = isAdmin || isDieuDuong;   // ghi nhật ký Hậu phẫu
  const canEditCskh = isAdmin || isCskh;            // ghi nhật ký CSKH

  // Trang chăm sóc riêng (full-page) + modal phân công
  const [careApp, setCareApp] = useState(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importing, setImporting] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignForm, setAssignForm] = useState({ id: null, additional_hau_phau_ids: [] });
  const [selectedNurseId, setSelectedNurseId] = useState('');
  const [reviewModal, setReviewModal] = useState(null);      // { app, url, dataUrl }
  const [creatingReview, setCreatingReview] = useState(false);
  const [selectedApp, setSelectedApp] = useState(null);
  const [saving, setSaving] = useState(false);
  const [viewImage, setViewImage] = useState(null);
  const [form, setForm] = useState({ post_op_status: 'Đang theo dõi', post_op_notes: '', recheck_date: vnToday(), recheck_time: '09:00', warning_signs: [], next_recheck: '' });
  const [milestoneEdit, setMilestoneEdit] = useState(null); // { key, label, ... } đang sửa
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = React.useRef(null);
  // Nhật ký CSKH (riêng của bộ phận CSKH)
  const [cskhForm, setCskhForm] = useState({ cskh_status: 'Bình thường', cskh_notes: '' });
  const [savingCskh, setSavingCskh] = useState(false);
  const [uploadingCskhImage, setUploadingCskhImage] = useState(false);
  const cskhFileRef = React.useRef(null);
  // CSKH: mặc định ẩn Nhật ký Hậu phẫu, bấm để hiện
  const [showHauPhauLog, setShowHauPhauLog] = useState(!isCskh);
  // Xoá 1 mốc nhật ký: hậu phẫu (Admin / Điều dưỡng — RPC remove_care_note, hau_phau_delete_note.sql)
  // hoặc CSKH (Admin / CSKH — RPC remove_cskh_note, cskh_delete_note.sql)
  const [delNote, setDelNote] = useState(null);   // { header, preview, kind: 'hau_phau' | 'cskh' }
  const [deletingNote, setDeletingNote] = useState(false);
  // Bổ sung / sửa số điện thoại ngay trong chi tiết chăm sóc
  const [phoneEdit, setPhoneEdit] = useState(false);
  const [phoneVal, setPhoneVal] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);

  const savePhone = async () => {
    if (!careApp) return;
    const val = phoneVal.trim();
    setSavingPhone(true);
    const { error } = await supabase.from('customer_appointments').update({ phone: val || null }).eq('id', careApp.id);
    setSavingPhone(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Đã cập nhật số điện thoại');
    setCareApp(prev => prev ? { ...prev, phone: val || null } : prev);
    setPhoneEdit(false);
    loadData();
  };

  // Ảnh CHỜ GỬI: up vào khay xem trước (không chèn link vào ô ghi chú), lưu mới ghép vào nhật ký
  const [pendingImgs, setPendingImgs] = useState([]);
  const [pendingCskhImgs, setPendingCskhImgs] = useState([]);

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadingImage(true);
    let ok = 0;
    for (const file of files) {
      try { const url = await uploadToR2(file, 'hau-phau'); setPendingImgs(prev => [...prev, url]); ok++; }
      catch (err) { toast.error('Lỗi tải ảnh: ' + err.message); }
    }
    if (ok) toast.success(`Đã tải ${ok} ảnh — bấm "Lưu cập nhật" để ghi vào nhật ký`);
    setUploadingImage(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleCskhImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadingCskhImage(true);
    let ok = 0;
    for (const file of files) {
      try { const url = await uploadToR2(file, 'cskh'); setPendingCskhImgs(prev => [...prev, url]); ok++; }
      catch (err) { toast.error('Lỗi tải ảnh: ' + err.message); }
    }
    if (ok) toast.success(`Đã tải ${ok} ảnh — bấm "Lưu mốc CSKH" để ghi vào nhật ký`);
    setUploadingCskhImage(false);
    if (cskhFileRef.current) cskhFileRef.current.value = '';
  };

  // Khay ảnh chờ gửi (dùng chung 2 form)
  const PendingStrip = ({ imgs, onRemove }) => imgs.length === 0 ? null : (
    <div className="flex flex-wrap gap-2 mt-2">
      {imgs.map((u, i) => (
        <div key={u + i} className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200">
          <img src={u} alt="" className="w-full h-full object-cover" />
          <button type="button" onClick={() => onRemove(i)} className="absolute top-0.5 right-0.5 w-6 h-6 rounded-full bg-black/60 text-white grid place-items-center hover:bg-black/80"><X className="w-3.5 h-3.5" /></button>
        </div>
      ))}
    </div>
  );

  const [satByAppt, setSatByAppt] = useState({}); // appointment_id -> điểm hài lòng (1-5)

  // Giảm băng thông: chỉ tải ca mổ 90 ngày gần đây + ca đang Tái khám/Có biến chứng + ca chưa có ngày mổ;
  // cũ hơn bấm "Tải thêm". Chỉ lấy ca đã phân công hậu phẫu (trước đây lọc sau khi tải).
  const [winStart, setWinStart] = useState(() => ymdShift(vnToday(), -90));
  const [moreLoading, setMoreLoading] = useState(false);
  const loadData = useCallback(async () => {
    setLoading(true);
    const [appointmentsRes, nursesRes, reviewRes] = await Promise.all([
      supabase
        .from('customer_appointments')
        .select('*, hau_phau:profiles!hau_phau_id(full_name)')
        .eq('status', 'phau_thuat')
        .not('hau_phau_id', 'is', null)
        .or(`surgery_date.gte.${winStart},surgery_date.is.null,post_op_status.in.("Tái khám","Có biến chứng")`)
        .order('surgery_date', { ascending: false }),
      supabase
        .from('profiles')
        .select('id, full_name, role, role_2, is_active, employment_status'),
      supabase
        .from('service_review_responses')
        .select('overall_score, invitation:service_review_invitations(appointment_id, is_resurvey)')
        .limit(5000),
    ]);

    // Điểm hài lòng theo ca (lấy phản hồi mới nhất, bỏ khảo sát lại)
    const sat = {};
    (reviewRes?.data || []).forEach(r => {
      const aid = r.invitation?.appointment_id;
      if (!aid || r.invitation?.is_resurvey || r.overall_score == null) return;
      if (sat[aid] == null) sat[aid] = Number(r.overall_score);
    });
    setSatByAppt(sat);

    if (appointmentsRes.error) {
      toast.error('Lỗi tải dữ liệu: ' + appointmentsRes.error.message);
    } else {
      let data = appointmentsRes.data || [];
      // Chỉ đẩy sang Hậu phẫu/CSKH khi đã phân công điều dưỡng trực hậu phẫu
      data = data.filter(d => d.hau_phau_id);
      // Điều dưỡng thường chỉ thấy ca được phân công; admin/trưởng bp/CSKH thấy tất cả
      if (!canSeeAll && profile?.id) {
         data = data.filter(d => d.hau_phau_id === profile.id || (d.additional_hau_phau_ids && d.additional_hau_phau_ids.includes(profile.id)));
      }
      setCustomers(data);
    }

    if (nursesRes.data) {
      setNurses(nursesRes.data);
    }
    setLoading(false);
    setMoreLoading(false);
  }, [profile, canSeeAll, winStart]);

  useEffect(() => { loadData(); }, [loadData]);
  useRealtimeReload('customer_appointments', loadData);

  // Tìm trên máy chủ: thấy cả ca cũ hơn khoảng đã tải (cùng quy tắc xem như danh sách)
  const searchExtra = useServerSearch(filters.q, async (safe, digitsOnly) => {
    const { data } = await supabase.from('customer_appointments')
      .select('*, hau_phau:profiles!hau_phau_id(full_name)')
      .eq('status', 'phau_thuat').not('hau_phau_id', 'is', null).or(searchOrCond(safe, digitsOnly))
      .order('surgery_date', { ascending: false }).limit(100);
    let rows = (data || []).filter(d => d.hau_phau_id);
    if (!canSeeAll && profile?.id) rows = rows.filter(d => d.hau_phau_id === profile.id || (d.additional_hau_phau_ids || []).includes(profile.id));
    return rows;
  });
  const allCustomers = mergeById(customers, searchExtra);

  // Tạo (hoặc lấy lại) phiếu đánh giá dịch vụ → QR gửi khách.
  // Ở bước hậu phẫu mới đủ TOÀN BỘ nhân sự đã chăm khách (bác sĩ, phụ mổ,
  // trực đêm, điều dưỡng hậu phẫu, telesale/sale tiếp đón).
  const createReview = async (app) => {
    setCreatingReview(true);
    try {
      const staffMap = {};
      nurses.forEach(s => { staffMap[s.id] = s; });
      const nm = (id) => (id && staffMap[id] ? { id, name: staffMap[id].full_name } : null);
      const uniq = (arr) => arr.filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      // Điều dưỡng chăm khách = điều dưỡng TRỰC ĐÊM (chỉ đánh giá đúng người này)
      const nurseIds = uniq([app.truc_dem_id, app.truc_dem_id_2]);
      // Tách rõ Telesale (gọi điện) và Sale Offline (tiếp đón trực tiếp) — 2 bộ phận khác nhau
      const telesaleIds = uniq([app.telesale_id, app.telesale_id_2]);
      const saleIds = uniq([app.sale_id]);
      // Trực page: chỉ có 1 nhân viên phụ trách 100% khách → tự động đưa vào mọi phiếu
      const trucPage = nurses.filter(s => s.role === 'truc_page').map(s => ({ id: s.id, name: s.full_name }));
      const staff_snapshot = {
        truc_page: trucPage,
        telesale: telesaleIds.map(nm).filter(Boolean),
        sale_offline: saleIds.map(nm).filter(Boolean),
        doctor: nm(app.bac_si_id) || null,
        nurses: nurseIds.map(nm).filter(Boolean),
      };

      // Tạo phiếu qua RPC SECURITY DEFINER (bỏ qua RLS an toàn)
      const { data: token, error } = await supabase.rpc('create_review_invitation', {
        p_appointment_id: app.id,
        p_customer_name: app.customer_name || null,
        p_phone: app.phone || null,
        p_service: app.service || null,
        p_surgery_date: app.surgery_date || null,
        p_staff: staff_snapshot,
        p_created_by: profile?.id || null,
      });
      if (error) throw error;
      if (!token) throw new Error('Không tạo được mã phiếu.');
      const url = `${window.location.origin}/danh-gia/${token}`;
      const dataUrl = await QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: 'M' });
      setReviewModal({ app, url, dataUrl });
    } catch (err) {
      toast.error('Lỗi tạo phiếu đánh giá: ' + (err.message || err));
    }
    setCreatingReview(false);
  };

  const copyReviewLink = () => {
    if (!reviewModal) return;
    navigator.clipboard?.writeText(reviewModal.url).then(() => toast.success('Đã sao chép link!'), () => {});
  };
  const shareReview = async () => {
    if (!reviewModal || !navigator.share) { copyReviewLink(); return; }
    try {
      await navigator.share({ title: 'Đánh giá dịch vụ', text: `Kính mời ${reviewModal.app.customer_name || 'quý khách'} đánh giá dịch vụ:`, url: reviewModal.url });
    } catch { /* user cancelled */ }
  };
  const printReview = () => {
    if (!reviewModal) return;
    const w = window.open('', '_blank');
    if (!w) { toast.error('Trình duyệt chặn cửa sổ in.'); return; }
    w.document.write(`<html><head><title>Phiếu đánh giá</title></head><body style="font-family:sans-serif;text-align:center;padding:32px">
      <h2 style="margin:0 0 4px">Đánh giá dịch vụ</h2>
      <p style="color:#555;margin:0 0 4px">${reviewModal.app.customer_name || ''}</p>
      <p style="color:#888;margin:0 0 16px;font-size:13px">${reviewModal.app.service || ''}</p>
      <img src="${reviewModal.dataUrl}" style="width:300px;height:300px" />
      <p style="margin-top:16px;font-size:14px">Quét mã QR để đánh giá dịch vụ</p>
      <p style="color:#067B7F;font-size:14px;font-weight:700;margin-top:8px">HOTLINE CSKH: 0886 222 678</p>
    </body></html>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  };

  // Tạo ảnh "phiếu đánh giá" đẹp để tải về & gửi khách (Zalo/Messenger…)
  const downloadReview = async () => {
    if (!reviewModal) return;
    try {
      const W = 720, H = 1040;
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };

      // Nền
      ctx.fillStyle = '#F3F9F9'; ctx.fillRect(0, 0, W, H);
      // Header gradient
      const g = ctx.createLinearGradient(0, 0, W, 260);
      g.addColorStop(0, '#067B7F'); g.addColorStop(1, '#12A4A5');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, 260);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = '600 22px system-ui, sans-serif';
      ctx.fillText('THẨM MỸ DR TUẤN HÙNG', W / 2, 84);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 40px system-ui, sans-serif';
      ctx.fillText('PHIẾU ĐÁNH GIÁ DỊCH VỤ', W / 2, 140);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = '400 20px system-ui, sans-serif';
      ctx.fillText('Ý kiến của quý khách giúp chúng tôi phục vụ tốt hơn', W / 2, 182);

      // Tên khách + dịch vụ
      let y = 322;
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 34px system-ui, sans-serif';
      ctx.fillText(reviewModal.app.customer_name || 'Quý khách', W / 2, y);
      if (reviewModal.app.service) {
        y += 40;
        ctx.fillStyle = '#067B7F';
        ctx.font = '600 22px system-ui, sans-serif';
        // cắt bớt nếu quá dài
        let sv = reviewModal.app.service;
        if (sv.length > 46) sv = sv.slice(0, 44) + '…';
        ctx.fillText(sv, W / 2, y);
      }

      // Khung QR trắng
      const qrBox = 380, bx = (W - qrBox) / 2, by = y + 40;
      ctx.save();
      ctx.shadowColor = 'rgba(15,23,42,0.12)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#ffffff'; rr(bx, by, qrBox, qrBox, 28); ctx.fill();
      ctx.restore();

      const qrImg = new Image();
      await new Promise((res, rej) => { qrImg.onload = res; qrImg.onerror = rej; qrImg.src = reviewModal.dataUrl; });
      const pad = 34;
      ctx.drawImage(qrImg, bx + pad, by + pad, qrBox - pad * 2, qrBox - pad * 2);

      // Hướng dẫn + hotline CSKH
      let ty = by + qrBox + 62;
      ctx.fillStyle = '#334155';
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.fillText('Quét mã QR để đánh giá dịch vụ', W / 2, ty);
      ty += 50;
      // hotline pill
      const hotline = 'HOTLINE CSKH: 0886 222 678';
      ctx.font = '700 21px system-ui, sans-serif';
      const hw = ctx.measureText(hotline).width + 56;
      ctx.fillStyle = '#f0fdfa'; rr((W - hw) / 2, ty - 29, hw, 46, 23); ctx.fill();
      ctx.fillStyle = '#06686C'; ctx.fillText(hotline, W / 2, ty);

      // footer
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '400 16px system-ui, sans-serif';
      ctx.fillText('Chỉ mất chưa tới 2 phút · Ý kiến được bảo mật', W / 2, H - 34);

      const safe = (reviewModal.app.customer_name || 'khach').replace(/[^\p{L}\p{N}]+/gu, '_');
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `phieu-danh-gia-${safe}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      toast.success('Đã tải phiếu đánh giá — gửi cho khách nhé!');
    } catch (err) {
      toast.error('Không tạo được ảnh phiếu: ' + (err.message || err));
    }
  };

  const openCare = (app) => {
    setSelectedApp(app);
    setCareApp(app);
    setPhoneEdit(false);
    setForm({
      post_op_status: app.post_op_status || 'Đang theo dõi',
      post_op_notes: '',
      recheck_date: vnToday(),
      recheck_time: '09:00',
      warning_signs: Array.isArray(app.warning_signs) ? app.warning_signs : [],
      next_recheck: recheckToInput(app.next_recheck_at),
    });
    setCskhForm({ cskh_status: app.cskh_status || 'Bình thường', cskh_notes: '' });
  };

  useEffect(() => {
    const focusId = sessionStorage.getItem('focusHauPhauId');
    if (focusId && customers.length > 0) {
      const app = customers.find(c => c.id === focusId);
      if (app) {
        openCare(app);
        sessionStorage.removeItem('focusHauPhauId');
      }
    }
  }, [customers]);

  // Đồng bộ trang chăm sóc với dữ liệu mới (khi loadData/realtime cập nhật)
  useEffect(() => {
    if (!careApp) return;
    const fresh = customers.find(c => c.id === careApp.id);
    if (fresh) setCareApp(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers]);

  const addQuickNote = (text) => setForm(f => ({ ...f, post_op_notes: f.post_op_notes + (f.post_op_notes ? '\n' : '') + text }));
  const addCskhQuickNote = (text) => setCskhForm(f => ({ ...f, cskh_notes: f.cskh_notes + (f.cskh_notes ? '\n' : '') + text }));

  // Lưu nhật ký CSKH (phân loại + ghi chú + ảnh) — riêng bộ phận CSKH
  const handleSaveCskh = async () => {
    if (!careApp) return;
    setSavingCskh(true);
    const cskhImgTags = pendingCskhImgs.map(u => `[Ảnh đính kèm: ${u}]`).join('\n');
    const cskhContent = [cskhForm.cskh_notes.trim(), cskhImgTags].filter(Boolean).join('\n');
    const newNote = cskhContent ? `\n[${new Date().toLocaleDateString('vi-VN')} ${new Date().toLocaleTimeString('vi-VN')}] ${cskhContent}` : '';
    // NỐI trong database (atomic — không dựng lại nhật ký, không thể ghi đè mất mốc cũ)
    if (newNote) {
      const { data: appended, error: apErr } = await supabase.rpc('append_care_note', { p_id: careApp.id, p_kind: 'cskh', p_note: newNote });
      if (apErr) { toast.error('Lỗi lưu nhật ký: ' + apErr.message); setSavingCskh(false); return; }
      if (!appended) { toast.error('Không lưu được — tài khoản của bạn không có quyền cập nhật ca này.'); setSavingCskh(false); return; }
    }
    const { data: updCskh, error } = await supabase.from('customer_appointments')
      .update({ cskh_status: cskhForm.cskh_status || null })
      .eq('id', careApp.id)
      .select('id');
    const { data: freshCskh } = await supabase.from('customer_appointments').select('cskh_notes').eq('id', careApp.id).maybeSingle();
    const updatedNotes = freshCskh ? freshCskh.cskh_notes : ((careApp.cskh_notes || '') + newNote);
    if (error) toast.error(error.message);
    else if (!updCskh?.length) { toast.error('Không lưu được — tài khoản của bạn không có quyền cập nhật ca này.'); setSavingCskh(false); return; }
    else {
      toast.success('Đã lưu nhật ký CSKH!');
      setCareApp(prev => prev ? { ...prev, cskh_status: cskhForm.cskh_status || null, cskh_notes: updatedNotes } : prev);
      setCskhForm(f => ({ ...f, cskh_notes: '' }));
      setPendingCskhImgs([]);
      loadData();
    }
    setSavingCskh(false);
  };

  // ----- Import khách hàng chăm sóc -----
  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportPreview(null);
    const rows = parseCSV(await file.text());
    if (rows.length < 2) { toast.error('File trống hoặc thiếu dữ liệu'); e.target.value = ''; return; }

    const { data: profs } = await supabase.from('profiles').select('id, employee_id');
    const empMap = {};
    (profs || []).forEach(p => { if (p.employee_id) empMap[p.employee_id.trim().toUpperCase()] = p.id; });

    const valid = [], errors = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const get = (idx) => (r[idx] || '').trim();
      const lineNo = i + 1;
      const date = get(0), name = get(1), nurseCode = get(4).toUpperCase();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push(`Dòng ${lineNo}: ngày mổ sai định dạng (YYYY-MM-DD)`); continue; }
      if (!name) { errors.push(`Dòng ${lineNo}: thiếu tên khách hàng`); continue; }
      if (!nurseCode) { errors.push(`Dòng ${lineNo}: thiếu mã điều dưỡng phụ trách`); continue; }
      if (!empMap[nurseCode]) { errors.push(`Dòng ${lineNo}: không tìm thấy mã điều dưỡng "${nurseCode}"`); continue; }
      const ghichu = get(5);
      valid.push({
        customer_name: name, phone: get(2),
        appointment_date: date, surgery_date: date,
        service: get(3) || null,
        hau_phau_id: empMap[nurseCode],
        status: 'phau_thuat', post_op_status: 'Đang theo dõi',
        post_op_notes: ghichu ? `[${new Date().toLocaleDateString('vi-VN')}] ${ghichu}` : null,
        customer_source: 'CSKH', customer_type: 'Cũ',
      });
    }
    setImportPreview({ valid, errors });
    e.target.value = '';
  };

  const handleImport = async () => {
    if (!importPreview?.valid?.length) { toast.error('Không có dòng hợp lệ'); return; }
    setImporting(true);
    try {
      const { error } = await supabase.from('customer_appointments').insert(importPreview.valid);
      if (error) throw error;
      toast.success(`Đã import ${importPreview.valid.length} khách`);
      setShowImportModal(false); setImportPreview(null);
      loadData();
    } catch (err) { toast.error(err.message); }
    finally { setImporting(false); }
  };

  // Xoá 1 mốc nhật ký hậu phẫu (xoá ngay trong database, ghi Nhật ký hoạt động)
  const deleteCareNote = async () => {
    if (!delNote || !careApp) return;
    const isCskhNote = delNote.kind === 'cskh';
    const col = isCskhNote ? 'cskh_notes' : 'post_op_notes';
    setDeletingNote(true);
    const { data: n, error } = await supabase.rpc(isCskhNote ? 'remove_cskh_note' : 'remove_care_note', { p_id: careApp.id, p_header: delNote.header });
    setDeletingNote(false);
    if (error) {
      const missing = error.code === 'PGRST202' || /remove_cskh_note/.test(error.message || '');
      toast.error(isCskhNote && missing ? 'Chưa bật xoá mốc CSKH — Admin chạy file supabase/cskh_delete_note.sql trong SQL Editor.' : 'Không xoá được: ' + error.message);
      return;
    }
    if (!n) { toast.error('Không xoá được — mốc đã thay đổi hoặc bạn không có quyền sửa ca này.'); setDelNote(null); return; }
    const { data: fresh } = await supabase.from('customer_appointments').select(col).eq('id', careApp.id).maybeSingle();
    const notes = fresh ? fresh[col] : careApp[col];
    setCareApp(prev => prev ? { ...prev, [col]: notes } : prev);
    setSelectedApp(prev => prev ? { ...prev, [col]: notes } : prev);
    setDelNote(null);
    toast.success('Đã xoá mốc nhật ký');
    loadData();
  };

  // Tạo / dời lịch ở module Tái khám từ ngày giờ điều dưỡng chọn trong nhật ký hậu phẫu.
  // Đã có lịch tái khám sắp tới của khách đúng NGÀY đó (hoặc đúng ngày hẹn cũ) -> dời / sửa giờ lịch đó, không tạo trùng.
  const pushRecheck = async (app, newRe, oldRe) => {
    const [d, t] = newRe.split('T');
    const oldDay = oldRe ? oldRe.split('T')[0] : null;
    const label = `${d.split('-').reverse().join('/')} ${t}`;
    try {
      if (app.phone) {
        const { data: ups } = await supabase.from('customer_appointments').select('id, appointment_date')
          .eq('phone', app.phone).like('service', '[Tái khám]%').eq('status', 'scheduled').gte('appointment_date', vnToday())
          .order('appointment_date');
        const target = (ups || []).find(r => r.appointment_date === d) || (oldDay ? (ups || []).find(r => r.appointment_date === oldDay) : null);
        if (target) {
          const { data: mv } = await supabase.from('customer_appointments')
            .update({ appointment_date: d, appointment_time: t }).eq('id', target.id).select('id');
          if (mv?.length) { toast.success(`Đã dời lịch tái khám sang ${label} (mục Tái khám)`); return; }
        }
      }
      const note = [form.post_op_notes.trim(), `Trạng thái: ${form.post_op_status}`,
        (form.warning_signs || []).length ? `Dấu hiệu: ${form.warning_signs.join(', ')}` : ''].filter(Boolean).join(' · ');
      const { error: rcErr } = await supabase.rpc('create_recheck_appointment', {
        p_parent_id: app.id, p_recheck_date: d, p_recheck_time: t || null,
        p_notes: `[Hẹn từ nhật ký hậu phẫu] ${note}`,
      });
      if (rcErr) toast.error('Chưa tạo được lịch tái khám: ' + rcErr.message);
      else toast.success(`Đã tạo lịch tái khám ${label} trong mục Tái khám`);
    } catch (err) {
      toast.error('Chưa tạo được lịch tái khám: ' + err.message);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canEditHauPhau) return; // CSKH chỉ xem nhật ký hậu phẫu, không ghi
    setSaving(true);
    // Ghép ghi chú + ảnh chờ gửi thành 1 mốc nhật ký
    const imgTags = pendingImgs.map(u => `[Ảnh đính kèm: ${u}]`).join('\n');
    const content = [form.post_op_notes.trim(), imgTags].filter(Boolean).join('\n');
    const newNote = content ? `\n[${new Date().toLocaleDateString('vi-VN')} ${new Date().toLocaleTimeString('vi-VN')}] ${content}` : '';

    // NỐI mốc mới ngay trong database (RPC append_care_note — atomic, KHÔNG dựng
    // lại nhật ký ở client nên không bao giờ ghi đè mất mốc cũ)
    if (newNote) {
      const { data: appended, error: apErr } = await supabase.rpc('append_care_note', { p_id: selectedApp.id, p_kind: 'hau_phau', p_note: newNote });
      if (apErr) { toast.error('Lỗi lưu nhật ký: ' + apErr.message); setSaving(false); return; }
      if (!appended) { toast.error('Không lưu được — tài khoản của bạn không có quyền cập nhật ca này.'); setSaving(false); return; }
    }
    // Các trường còn lại (KHÔNG đụng vào cột nhật ký)
    const { data: updRows, error } = await supabase.from('customer_appointments')
      .update({
        post_op_status: form.post_op_status,
        warning_signs: form.warning_signs || [],
        next_recheck_at: recheckFromInput(form.next_recheck),
      })
      .eq('id', selectedApp.id)
      .select('id');
    // Đọc lại bản MỚI NHẤT từ DB để hiển thị đúng những gì đã lưu
    const { data: freshRow } = await supabase.from('customer_appointments').select('post_op_notes').eq('id', selectedApp.id).maybeSingle();
    const updatedNotes = freshRow ? freshRow.post_op_notes : ((selectedApp.post_op_notes || '') + newNote);

    if (error) toast.error(error.message);
    else if (!updRows?.length) { toast.error('Không lưu được — tài khoản của bạn không có quyền cập nhật ca này.'); setSaving(false); return; }
    else {
      // Chọn "Lịch tái khám tiếp theo" (mới / đổi ngày giờ) -> đẩy thẳng sang module Lịch tái khám
      const newRe = form.next_recheck;
      const oldRe = recheckToInput(selectedApp.next_recheck_at);
      if (newRe && newRe !== oldRe) await pushRecheck(selectedApp, newRe, oldRe);
      if (form.post_op_status === 'Tái khám' && !newRe) {
        if (!form.recheck_date) {
          toast.error('Vui lòng chọn ngày tái khám.');
        } else {
          // RPC SECURITY DEFINER: điều dưỡng được phân công tạo được lịch tái khám
          // (INSERT trực tiếp bị RLS chặn với điều dưỡng thường).
          const { error: insertError } = await supabase.rpc('create_recheck_appointment', {
            p_parent_id: selectedApp.id,
            p_recheck_date: form.recheck_date,
            p_recheck_time: form.recheck_time || null,
            p_notes: `[Lịch sử chăm sóc Hậu Phẫu]${updatedNotes}`,
          });
          if (insertError) {
            toast.error('Lỗi khi tạo lịch hẹn tái khám: ' + insertError.message);
          } else {
            toast.success('Đã tự động tạo Lịch Tái Khám!');
          }
        }
      }
      toast.success('Đã lưu mốc chăm sóc!');
      setCareApp(prev => prev ? { ...prev, post_op_status: form.post_op_status, post_op_notes: updatedNotes } : prev);
      setSelectedApp(prev => prev ? { ...prev, post_op_status: form.post_op_status, post_op_notes: updatedNotes } : prev);
      setForm(f => ({ ...f, post_op_notes: '' }));
      setPendingImgs([]);
      loadData();
    }
    setSaving(false);
  };

  // Lưu 1 mốc hồi phục (hoàn thành / điều dưỡng / ghi chú) vào care_milestones
  const saveMilestone = async (key, patch) => {
    if (!careApp) return;
    setSavingMilestone(true);
    const existing = Array.isArray(careApp.care_milestones) ? careApp.care_milestones : [];
    const map = {}; existing.forEach(m => { if (m?.key) map[m.key] = m; });
    map[key] = { ...(map[key] || {}), key, ...patch };
    if (patch.done && !map[key].done_at) map[key].done_at = new Date().toISOString();
    if (patch.done === false) map[key].done_at = null;
    const defs = planDefs(careApp);
    const arr = defs.map(d => map[d.key]).filter(Boolean);
    const upd = { care_milestones: arr };
    if (!Array.isArray(careApp.care_plan) || !careApp.care_plan.length) {   // CHỐT kế hoạch cho ca này
      const t = templateFor(careApp);
      upd.care_plan = defs; upd.care_plan_version = t ? `${t.name} v${t.version}` : 'Mặc định (chưa duyệt)';
    }
    const { error } = await supabase.from('customer_appointments').update(upd).eq('id', careApp.id);
    setSavingMilestone(false);
    if (error) { toast.error(error.message); return; }
    setCareApp(prev => prev ? { ...prev, ...upd } : prev);
    setMilestoneEdit(null);
    loadData();
  };

  const toggleWarning = (sign) => setForm(f => ({
    ...f, warning_signs: f.warning_signs.includes(sign) ? f.warning_signs.filter(s => s !== sign) : [...f.warning_signs, sign],
  }));

  const handleAssignMoreSubmit = async (e) => {
    e.preventDefault();
    if (!selectedNurseId) {
      toast.error('Vui lòng chọn nhân sự!');
      return;
    }
    
    if (assignForm.additional_hau_phau_ids.includes(selectedNurseId)) {
      toast.error('Nhân sự này đã được phân công từ trước!');
      return;
    }

    setSaving(true);
    try {
      const newIds = [...assignForm.additional_hau_phau_ids, selectedNurseId];
      const { error } = await supabase
        .from('customer_appointments')
        .update({ additional_hau_phau_ids: newIds })
        .eq('id', assignForm.id);

      if (error) throw error;
      toast.success('Phân công thêm thành công!');
      setShowAssignModal(false);
      loadData();
    } catch (err) {
      toast.error('Lỗi phân công: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Phân loại theo tuổi ca mổ: <1 tháng = Hậu phẫu, ≥1 tháng = CSKH
  // (5) Ca chỉ sang CSKH khi CSKH đã KÝ NHẬN bàn giao (ca mổ trước 13/10 giữ cách cũ)
  const isOldCase = inCskh;
  const mainTabCustomers = allCustomers.filter(c => mainTab === 'cskh' ? isOldCase(c) : !isOldCase(c));
  const hauPhauCount = allCustomers.filter(c => !isOldCase(c)).length;
  const cskhCount = allCustomers.filter(c => isOldCase(c)).length;

  // Tab lọc: Hậu phẫu theo trạng thái hậu phẫu; CSKH theo phân loại khách
  const isCskhTab = mainTab === 'cskh';
  const FILTER_TABS = isCskhTab ? CSKH_TABS : TABS;
  const statusOf = (c) => isCskhTab ? (c.cskh_status || '') : (c.post_op_status || 'Đang theo dõi');
  const statusCountOf = (id) => id === 'all' ? mainTabCustomers.length : mainTabCustomers.filter(c => statusOf(c) === id).length;

  const tabFiltered = activeTab === 'all' ? mainTabCustomers : mainTabCustomers.filter(c => statusOf(c) === activeTab);
  const filteredCustomers = applyCustomerFilters(tabFiltered, filters);

  const groupedCustomers = filteredCustomers.reduce((acc, app) => {
    const date = app.surgery_date 
      ? new Date(app.surgery_date).toLocaleDateString('vi-VN') 
      : 'Không rõ';
    if (!acc[date]) acc[date] = [];
    acc[date].push(app);
    return acc;
  }, {});

  // Nhật ký dạng TIMELINE: gom từng mốc [ngày giờ] thành thẻ — giờ + chữ + LƯỚI ẢNH,
  // mốc MỚI NHẤT trên cùng. (Dữ liệu vẫn lưu dạng text cũ nên tương thích ngược.)
  const renderNotes = (notesString, { deletable = false, kind = 'hau_phau' } = {}) => {
    if (!notesString) return null;
    const lines = notesString.split('\n').filter(l => l.trim() !== '');
    const entries = [];
    let cur = null;
    const IMG_RE = /\[Ảnh đính kèm:\s*(https?:\/\/[^\s\]]+)\]/g;
    lines.forEach(line => {
      const m = line.match(/^\[(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?\]\s*(.*)$/);
      let rest = line;
      if (m) { cur = { date: m[1], time: (m[2] || '').slice(0, 5), texts: [], imgs: [], header: line }; entries.push(cur); rest = m[3] || ''; }
      else if (!cur) { cur = { date: null, time: '', texts: [], imgs: [] }; entries.push(cur); }
      let im; IMG_RE.lastIndex = 0;
      while ((im = IMG_RE.exec(rest))) cur.imgs.push(im[1]);
      const text = rest.replace(IMG_RE, '').trim();
      if (text) cur.texts.push(text);
    });
    entries.reverse();   // mới nhất lên đầu

    let lastDate = null;
    return entries.map((en, i) => {
      const showDate = en.date !== lastDate;
      lastDate = en.date;
      return (
        <div key={i}>
          {showDate && (
            <div className="flex items-center gap-2 mt-4 mb-2 first:mt-0">
              <span className="e-badge e-badge-sm e-tone-brand tracking-wide tabular-nums">{en.date ? `NGÀY ${en.date}` : 'GHI CHÚ CŨ'}</span>
              <span className="flex-1 h-px bg-slate-200" />
            </div>
          )}
          <div className="relative pl-4 pb-3">
            <span className="absolute left-0 top-1.5 w-2 h-2 rounded-full bg-teal-400" />
            <span className="absolute left-[3.5px] top-4 bottom-0 w-px bg-slate-100" />
            <div className="e-subtle px-3 py-2.5">
              {(en.time || (deletable && en.header)) && (
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold text-slate-400 tabular-nums">{en.time}</span>
                  {deletable && en.header && (
                    <button type="button" aria-label="Xoá mốc nhật ký" title="Xoá mốc nhật ký"
                      onClick={() => setDelNote({ kind, header: en.header, preview: [en.date, en.time].filter(Boolean).join(' ') + (en.texts[0] ? ` — ${en.texts[0].slice(0, 80)}` : en.imgs.length ? ` — ${en.imgs.length} ảnh` : '') })}
                      className="w-8 h-8 -my-1 -mr-1 rounded-lg grid place-items-center text-slate-300 hover:text-danger-600 hover:bg-danger-50 active:scale-95 transition">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
              {en.texts.map((t, j) => <div key={j} className="text-[13px] text-slate-700 leading-relaxed">{t}</div>)}
              {en.imgs.length > 0 && (
                <div className={`grid gap-1.5 mt-2 ${en.imgs.length === 1 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {en.imgs.map((url, j) => (!R2_PUBLIC_URL || !url.startsWith(R2_PUBLIC_URL))
                    ? <a key={j} href={url} target="_blank" rel="noreferrer noopener" className="text-xs text-slate-400 underline">[ảnh ngoài]</a>
                    : <button key={j} type="button" onClick={() => setViewImage(url)} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 shadow-sm hover:opacity-90 active:scale-95 transition">
                        <img src={url} alt="" loading="lazy" className="w-full h-full object-cover" />
                      </button>)}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    });
  };

  // ===== TRANG CHĂM SÓC RIÊNG (full-page) =====
  if (careApp) {
    const st = form.post_op_status;
    const addNurses = (careApp.additional_hau_phau_ids || []).map(id => nurses.find(n => n.id === id)?.full_name || id);
    const ms = buildMilestones(careApp);
    const metrics = computeMetrics(careApp, ms, satByAppt[careApp.id]);
    const rk = RISK_STYLE[metrics.risk];
    const surgStr = careApp.surgery_date ? new Date(careApp.surgery_date).toLocaleDateString('vi-VN') : '—';
    const nextRecheckM = ms.find(m => !m.done && m.date && startOfDay(m.date) >= startOfDay(new Date())) || ms.find(m => !m.done);
    const nurseName = (id) => nurses.find(n => n.id === id)?.full_name || null;
    const PhoneLine = phoneEdit ? (
      <div className="flex items-center gap-1.5 mt-1">
        <Phone className="w-4 h-4 text-slate-400 shrink-0" />
        <input value={phoneVal} onChange={e => setPhoneVal(e.target.value)} inputMode="tel" autoFocus placeholder="Nhập số điện thoại"
          className="e-input h-8 w-40 text-[13px] rounded-lg" />
        <button type="button" onClick={savePhone} disabled={savingPhone} className="e-btn e-btn-primary h-8 px-3 text-[12px] rounded-lg">{savingPhone ? '...' : 'Lưu'}</button>
        <button type="button" onClick={() => setPhoneEdit(false)} className="e-btn e-btn-ghost h-8 px-2 text-[12px] text-slate-500 rounded-lg">Huỷ</button>
      </div>
    ) : (
      <div className="text-[13px] text-slate-500 flex items-center gap-1.5 mt-1">
        <Phone className="w-4 h-4 shrink-0" />
        {careApp.phone ? <a href={`tel:${careApp.phone}`} className="text-teal-700 font-semibold tabular-nums">{careApp.phone}</a> : <span className="text-slate-400 italic">Chưa có SĐT</span>}
        <button type="button" onClick={() => { setPhoneVal(careApp.phone || ''); setPhoneEdit(true); }} className="text-[12px] font-semibold text-teal-700 hover:underline ml-1">{careApp.phone ? 'Sửa' : '+ Thêm'}</button>
      </div>
    );
    const actionBtns = (
      <>
        {canSeeAll && (
          <button type="button" onClick={() => { setAssignForm({ id: careApp.id, additional_hau_phau_ids: careApp.additional_hau_phau_ids || [] }); setSelectedNurseId(''); setShowAssignModal(true); }}
            className="e-btn e-btn-secondary e-btn-sm w-full">
            <UserPlus className="w-4 h-4" /> Phân công điều dưỡng
          </button>
        )}
        {/* Bán sản phẩm trong lúc chăm khách: điều dưỡng (Hậu phẫu) / CSKH */}
        <ProductSaleButton phone={careApp.phone} customerName={careApp.customer_name} appointmentId={careApp.id} stage={isCskhTab ? 'cskh' : 'hau_phau'} className="w-full justify-center" />
        <MediaCustomerButton appointment={careApp} me={profile}
          canAdd={['media', 'dieu_duong', 'cskh', 'marketing', 'admin'].some(r => [profile?.role, profile?.role_2].includes(r))} />
        {(isAdmin || isCskh) && (
          <button type="button" onClick={() => createReview(careApp)} disabled={creatingReview}
            className="e-btn e-btn-primary e-btn-sm w-full">
            {creatingReview ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />} Tạo phiếu đánh giá
          </button>
        )}
      </>
    );
    return (
      <form onSubmit={handleSave} className="space-y-4 pb-36">
        {/* Thanh quay lại — mobile */}
        <div className="lg:hidden flex items-center gap-3">
          <button type="button" onClick={() => setCareApp(null)} className="e-icon-btn shrink-0"><ChevronLeft className="w-5 h-5" /></button>
          <div className="min-w-0">
            <CustomerName phone={careApp.phone} name={careApp.customer_name} className="block text-[15px] font-semibold text-slate-900 truncate" />
            <div className="inline-flex items-center gap-1.5 text-[12px] text-slate-500"><span className="w-1.5 h-1.5 rounded-full bg-teal-500" /> {careApp.post_op_status || 'Đang theo dõi'}</div>
          </div>
        </div>

        {/* Back desktop */}
        <button type="button" onClick={() => setCareApp(null)} className="hidden lg:inline-flex e-btn e-btn-ghost e-btn-sm -ml-2">
          <ChevronLeft className="w-4 h-4" /> Quay lại danh sách
        </button>

        {/* Thẻ thông tin khách */}
        <div className="e-card e-card-pad">
          <div className="flex items-start gap-4 flex-wrap">
            <span className="e-avatar w-16 h-16 text-xl">{initialsOf(careApp.customer_name)}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[20px] font-bold text-slate-900 leading-tight"><CustomerName phone={careApp.phone} name={careApp.customer_name} /></h2>
                <span className={`e-badge border ${STATUS_STYLE[careApp.post_op_status || 'Đang theo dõi']}`}>{careApp.post_op_status || 'Đang theo dõi'}</span>
                {careApp.cskh_status && <span className={`e-badge border ${CSKH_STATUS_STYLE[careApp.cskh_status] || 'bg-slate-100 text-slate-600 border-slate-200'}`}>CSKH: {careApp.cskh_status}</span>}
              </div>
              {PhoneLine}
              <Customer360Button phone={careApp.phone} name={careApp.customer_name} className="mt-1.5 -ml-2.5" />
              <div className="e-subtle grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 mt-3 px-4 py-3">
                <div className="min-w-0"><div className="e-kv-label">Dịch vụ</div><div className="e-kv-value">{careApp.service || '—'}</div></div>
                <div className="min-w-0"><div className="e-kv-label">Ngày phẫu thuật</div><div className="e-kv-value tabular-nums">{surgStr}</div></div>
                <div className="min-w-0"><div className="e-kv-label">Điều dưỡng phụ trách</div><div className="e-kv-value truncate">{careApp.hau_phau?.full_name || '—'}{addNurses.length > 0 && <span className="text-slate-400"> +{addNurses.length}</span>}</div></div>
              </div>
            </div>
            <div className="hidden lg:flex flex-col gap-2 shrink-0 w-52">{actionBtns}</div>
          </div>
        </div>

        {/* Chỉ số — desktop */}
        <div className="hidden lg:grid grid-cols-5 gap-4">
          <div className="e-card p-4 flex flex-col items-center justify-center">
            <div className="relative w-24 h-24">
              <svg viewBox="0 0 36 36" className="w-24 h-24 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="#E2F6F5" strokeWidth="4" />
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="#12A4A5" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${metrics.progress * 0.974} 100`} />
              </svg>
              <div className="absolute inset-0 grid place-items-center"><span className="text-[20px] font-bold text-teal-700 tabular-nums">{metrics.progress}%</span></div>
            </div>
            <div className="e-metric-label mt-1">Tiến độ hồi phục</div>
          </div>
          <div className="e-card p-4 min-w-0">
            <div className="flex items-center gap-2.5"><span className="w-10 h-10 rounded-full bg-lavender-50 text-lavender-600 grid place-items-center shrink-0"><CalendarClock className="w-5 h-5" /></span><span className="e-metric-label !whitespace-normal leading-tight">Tái khám tiếp theo</span></div>
            <div className="e-metric-value mt-3">{careApp.next_recheck_at ? new Date(careApp.next_recheck_at).toLocaleDateString('vi-VN') : (nextRecheckM?.date ? nextRecheckM.date.toLocaleDateString('vi-VN') : '—')}</div>
            <div className="e-metric-hint mt-0.5">{careApp.next_recheck_at ? new Date(careApp.next_recheck_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : (nextRecheckM?.label || '')}</div>
          </div>
          <div className="e-card p-4 min-w-0">
            <div className="flex items-center gap-2.5"><span className="w-10 h-10 rounded-full bg-success-50 text-success-600 grid place-items-center shrink-0"><ShieldCheck className="w-5 h-5" /></span><span className="e-metric-label !whitespace-normal leading-tight">Hoàn thành chăm sóc</span></div>
            <div className="e-metric-value mt-3">{metrics.careScore}<span className="text-[13px] text-slate-400 font-semibold">/100</span></div>
            <div className="text-[12px] text-success-600 mt-0.5 font-semibold">{metrics.careScore >= 80 ? 'Tốt' : metrics.careScore >= 50 ? 'Khá' : 'Cần cải thiện'}</div>
          </div>
          <div className="e-card p-4 min-w-0">
            <div className="flex items-center gap-2.5"><span className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${rk.bg} ${rk.c}`}><AlertTriangle className="w-5 h-5" /></span><span className="e-metric-label !whitespace-normal leading-tight">Nguy cơ biến chứng</span></div>
            <div className={`e-metric-value mt-3 ${rk.c}`}>{metrics.risk}</div>
            <div className="h-1.5 rounded-full bg-slate-100 mt-2.5 overflow-hidden"><div className="h-full rounded-full" style={{ width: metrics.risk === 'Cao' ? '100%' : metrics.risk === 'Trung bình' ? '55%' : '20%', backgroundColor: rk.ring }} /></div>
          </div>
          <div className="e-card p-4 min-w-0">
            <div className="flex items-center gap-2.5"><span className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 grid place-items-center shrink-0"><Heart className="w-5 h-5" /></span><span className="e-metric-label !whitespace-normal leading-tight">Mức độ hài lòng</span></div>
            <div className="e-metric-value mt-3">{metrics.satisfaction != null ? metrics.satisfaction.toFixed(1) : '—'}<span className="text-[13px] text-slate-400 font-semibold">/5</span></div>
            <div className="e-metric-hint mt-0.5">{metrics.satisfaction != null ? (metrics.satisfaction >= 4 ? 'Rất hài lòng' : metrics.satisfaction >= 3 ? 'Bình thường' : 'Chưa hài lòng') : 'Chưa đánh giá'}</div>
          </div>
        </div>

        {/* Chỉ số — mobile (3 chip) */}
        <div className="lg:hidden grid grid-cols-3 gap-2">
          <div className="e-card p-3 text-center">
            <div className="text-[20px] font-bold text-teal-700 tabular-nums">{metrics.progress}%</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Hồi phục</div>
          </div>
          <div className={`e-card p-3 text-center ${rk.bg} border-transparent`}>
            <div className={`text-[16px] font-bold ${rk.c} flex items-center justify-center gap-1 h-[30px]`}><AlertTriangle className="w-4 h-4" /> {metrics.risk}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Rủi ro</div>
          </div>
          <div className="e-card p-3 text-center">
            <div className="text-[20px] font-bold text-slate-900 tabular-nums">{metrics.satisfaction != null ? metrics.satisfaction.toFixed(1) : '—'}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Hài lòng</div>
          </div>
        </div>

        {/* (5) BÀN GIAO ĐIỀU DƯỠNG -> CSKH */}
        <HandoverCard app={careApp} ms={ms} profile={profile} nurses={nurses}
          onDone={(patch) => { setCareApp(prev => prev ? { ...prev, ...patch } : prev); loadData(); }} />

        {/* Hành động — mobile (3 thẻ) */}
        <div className="lg:hidden grid grid-cols-1 gap-2">{actionBtns}</div>

        {/* Hành trình hồi phục + Cập nhật chăm sóc */}
        <div className="grid lg:grid-cols-2 gap-4">
          {/* Hành trình hồi phục (mốc) */}
          <div className="e-card e-card-pad">
            <div className="e-card-header"><h3 className="e-card-title flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 grid place-items-center shrink-0"><Activity className="w-4 h-4" /></span> Hành trình hồi phục</h3>
              <span className="text-[11.5px] text-slate-400">{careApp.care_plan_version || (templateFor(careApp) ? `${templateFor(careApp).name} v${templateFor(careApp).version} · BS đã duyệt` : 'Mẫu mặc định · chưa duyệt')}</span></div>
            <div>
              {ms.map((m, i) => {
                const done = m.status === 'done';
                const overdue = m.status === 'overdue';
                const active = m.status === 'active' || overdue;
                return (
                  <div key={m.key} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span className={`w-8 h-8 rounded-full grid place-items-center shrink-0 ${done ? 'bg-success-500 text-white' : overdue ? 'bg-danger-50 text-danger-600 ring-2 ring-danger-400' : active ? 'bg-teal-50 text-teal-700 ring-2 ring-teal-400' : 'bg-slate-100 text-slate-400'}`}>
                        {done ? <Check className="w-4 h-4" /> : <span className="text-[11px] font-bold">{i === 0 ? 'PT' : m.off}</span>}
                      </span>
                      {i < ms.length - 1 && <span className={`w-0.5 flex-1 my-1 ${done ? 'bg-success-300' : 'bg-slate-200'}`} />}
                    </div>
                    <button type="button" onClick={() => canEditHauPhau && setMilestoneEdit(m)} className={`text-left flex-1 mb-3 rounded-xl px-3 py-2 transition ${overdue ? 'bg-danger-50 border border-danger-200' : active ? 'bg-teal-50 border border-teal-200' : done ? 'bg-success-50/50' : 'hover:bg-slate-50'} ${canEditHauPhau ? 'cursor-pointer' : 'cursor-default'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 text-[14px]">{m.label}</span>
                        <span className={`e-badge e-badge-sm shrink-0 ${done ? 'e-tone-success' : overdue ? 'e-tone-danger' : active ? 'e-tone-warning' : 'e-tone-neutral'}`}>{done ? '✓ Hoàn thành' : overdue ? `Quá hạn ${m.overdueDays} ngày` : active ? 'Đến hạn hôm nay' : 'Chưa tới'}</span>
                      </div>
                      <div className="text-[12px] text-slate-400 mt-0.5 tabular-nums">{m.date ? m.date.toLocaleDateString('vi-VN') : '—'}</div>
                      <div className="text-[12.5px] text-slate-500 mt-0.5">{m.note || m.desc}</div>
                      {m.nurse_id && <div className="text-[12px] font-semibold text-teal-700 mt-1.5 inline-flex items-center gap-1.5"><span className="e-avatar w-5 h-5 text-[9px]">{initialsOf(nurseName(m.nurse_id))}</span> {nurseName(m.nurse_id) || '—'}</div>}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Cập nhật chăm sóc hậu phẫu */}
          {canEditHauPhau ? (
          <div className="e-card e-card-pad space-y-4">
            <div className="e-card-header !mb-0"><h3 className="e-card-title flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 grid place-items-center shrink-0"><ClipboardList className="w-4 h-4" /></span> Cập nhật chăm sóc hậu phẫu</h3></div>
            <div>
              <label className="e-label">Trạng thái hiện tại</label>
              <div className="flex flex-wrap gap-2">
                {TABS.filter(t => t.id !== 'all').map(t => (
                  <button key={t.id} type="button" onClick={() => setForm({ ...form, post_op_status: t.id })}
                    className={`e-chip h-8 ${st === t.id ? STATUS_STYLE[t.id] + ' font-semibold ring-2 ring-offset-1 ring-teal-300' : ''}`}>{t.label}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="e-label">Thẻ chăm sóc nhanh</label>
              <div className="flex flex-wrap gap-2">
                {QUICK_NOTES.map(q => (
                  <button key={q} type="button" onClick={() => addQuickNote(q)} className="e-chip h-8 text-[12.5px]">+ {q}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="e-label">Dấu hiệu cần lưu ý</label>
              <div className="flex flex-wrap gap-2">
                {WARNING_SIGNS.map(w => {
                  const on = form.warning_signs.includes(w);
                  return <button key={w} type="button" onClick={() => toggleWarning(w)} className={`e-chip h-8 text-[12.5px] ${on ? '!bg-danger-500 !text-white !border-danger-500' : '!text-danger-600 !border-danger-100 hover:!bg-danger-50'}`}><AlertTriangle className="w-3 h-3" /> {w}</button>;
                })}
              </div>
            </div>
            {/* Lịch tái khám — thẻ riêng, KHÔNG chen giữa ghi chú và khay ảnh */}
            <div className="e-subtle p-3.5 overflow-hidden">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-full bg-lavender-50 text-lavender-600 grid place-items-center shrink-0"><CalendarClock className="w-4.5 h-4.5" style={{ width: 18, height: 18 }} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-slate-800 leading-tight">Lịch tái khám tiếp theo</div>
                  <div className="text-[12px] text-slate-400">Chọn ngày giờ → tự tạo lịch ở mục Tái khám. Bỏ trống nếu chưa hẹn</div>
                </div>
                {form.next_recheck && <button type="button" onClick={() => setForm({ ...form, next_recheck: '' })} className="shrink-0 w-7 h-7 grid place-items-center rounded-full text-slate-400 hover:bg-white hover:text-danger-600"><X className="w-4 h-4" /></button>}
              </div>
              <input type="datetime-local" value={form.next_recheck} onChange={e => setForm({ ...form, next_recheck: e.target.value })} style={{ maxWidth: '100%' }} className="e-input mt-2.5 block min-w-0 appearance-none box-border" />
              {form.next_recheck && form.next_recheck !== recheckToInput(careApp.next_recheck_at) && (
                <div className="mt-2 text-[12px] font-medium text-lavender-700">Khi bấm Lưu: lịch tái khám {form.next_recheck.slice(0, 10).split('-').reverse().join('/')} lúc {form.next_recheck.slice(11, 16)} sẽ lên mục Lịch hẹn → Tái khám.</div>
              )}
              {st === 'Tái khám' && !form.next_recheck && (
                <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-slate-200">
                  <div className="min-w-0"><label className="e-label">Ngày tái khám (tạo lịch)</label><input type="date" value={form.recheck_date} onChange={e => setForm({ ...form, recheck_date: e.target.value })} style={{ maxWidth: '100%' }} className="e-input block min-w-0 appearance-none box-border" /></div>
                  <div className="min-w-0"><label className="e-label">Giờ hẹn</label><input type="time" value={form.recheck_time} onChange={e => setForm({ ...form, recheck_time: e.target.value })} style={{ maxWidth: '100%' }} className="e-input block min-w-0 appearance-none box-border" /></div>
                </div>
              )}
            </div>
            {/* Ghi chú + khay ảnh + nút: liền một mạch */}
            <div>
              <label className="e-label">Ghi chú cập nhật</label>
              <textarea rows={3} value={form.post_op_notes} onChange={e => setForm({ ...form, post_op_notes: e.target.value })} className="e-textarea resize-none" placeholder="Gõ ghi chú hoặc chạm thẻ nhanh phía trên..." />
            </div>
            <PendingStrip imgs={pendingImgs} onRemove={(i) => setPendingImgs(l => l.filter((_, j) => j !== i))} />
            <div className="flex items-center justify-between gap-2 pt-1">
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploadingImage} className="e-btn e-btn-secondary e-btn-sm">
                {uploadingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />} Thêm ảnh{pendingImgs.length > 0 ? ` (${pendingImgs.length})` : ''}
              </button>
              <input type="file" accept="image/*" multiple className="hidden" ref={fileInputRef} onChange={handleImageUpload} />
              <button type="submit" disabled={saving} className="e-btn e-btn-primary">{saving ? 'Đang lưu...' : 'Lưu cập nhật'}</button>
            </div>
          </div>
          ) : (
            <div className="e-card e-card-pad text-[13px] text-slate-400 grid place-items-center min-h-[120px]">Bạn chỉ có quyền xem hồ sơ hậu phẫu.</div>
          )}
        </div>

        {/* Nhật ký chăm sóc hậu phẫu (thread) */}
        <div className="e-card e-card-pad">
          <div className="e-card-header">
            <h3 className="e-card-title flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 grid place-items-center shrink-0"><MessageCircle className="w-4 h-4" /></span> Nhật ký chăm sóc hậu phẫu</h3>
            <button type="button" onClick={() => setShowHauPhauLog(v => !v)} className="e-btn e-btn-ghost e-btn-sm shrink-0">
              {showHauPhauLog ? <><ChevronUp className="w-3.5 h-3.5" /> Ẩn</> : <><ChevronDown className="w-3.5 h-3.5" /> Hiện</>}
            </button>
          </div>
          {showHauPhauLog && (
            <div className="text-sm text-slate-700 max-h-[40vh] overflow-y-auto pr-1">
              {careApp.post_op_notes ? renderNotes(careApp.post_op_notes, { deletable: canEditHauPhau }) : <div className="text-slate-400 text-center py-6 text-[13px]">Chưa có ghi chú nào</div>}
            </div>
          )}
        </div>
        <ConfirmDialog open={!!delNote} danger busy={deletingNote}
          title="Xoá mốc nhật ký này?"
          description={<>Mốc <b className="text-slate-700">{delNote?.preview}</b> (kể cả ảnh đính kèm) sẽ bị xoá khỏi {delNote?.kind === 'cskh' ? 'nhật ký CSKH' : 'nhật ký chăm sóc hậu phẫu'}. Lần xoá được ghi lại trong Nhật ký hoạt động.</>}
          confirmLabel="Xoá mốc" onClose={() => !deletingNote && setDelNote(null)} onConfirm={deleteCareNote} />

        {/* Nhật ký CSKH — chỉ hiện ở chế độ CSKH (Hậu phẫu không cần) */}
        {isCskhTab && (
        <div className="e-card e-card-pad">
          <div className="e-card-header"><h3 className="e-card-title flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-lavender-50 text-lavender-600 grid place-items-center shrink-0"><MessageCircle className="w-4 h-4" /></span> Nhật ký CSKH</h3></div>
          <div className="text-sm text-slate-700 max-h-[40vh] overflow-y-auto pr-1">
            {careApp.cskh_notes ? renderNotes(careApp.cskh_notes, { deletable: canEditCskh, kind: 'cskh' }) : <div className="text-slate-400 text-center py-6 text-[13px]">Chưa có ghi chú CSKH nào</div>}
          </div>
        </div>
        )}

        {/* Thêm mốc CSKH — chỉ chế độ CSKH + có quyền */}
        {isCskhTab && canEditCskh && (
        <div className="e-card e-card-pad space-y-4">
          <div className="e-card-header !mb-0"><h3 className="e-card-title">Thêm mốc CSKH</h3></div>
          <div>
            <label className="e-label">Phân loại khách hàng</label>
            <div className="flex flex-wrap gap-2">
              {CSKH_TABS.filter(t => t.id !== 'all').map(t => (
                <button key={t.id} type="button" onClick={() => setCskhForm({ ...cskhForm, cskh_status: t.id })}
                  className={`e-chip h-8 ${cskhForm.cskh_status === t.id ? CSKH_STATUS_STYLE[t.id] + ' font-semibold ring-2 ring-offset-1 ring-teal-300' : ''}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {CSKH_QUICK_NOTES.map(q => (
              <button key={q} type="button" onClick={() => addCskhQuickNote(q)}
                className="e-chip h-8 text-[12.5px]">
                + {q}
              </button>
            ))}
          </div>
          <textarea rows={3} value={cskhForm.cskh_notes} onChange={e => setCskhForm({ ...cskhForm, cskh_notes: e.target.value })} className="e-textarea resize-none" placeholder="Ghi chú chăm sóc CSKH, phản hồi của khách…" />
          <PendingStrip imgs={pendingCskhImgs} onRemove={(i) => setPendingCskhImgs(l => l.filter((_, j) => j !== i))} />
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => cskhFileRef.current?.click()} disabled={uploadingCskhImage} className="e-btn e-btn-secondary e-btn-sm">
              {uploadingCskhImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />} Thêm ảnh{pendingCskhImgs.length > 0 ? ` (${pendingCskhImgs.length})` : ''}
            </button>
            <input type="file" accept="image/*" multiple className="hidden" ref={cskhFileRef} onChange={handleCskhImageUpload} />
            <button type="button" onClick={handleSaveCskh} disabled={savingCskh} className="e-btn e-btn-primary">{savingCskh ? 'Đang lưu...' : 'Lưu mốc CSKH'}</button>
          </div>
        </div>
        )}

        {/* Modal phân công + xem ảnh dùng chung (render dưới) */}
        {showAssignModal && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
            <div className="e-modal max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="e-modal-header items-center">
                <h3 className="e-modal-title">Phân công thêm Điều dưỡng</h3>
                <button type="button" onClick={() => setShowAssignModal(false)} className="e-icon-btn w-8 h-8 border-transparent shrink-0"><X className="w-4 h-4" /></button>
              </div>
              <div className="e-modal-body">
                <label className="e-label">Chọn nhân sự Điều dưỡng</label>
                <select value={selectedNurseId} onChange={e => setSelectedNurseId(e.target.value)} className="e-input">
                  <option value="">-- Chọn Điều dưỡng --</option>
                  {nurseOptions(nurses).filter(n => !assignForm.additional_hau_phau_ids.includes(n.id)).map(n => (
                    <option key={n.id} value={n.id}>{n.full_name}</option>
                  ))}
                </select>
              </div>
              <div className="e-modal-footer">
                <button type="button" onClick={handleAssignMoreSubmit} disabled={saving} className="e-btn e-btn-primary">{saving ? 'Đang lưu...' : 'Lưu phân công'}</button>
              </div>
            </div>
          </div>
        )}
        {viewImage && (
          <div className="fixed inset-0 bg-black/85 z-[95] flex items-center justify-center p-4" onClick={() => setViewImage(null)}>
            <button onClick={() => setViewImage(null)} className="fixed top-4 right-4 z-10 w-11 h-11 grid place-items-center rounded-full bg-white/15 text-white hover:bg-white/30 backdrop-blur"><X className="w-6 h-6" /></button>
            <img src={viewImage} alt="" className="max-w-full max-h-[85vh] rounded-2xl object-contain" />
            <div className="fixed bottom-6 left-1/2 -translate-x-1/2 text-white/50 text-[12px]">Chạm để đóng</div>
          </div>
        )}
        {reviewModal && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4" onClick={() => setReviewModal(null)}>
            <div className="e-modal max-w-sm overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="bg-teal-50 px-6 pt-6 pb-8 text-center relative">
                <button type="button" onClick={() => setReviewModal(null)} className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-white"><X className="w-4 h-4" /></button>
                <div className="w-12 h-12 rounded-full bg-white text-teal-700 grid place-items-center mx-auto mb-2 shadow-soft"><Star className="w-6 h-6" /></div>
                <h3 className="e-modal-title">Phiếu đánh giá dịch vụ</h3>
                <p className="text-slate-500 text-[13px] mt-0.5">{reviewModal.app.customer_name}</p>
              </div>
              <div className="px-6 -mt-5">
                <div className="e-card p-4 flex flex-col items-center">
                  <img src={reviewModal.dataUrl} alt="QR đánh giá" className="w-56 h-56" />
                  <p className="text-xs text-slate-400 mt-2 text-center">Cho khách quét mã QR để đánh giá dịch vụ</p>
                </div>
              </div>
              <div className="p-6 pt-4 space-y-2">
                <div className="e-subtle flex items-center gap-2 px-3 py-2">
                  <span className="text-xs text-slate-500 truncate flex-1">{reviewModal.url}</span>
                  <button type="button" onClick={copyReviewLink} className="shrink-0 text-teal-700 hover:text-teal-800"><Copy className="w-4 h-4" /></button>
                </div>
                <button type="button" onClick={downloadReview} className="e-btn e-btn-primary e-btn-block">
                  <Download className="w-4 h-4" /> Tải phiếu đánh giá (gửi khách)
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={copyReviewLink} className="e-btn e-btn-secondary e-btn-sm"><Copy className="w-4 h-4" /> Sao chép</button>
                  <button type="button" onClick={shareReview} className="e-btn e-btn-secondary e-btn-sm"><Share2 className="w-4 h-4" /> Chia sẻ</button>
                  <button type="button" onClick={printReview} className="e-btn e-btn-secondary e-btn-sm"><Printer className="w-4 h-4" /> In</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sửa 1 mốc hồi phục */}
        {milestoneEdit && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setMilestoneEdit(null)}>
            <div className="e-modal max-w-sm overflow-hidden rounded-b-none sm:rounded-b-2xl" onClick={e => e.stopPropagation()}>
              <div className="e-modal-header items-center">
                <div>
                  <h3 className="e-modal-title">{milestoneEdit.label}</h3>
                  <p className="text-[12px] text-slate-400 mt-0.5">{milestoneEdit.date ? milestoneEdit.date.toLocaleDateString('vi-VN') : ''} · {milestoneEdit.desc}</p>
                </div>
                <button type="button" onClick={() => setMilestoneEdit(null)} className="e-icon-btn w-8 h-8 border-transparent shrink-0"><X className="w-4 h-4" /></button>
              </div>
              <div className="e-modal-body space-y-4">
                <div>
                  <label className="e-label">Điều dưỡng phụ trách mốc</label>
                  <select value={milestoneEdit.nurse_id || ''} onChange={e => setMilestoneEdit(m => ({ ...m, nurse_id: e.target.value || null }))} className="e-input">
                    <option value="">— Chọn điều dưỡng —</option>
                    {nurseOptions(nurses, milestoneEdit.nurse_id).map(n => <option key={n.id} value={n.id}>{n.full_name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="e-label">Ghi chú mốc</label>
                  <textarea rows={3} value={milestoneEdit.note || ''} onChange={e => setMilestoneEdit(m => ({ ...m, note: e.target.value }))} className="e-textarea resize-none" placeholder="Ví dụ: Đã cắt chỉ, vết mổ khô…" />
                </div>
              </div>
              <div className="e-modal-footer">
                <button type="button" onClick={() => saveMilestone(milestoneEdit.key, { done: !milestoneEdit.done, nurse_id: milestoneEdit.nurse_id || null, note: milestoneEdit.note || '' })} disabled={savingMilestone}
                  className={`e-btn flex-1 ${milestoneEdit.done ? 'e-btn-secondary' : 'e-btn-primary'}`}>
                  {savingMilestone ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} {milestoneEdit.done ? 'Bỏ hoàn thành' : 'Đánh dấu hoàn thành'}
                </button>
                <button type="button" onClick={() => saveMilestone(milestoneEdit.key, { done: milestoneEdit.done, nurse_id: milestoneEdit.nurse_id || null, note: milestoneEdit.note || '' })} disabled={savingMilestone}
                  className={`e-btn ${milestoneEdit.done ? 'e-btn-primary' : 'e-btn-secondary'}`}>Lưu</button>
              </div>
            </div>
          </div>
        )}
      </form>
    );
  }

  // ---- Số liệu tổng quan cho danh sách ----
  const nowTs = new Date();
  const riskOf = (c) => {
    const s = Array.isArray(c.warning_signs) ? c.warning_signs.length : 0;
    if (c.post_op_status === 'Có biến chứng' || s >= 3) return 'Cao';
    if (s >= 1) return 'Trung bình';
    return 'Thấp';
  };
  const isToday = (d) => d && startOfDay(d).getTime() === startOfDay(nowTs).getTime();
  const listStats = (() => {
    const arr = mainTabCustomers;
    const msOver = isCskhTab ? 0 : arr.filter(c => overdueOf(c).length).length;
    const waitHand = allCustomers.filter(c => !inCskh(c) && !c.handover_status && handoverDue(c)).length;
    const waitCskh = allCustomers.filter(c => c.handover_status === 'cho_nhan').length;
    const need = arr.filter(c => c.next_recheck_at && isToday(new Date(c.next_recheck_at))).length;
    const overdue = arr.filter(c => c.next_recheck_at && new Date(c.next_recheck_at) < nowTs && c.post_op_status !== 'Đã ổn định').length;
    const stable = arr.filter(c => c.post_op_status === 'Đã ổn định').length;
    const following = arr.filter(c => (c.post_op_status || 'Đang theo dõi') === 'Đang theo dõi').length;
    const recheck = arr.filter(c => c.post_op_status === 'Tái khám').length;
    const complication = arr.filter(c => c.post_op_status === 'Có biến chứng').length;
    const sats = arr.map(c => satByAppt[c.id]).filter(v => v != null);
    const satScore = sats.length ? Math.round((sats.reduce((s, v) => s + v, 0) / sats.length) / 5 * 100) : null;
    return { total: arr.length, need, overdue, stable, following, recheck, complication, satScore, msOver, waitHand, waitCskh };
  })();
  const fmtCountdown = (dt) => {
    const diff = new Date(dt) - nowTs;
    if (diff < 0) { const d = Math.max(1, Math.ceil(-diff / 86400000)); return { txt: `Quá hạn ${d} ngày`, over: true }; }
    const h = Math.floor(diff / 3600000);
    if (h < 24) return { txt: `Hẹn trong ${Math.max(1, h)}h`, over: false, soon: true };
    return { txt: `${Math.round(h / 24)} ngày nữa`, over: false };
  };
  const priority = mainTabCustomers
    .map(c => {
      const t = c.next_recheck_at ? new Date(c.next_recheck_at) : null;
      const cd = t ? fmtCountdown(t) : null;
      const risk = riskOf(c);
      const urgent = risk === 'Cao' || (cd && (cd.over || cd.soon)) || (t && (t - nowTs) < 3 * 86400000) || overdueOf(c).length > 0 || c.handover_status === 'cho_nhan';
      return { c, t, cd, risk, urgent };
    })
    .filter(p => p.urgent)
    .sort((a, b) => {
      const rank = (p) => (p.cd?.over ? 0 : p.risk === 'Cao' ? 1 : 2);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return (a.t ? a.t.getTime() : Infinity) - (b.t ? b.t.getTime() : Infinity);
    })
    .slice(0, 8);
  const lastNoteOf = (c) => {
    const src = isCskhTab ? c.cskh_notes : c.post_op_notes;
    if (!src) return null;
    const lines = src.split('\n').filter(l => /^\[\d/.test(l.trim()));
    const m = lines.length ? lines[lines.length - 1].match(/^\[(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}:\d{2})/) : null;
    return m ? `${m[1]} ${m[2]}` : null;
  };
  const StatCard = ({ icon: Icon, label, value, sub, tone, bar }) => (
    <div className="e-metric">
      <span className={`e-metric-icon ${tone}`}><Icon className="w-5 h-5" /></span>
      <div className="min-w-0">
        <div className="e-metric-label">{label}</div>
        <div className="e-metric-value">{value}</div>
        {sub && <div className="e-metric-hint">{sub}</div>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 w-full">
      {/* ======= Đầu màn: tiêu đề khu vực + mô tả + Import ======= */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] lg:text-[18px] font-[650] text-slate-900 leading-snug flex items-center gap-2 flex-wrap">
            {mainTab === 'cskh' ? 'Chăm sóc khách hàng' : 'Chăm sóc Hậu phẫu'}
            <span className="e-badge e-badge-sm e-tone-brand hidden sm:inline-flex"><ShieldCheck className="w-3 h-3" /> Trung tâm chăm sóc sau phẫu thuật</span>
          </h2>
          <p className="e-page-desc mt-0.5">Theo dõi &amp; chăm sóc khách sau phẫu thuật để đảm bảo phục hồi tốt và trải nghiệm hài lòng.</p>
        </div>
        {canSeeAll && (
          <button onClick={() => { setImportPreview(null); setShowImportModal(true); }} className="lg:hidden e-btn e-btn-primary w-10 px-0 shrink-0" title="Import"><Plus className="w-5 h-5" /></button>
        )}
        {canSeeAll && (
          <button onClick={() => { setImportPreview(null); setShowImportModal(true); }} className="hidden lg:inline-flex e-btn e-btn-primary shrink-0">
            <Upload className="w-4 h-4" /> Import
          </button>
        )}
      </div>

      {/* ======= Tab khu vực: Hậu phẫu | CSKH ======= */}
      <div className="lg:hidden e-tabs">
        {[
          { id: 'hau_phau', label: 'Hậu phẫu', icon: Users, sub: hauPhauCount },
          { id: 'cskh', label: 'CSKH', icon: Headset, sub: cskhCount },
        ].map(t => {
          const on = mainTab === t.id;
          return (
            <button key={t.id} onClick={() => { setMainTab(t.id); setActiveTab('all'); }}
              className={`e-tab flex-1 justify-center ${on ? 'e-tab-active' : ''}`}>
              <t.icon className="w-4 h-4" /> {t.label}
              <span className="e-tab-count tabular-nums">{t.sub}</span>
            </button>
          );
        })}
      </div>
      <div className="hidden lg:flex e-tabs">
        {[
          { id: 'hau_phau', label: 'Hậu phẫu', sub: `Điều dưỡng · ${hauPhauCount}` },
          { id: 'cskh', label: 'CSKH', sub: `Đã bàn giao · ${cskhCount}` },
        ].map(t => (
          <button key={t.id} onClick={() => { setMainTab(t.id); setActiveTab('all'); }}
            className={`e-tab gap-2 ${mainTab === t.id ? 'e-tab-active' : ''}`}>
            <div>{t.label}</div>
            <div className="e-tab-count tabular-nums">{t.sub}</div>
          </button>
        ))}
      </div>

      {/* Thẻ chỉ số — MOBILE (5 ô gọn) */}
      {!isCskhTab && (
        <div className="lg:hidden e-card px-1.5 py-3 grid grid-cols-5 divide-x divide-slate-100">
          {[
            { icon: Users, label: 'Tổng ca', value: listStats.total, color: 'text-teal-600' },
            { icon: Activity, label: 'Theo dõi', value: listStats.following, color: 'text-warning-500' },
            { icon: CalendarClock, label: 'Tái khám', value: listStats.recheck, color: 'text-lavender-500' },
            { icon: ShieldCheck, label: 'Ổn định', value: listStats.stable, color: 'text-success-500' },
            { icon: AlertTriangle, label: 'Biến chứng', value: listStats.complication, color: 'text-danger-500' },
          ].map((s, i) => (
            <div key={i} className="flex flex-col items-center px-1">
              <s.icon className={`w-4 h-4 ${s.color}`} />
              <div className="text-[18px] font-bold text-slate-900 mt-1 tabular-nums leading-none">{s.value}</div>
              <div className="text-[11px] text-slate-500 mt-1 text-center leading-tight">{s.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Thẻ chỉ số — DESKTOP (6 thẻ MetricCard) */}
      {!isCskhTab && (
        <div className="hidden lg:grid grid-cols-3 gap-4">
          <StatCard icon={Users} label="Tổng bệnh nhân" value={listStats.total} sub="đang được theo dõi" tone="bg-teal-50 text-teal-700" bar="bg-teal-400" />
          <StatCard icon={CalendarClock} label="Cần theo dõi hôm nay" value={listStats.need} sub="có hẹn tái khám" tone="bg-warning-50 text-warning-600" bar="bg-amber-400" />
          <StatCard icon={Clock} label="Quá hạn follow-up" value={listStats.overdue} sub="cần liên hệ lại" tone="bg-danger-50 text-danger-600" bar="bg-rose-400" />
          <StatCard icon={ShieldCheck} label="Ổn định tốt" value={listStats.stable} sub={`${listStats.total ? Math.round(listStats.stable / listStats.total * 100) : 0}% tổng BN`} tone="bg-success-50 text-success-600" bar="bg-emerald-400" />
          <StatCard icon={AlertTriangle} label="Nguy cơ biến chứng" value={listStats.complication} sub="cần theo dõi sát" tone="bg-rose-50 text-rose-600" bar="bg-orange-400" />
          <StatCard icon={Heart} label="Hài lòng (Đánh giá)" value={listStats.satScore == null ? '—' : listStats.satScore} sub="điểm trung bình /100" tone="bg-lavender-50 text-lavender-600" bar="bg-violet-400" />
        </div>
      )}

      {/* Thanh công cụ: tìm kiếm + chế độ xem + lọc trạng thái */}
      <div className="e-card-flat p-3 space-y-3">
        <div className="flex items-start gap-3">
          <CustomerFilterBar f={filters} rows={mainTabCustomers} count={filteredCustomers.length} className="flex-1 min-w-0" />
          {/* Toggle Danh sách / Thẻ — chỉ desktop */}
          <div className="hidden lg:inline-flex e-seg shrink-0">
            {[
              { id: 'list', label: 'Danh sách', icon: List },
              { id: 'card', label: 'Thẻ', icon: LayoutGrid },
            ].map(v => (
              <button key={v.id} onClick={() => setViewMode(v.id)} title={v.label}
                className={`e-seg-item ${viewMode === v.id ? 'e-seg-active' : ''}`}>
                <v.icon className="w-4 h-4" /> {v.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2 overflow-x-auto -mx-1 px-1 [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: 'none' }}>
          {FILTER_TABS.map(tab => {
            const active = activeTab === tab.id;
            const n = statusCountOf(tab.id);
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`e-chip shrink-0 ${active ? 'e-chip-active' : ''}`}>
                {tab.label}
                <span className={`text-[11px] font-bold px-1.5 rounded-full tabular-nums ${active ? 'bg-white text-teal-800' : 'bg-slate-100 text-slate-500'}`}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* (4)(5) Mốc quá hạn · chờ bàn giao · chờ CSKH nhận + mẫu mốc */}
      <div className="flex flex-wrap items-center gap-2">
        {!isCskhTab && listStats.msOver > 0 && <span className="e-badge e-tone-danger">⏰ {listStats.msOver} ca có mốc chăm sóc QUÁ HẠN</span>}
        {listStats.waitHand > 0 && <span className="e-badge e-tone-warning">📋 {listStats.waitHand} ca tới mốc cuối — chờ điều dưỡng bàn giao CSKH</span>}
        {listStats.waitCskh > 0 && <span className="e-badge e-tone-brand">🤝 {listStats.waitCskh} ca chờ CSKH ký nhận</span>}
        {(isAdmin || isDoctor || isHeadNurse) && (
          <button type="button" onClick={() => setTplOpen(true)} className="e-btn e-btn-secondary e-btn-sm ml-auto">
            <ClipboardList className="w-4 h-4" /> Mẫu mốc chăm sóc {templates.some(t => t.status !== 'approved') && <span className="e-badge e-badge-sm e-tone-warning">chờ BS duyệt</span>}
          </button>
        )}
      </div>
      {/* CSKH: danh sách chờ ký nhận bàn giao */}
      {isCskhTab && (isCskh || isAdmin) && allCustomers.some(c => c.handover_status === 'cho_nhan') && (
        <div className="e-card p-4">
          <div className="font-semibold text-slate-900 mb-2">🤝 Điều dưỡng đã bàn giao — chờ CSKH ký nhận</div>
          <div className="space-y-2">{allCustomers.filter(c => c.handover_status === 'cho_nhan').map(c => (
            <button key={c.id} type="button" onClick={() => openCare(c)} className="w-full text-left rounded-xl border border-teal-200 bg-teal-50/50 px-3 py-2.5 hover:border-teal-400">
              <div className="font-semibold text-slate-900 text-[14px]">{c.customer_name} <span className="text-slate-400 font-normal">· {c.service || ''}</span></div>
              <div className="text-[12.5px] text-slate-600 line-clamp-2 mt-0.5">{c.handover_summary || '—'}</div>
            </button>))}</div>
        </div>
      )}
      {tplOpen && <CareTemplateModal templates={templates} canApprove={isAdmin || isDoctor} onClose={() => setTplOpen(false)} onSaved={loadTemplates} />}

      {/* Cần ưu tiên theo dõi */}
      {priority.length > 0 && (
        <div className="e-card p-4">
          <div className="flex items-center gap-2.5 mb-3">
            <span className="w-8 h-8 rounded-full bg-danger-50 text-danger-600 grid place-items-center shrink-0"><AlertTriangle className="w-4 h-4" /></span>
            <h3 className="text-[15px] font-semibold text-slate-900">Cần ưu tiên theo dõi</h3>
            <span className="e-badge e-badge-sm e-tone-danger tabular-nums">{priority.length}</span>
          </div>
          <div className="flex gap-3 overflow-x-auto -mx-1 px-1 pb-1 [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: 'none' }}>
            {priority.map(({ c, cd, risk }) => (
              <div key={c.id} role="button" tabIndex={0} onClick={() => openCare(c)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCare(c); } }} className="cursor-pointer shrink-0 w-64 text-left rounded-xl border border-slate-200 bg-white p-3 hover:border-teal-300 hover:shadow-soft transition">
                <div className="flex items-center gap-2.5">
                  <span className="e-avatar w-9 h-9 text-xs">{initialsOf(c.customer_name)}</span>
                  <div className="min-w-0 flex-1">
                    <CustomerName phone={c.phone} name={c.customer_name} className="block font-semibold text-slate-900 text-[14px] truncate" />
                    <div className="text-[12px] text-slate-400 truncate tabular-nums">{c.phone || '—'}</div>
                  </div>
                  <span className={`e-badge e-badge-sm ${risk === 'Cao' ? 'e-tone-danger' : risk === 'Trung bình' ? 'e-tone-warning' : 'e-tone-success'}`}>{risk}</span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-2.5 pt-2.5 border-t border-slate-100 text-[12px]">
                  <span className="text-slate-500 truncate">{c.service || '—'}</span>
                  <span className={`font-semibold shrink-0 ${cd ? (cd.over ? 'text-danger-600' : 'text-warning-600') : 'text-danger-600'}`}>{cd ? cd.txt : 'Nguy cơ cao'}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Danh sách */}
      {loading ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-teal-100 border-t-teal-500 rounded-full animate-spin" /></div>
      ) : filteredCustomers.length === 0 ? (
        <div className="e-card e-empty">
          <div className="e-empty-icon"><Users /></div>
          <div className="e-empty-title">Không có khách hàng nào trong mục này</div>
          <div className="e-empty-desc">Đổi bộ lọc hoặc từ khoá tìm kiếm để xem thêm.</div>
        </div>
      ) : (
        <>
          {/* Bảng — desktop (chế độ Danh sách) */}
          <div className={`${viewMode === 'list' ? 'hidden lg:block' : 'hidden'} e-card overflow-hidden`}>
            <div className="e-table-wrap">
              <table className="e-table">
                <thead>
                  <tr>
                    <th>Bệnh nhân</th>
                    <th>Dịch vụ</th>
                    <th>Điều dưỡng</th>
                    <th>Liên hệ gần nhất</th>
                    <th>Tái khám tiếp theo</th>
                    <th>Nguy cơ</th>
                    <th className="!text-center">Ghi chú</th>
                    <th className="!text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCustomers.map(app => {
                    const st = isCskhTab ? (app.cskh_status || 'Chưa phân loại') : (app.post_op_status || 'Đang theo dõi');
                    const stCls = isCskhTab ? (CSKH_STATUS_STYLE[app.cskh_status] || 'bg-slate-100 text-slate-500 border-slate-200') : (STATUS_STYLE[st] || STATUS_STYLE['Đang theo dõi']);
                    const notesSrc = isCskhTab ? app.cskh_notes : app.post_op_notes;
                    const noteCount = notesSrc ? notesSrc.split('\n').filter(l => /^\[\d/.test(l.trim())).length : 0;
                    const risk = riskOf(app);
                    const nextR = app.next_recheck_at ? new Date(app.next_recheck_at) : null;
                    return (
                      <tr key={app.id}>
                        <td className="py-2.5">
                          <div role="button" tabIndex={0} onClick={() => openCare(app)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCare(app); } }} className="flex items-center gap-3 text-left group cursor-pointer">
                            <span className="e-avatar w-10 h-10 text-xs">{initialsOf(app.customer_name)}</span>
                            <div className="min-w-0">
                              <CustomerName phone={app.phone} name={app.customer_name} className="block font-semibold text-slate-900 truncate" />
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="text-[12px] text-slate-400 tabular-nums">{app.phone || '—'}</span>
                                <span className={`e-badge e-badge-sm border ${stCls}`}>{st}</span>
                                {overdueOf(app).length > 0 && <span className="e-badge e-badge-sm e-tone-danger">⏰ {overdueOf(app).length} mốc quá hạn</span>}
                                {app.handover_status === 'cho_nhan' && <span className="e-badge e-badge-sm e-tone-brand">Chờ CSKH nhận</span>}
                                {!inCskh(app) && !app.handover_status && handoverDue(app) && <span className="e-badge e-badge-sm e-tone-warning">Chờ bàn giao</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="text-slate-600">{app.service || '—'}</td>
                        <td className="text-slate-600">{app.hau_phau?.full_name || <span className="text-slate-300">Chưa phân công</span>}</td>
                        <td className="text-slate-500 text-[13px] tabular-nums">{lastNoteOf(app) || '—'}</td>
                        <td>
                          {nextR ? <div><div className="font-semibold text-slate-700 text-[13px] tabular-nums">{nextR.toLocaleDateString('vi-VN')} {nextR.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</div><div className={`text-[12px] ${fmtCountdown(nextR).over ? 'text-danger-600 font-semibold' : 'text-slate-400'}`}>{fmtCountdown(nextR).txt}</div></div> : <span className="text-slate-300 text-[13px]">—</span>}
                        </td>
                        <td><span className={`e-badge e-badge-sm ${risk === 'Cao' ? 'e-tone-danger' : risk === 'Trung bình' ? 'e-tone-warning' : 'e-tone-success'}`}>{risk}</span></td>
                        <td className="text-center text-slate-400 text-[13px]"><span className="inline-flex items-center gap-1 tabular-nums"><MessageCircle className="w-3.5 h-3.5" />{noteCount}</span></td>
                        <td>
                          <div className="flex items-center justify-end gap-1.5">
                            {app.phone && <a href={`tel:${app.phone}`} className="e-btn e-btn-ghost e-btn-sm"><Phone className="w-3.5 h-3.5" /> Gọi</a>}
                            <button type="button" onClick={() => openCare(app)} className="e-btn e-btn-outline e-btn-sm">Mở nhật ký</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Lưới thẻ — desktop (chế độ Thẻ) */}
          <div className={`${viewMode === 'card' ? 'hidden lg:grid' : 'hidden'} grid-cols-2 xl:grid-cols-3 gap-4`}>
            {filteredCustomers.map(app => {
              const st = isCskhTab ? (app.cskh_status || 'Chưa phân loại') : (app.post_op_status || 'Đang theo dõi');
              const stCls = isCskhTab ? (CSKH_STATUS_STYLE[app.cskh_status] || 'bg-slate-100 text-slate-500 border-slate-200') : (STATUS_STYLE[st] || STATUS_STYLE['Đang theo dõi']);
              const notesSrc = isCskhTab ? app.cskh_notes : app.post_op_notes;
              const noteCount = notesSrc ? notesSrc.split('\n').filter(l => /^\[\d/.test(l.trim())).length : 0;
              const risk = riskOf(app);
              const nextR = app.next_recheck_at ? new Date(app.next_recheck_at) : null;
              const riskCls = risk === 'Cao' ? 'bg-danger-50 text-danger-600' : risk === 'Trung bình' ? 'bg-warning-50 text-warning-600' : 'bg-success-50 text-success-600';
              return (
                <div key={app.id} className="e-card p-4 flex flex-col gap-3.5 transition hover:border-teal-100 hover:shadow-float">
                  <div className="flex items-start gap-3">
                    <div role="button" tabIndex={0} onClick={() => openCare(app)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCare(app); } }} className="flex items-center gap-3 text-left min-w-0 flex-1 group cursor-pointer">
                      <span className="e-avatar w-11 h-11 text-sm">{initialsOf(app.customer_name)}</span>
                      <div className="min-w-0">
                        <CustomerName phone={app.phone} name={app.customer_name} className="block text-[15px] font-semibold text-slate-900 truncate" />
                        <div className="text-[12px] text-slate-400 truncate tabular-nums">{app.phone || '—'}</div>
                      </div>
                    </div>
                    <span className={`e-badge e-badge-sm shrink-0 ${riskCls}`}>{risk}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`e-badge e-badge-sm border ${stCls}`}>{st}</span>
                    {app.service && <span className="e-badge e-badge-sm e-tone-neutral max-w-full overflow-hidden">{app.service}</span>}
                  </div>

                  <dl className="e-subtle grid grid-cols-2 gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <dt className="e-kv-label">Điều dưỡng</dt>
                      <dd className="text-[13px] font-semibold text-slate-700 truncate">{app.hau_phau?.full_name || <span className="text-slate-300">Chưa phân công</span>}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="e-kv-label">Tái khám tiếp theo</dt>
                      {nextR ? <dd className={`text-[13px] font-semibold truncate tabular-nums ${fmtCountdown(nextR).over ? 'text-danger-600' : 'text-slate-700'}`}>{nextR.toLocaleDateString('vi-VN')} · {fmtCountdown(nextR).txt}</dd> : <dd className="text-slate-300">—</dd>}
                    </div>
                  </dl>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <span className="inline-flex items-center gap-1 text-[12px] text-slate-400"><MessageCircle className="w-3.5 h-3.5" />{noteCount} ghi chú</span>
                    <div className="flex items-center gap-1.5">
                      {app.phone && <a href={`tel:${app.phone}`} className="e-btn e-btn-secondary e-btn-sm"><Phone className="w-3.5 h-3.5" /> Gọi</a>}
                      <button type="button" onClick={() => openCare(app)} className="e-btn e-btn-primary e-btn-sm">Mở nhật ký</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Thẻ — mobile, gom theo ngày mổ */}
          <div className="lg:hidden space-y-5">
            {Object.entries(groupedCustomers).map(([date, apps]) => (
              <section key={date} className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 grid place-items-center shrink-0"><Calendar className="w-4 h-4" /></span>
                  <h3 className="text-[14px] font-semibold text-slate-900 tabular-nums">Mổ ngày {date}</h3>
                  <span className="flex-1 h-px bg-slate-200" />
                  <span className="e-badge e-badge-sm e-tone-brand tabular-nums">{apps.length} ca</span>
                </div>
                <div className="space-y-3">
                  {apps.map(app => {
                    const st = isCskhTab ? (app.cskh_status || 'Chưa phân loại') : (app.post_op_status || 'Đang theo dõi');
                    const stCls = isCskhTab ? (CSKH_STATUS_STYLE[app.cskh_status] || 'bg-slate-100 text-slate-500 border-slate-200') : (STATUS_STYLE[st] || STATUS_STYLE['Đang theo dõi']);
                    const notesSrc = isCskhTab ? app.cskh_notes : app.post_op_notes;
                    const noteCount = notesSrc ? notesSrc.split('\n').filter(l => /^\[\d/.test(l.trim())).length : 0;
                    return (
                      <div key={app.id} className="e-card p-4">
                        <div className="flex items-start gap-3">
                          <span className="e-avatar w-11 h-11 text-sm">{initialsOf(app.customer_name)}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h4 className="text-[15px] font-semibold text-slate-900 truncate leading-tight"><CustomerName phone={app.phone} name={app.customer_name} className="truncate" /></h4>
                                <div className="text-slate-400 text-[12px] mt-0.5 flex items-center gap-1 tabular-nums"><Phone className="w-3 h-3" /> {app.phone || <span className="italic text-slate-300">Chưa có SĐT</span>}</div>
                              </div>
                              <span className={`e-badge e-badge-sm border shrink-0 ${stCls}`}>{st}</span>
                            </div>
                            {(overdueOf(app).length > 0 || app.handover_status === 'cho_nhan' || (!inCskh(app) && !app.handover_status && handoverDue(app))) && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {overdueOf(app).length > 0 && <span className="e-badge e-badge-sm e-tone-danger">⏰ {overdueOf(app).length} mốc quá hạn</span>}
                                {app.handover_status === 'cho_nhan' && <span className="e-badge e-badge-sm e-tone-brand">Chờ CSKH nhận</span>}
                                {!inCskh(app) && !app.handover_status && handoverDue(app) && <span className="e-badge e-badge-sm e-tone-warning">Chờ bàn giao</span>}
                              </div>)}
                            <div className="mt-2 flex items-center gap-2 text-[12px] min-w-0">
                              <span className="e-badge e-badge-sm e-tone-neutral max-w-[55%] overflow-hidden">{app.service || 'Chưa rõ DV'}</span>
                              <span className="text-slate-300 shrink-0">·</span>
                              <span className="text-slate-500 truncate min-w-0">{app.hau_phau?.full_name || 'Chưa phân công'}</span>
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[12px]">
                          <span className="text-slate-400 flex items-center gap-1.5"><MessageCircle className="w-3.5 h-3.5" /> {noteCount} ghi chú</span>
                          <div className="flex items-center gap-2">
                            {app.phone && <a href={`tel:${app.phone}`} className="e-btn e-btn-secondary e-btn-sm"><Phone className="w-3.5 h-3.5" /> Gọi</a>}
                            <button type="button" onClick={() => openCare(app)} className="e-btn e-btn-primary e-btn-sm">Mở nhật ký <ChevronRight className="w-3.5 h-3.5" /></button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}


      {/* Modal Phân công thêm */}
      {showAssignModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
          <form onSubmit={handleAssignMoreSubmit} className="e-modal max-w-md overflow-hidden">
            <div className="e-modal-header items-center">
              <h3 className="e-modal-title">Phân công thêm Điều dưỡng</h3>
              <button type="button" onClick={() => setShowAssignModal(false)} className="e-icon-btn w-8 h-8 border-transparent shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="e-modal-body">
              <label className="e-label">Chọn nhân sự Điều dưỡng</label>
              <select required value={selectedNurseId} onChange={e => setSelectedNurseId(e.target.value)} className="e-input">
                <option value="">-- Chọn Điều dưỡng --</option>
                {nurseOptions(nurses).filter(n => !assignForm.additional_hau_phau_ids.includes(n.id)).map(n => (
                  <option key={n.id} value={n.id}>{n.full_name}</option>
                ))}
              </select>
            </div>
            <div className="e-modal-footer">
              <button type="submit" disabled={saving} className="e-btn e-btn-primary">{saving ? 'Đang lưu...' : 'Lưu phân công'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Image Viewer Modal */}
      {viewImage && (
        <div className="fixed inset-0 bg-black/85 z-[100] flex items-center justify-center p-4 backdrop-blur-sm" onClick={() => setViewImage(null)}>
          <button onClick={() => setViewImage(null)} className="fixed top-4 right-4 z-10 w-11 h-11 grid place-items-center rounded-full bg-white/15 text-white hover:bg-white/30 backdrop-blur"><X className="w-6 h-6" /></button>
          <img src={viewImage} alt="Phóng to" className="max-h-[85vh] max-w-full object-contain rounded-xl shadow-2xl" />
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 text-white/50 text-[12px]">Chạm để đóng</div>
        </div>
      )}

      {/* Modal Import khách hàng chăm sóc */}
      {showImportModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
          <div className="e-modal max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="e-modal-header items-center shrink-0">
              <h3 className="e-modal-title">Import khách hàng chăm sóc</h3>
              <button onClick={() => { setShowImportModal(false); setImportPreview(null); }} className="e-icon-btn w-8 h-8 border-transparent shrink-0"><X className="w-4 h-4" /></button>
            </div>
            <div className="e-modal-body space-y-4 overflow-y-auto">
              <div className="e-subtle p-4 text-[13px] text-slate-600 space-y-2">
                <div className="font-semibold text-slate-800">Các cột BẮT BUỘC đúng thứ tự (dòng đầu là tiêu đề):</div>
                <ol className="list-decimal ml-5 space-y-0.5 text-xs">
                  <li><b>ngay_mo</b> — định dạng <code>YYYY-MM-DD</code> (khách mổ ≥1 tháng sẽ vào tab CSKH)</li>
                  <li><b>ten_khach_hang</b></li>
                  <li><b>so_dien_thoai</b></li>
                  <li><b>dich_vu</b></li>
                  <li><b>ma_dieu_duong</b> — mã NV điều dưỡng phụ trách (vd NV010) <b>bắt buộc</b></li>
                  <li><b>ghi_chu</b> — ghi chú đầu tiên (tùy chọn)</li>
                </ol>
                <button onClick={() => downloadCsv('mau_import_khach_cham_soc.csv', IMPORT_TEMPLATE)} className="e-btn e-btn-ghost e-btn-sm -ml-3 mt-1">
                  <Download className="w-4 h-4" /> Tải file mẫu (.csv)
                </button>
              </div>

              <label className="flex items-center justify-center gap-2 px-4 py-6 border-2 border-dashed border-slate-200 rounded-xl cursor-pointer hover:border-teal-300 hover:bg-teal-50/50 text-teal-700 text-[14px] font-semibold transition">
                <Upload className="w-5 h-5" /> Chọn file CSV để tải lên
                <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportFile} />
              </label>

              {importPreview && (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <span className="e-badge e-tone-success">{importPreview.valid.length} dòng hợp lệ</span>
                    {importPreview.errors.length > 0 && <span className="e-badge e-tone-danger">{importPreview.errors.length} dòng lỗi</span>}
                  </div>
                  {importPreview.errors.length > 0 && (
                    <div className="bg-danger-50 border border-danger-100 rounded-xl p-3 max-h-32 overflow-y-auto text-[12px] text-danger-600 space-y-0.5">
                      {importPreview.errors.map((er, i) => <div key={i}>• {er}</div>)}
                    </div>
                  )}
                  {importPreview.valid.length > 0 && (
                    <div className="border border-slate-200 rounded-xl max-h-48 overflow-auto">
                      <table className="w-full text-[12.5px]">
                        <thead className="bg-slate-50 text-slate-500 sticky top-0 text-[12px]"><tr>
                          <th className="text-left font-semibold px-3 py-2">Ngày mổ</th><th className="text-left font-semibold px-3 py-2">Khách</th><th className="text-left font-semibold px-3 py-2">Dịch vụ</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {importPreview.valid.slice(0, 50).map((v, i) => (
                            <tr key={i}><td className="px-3 py-1.5">{v.surgery_date}</td><td className="px-3 py-1.5">{v.customer_name}</td><td className="px-3 py-1.5">{v.service || '—'}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="e-modal-footer shrink-0">
              <button onClick={() => { setShowImportModal(false); setImportPreview(null); }} className="e-btn e-btn-secondary">Hủy</button>
              <button onClick={handleImport} disabled={importing || !importPreview?.valid?.length} className="e-btn e-btn-primary">
                {importing ? 'Đang import...' : `Import ${importPreview?.valid?.length || 0} khách`}
              </button>
            </div>
          </div>
        </div>
      )}
      {!loading && <LoadOlderBar fromYmd={winStart} label="Đang hiển thị ca mổ từ ngày" loading={moreLoading} onMore={() => { setMoreLoading(true); setWinStart(w => ymdShift(w, -30)); }} />}
    </div>
  );
};

// ================== (5) BÀN GIAO ĐIỀU DƯỠNG -> CSKH ==================
const HANDOVER_OVERRIDE = ['Bác sĩ đã đánh giá, cho phép bàn giao', 'Khách tự theo dõi tại nhà theo chỉ định', 'Khách chuyển nơi khác theo dõi', 'Khác'];
const HandoverCard = ({ app, ms, profile, nurses, onDone }) => {
  const roles = [profile?.role, profile?.role_2];
  const isAdm = roles.includes('admin'), isDoc = roles.includes('bac_si');
  const canNurse = isAdm || roles.includes('dieu_duong'), canCskh = isAdm || roles.includes('cskh');
  const [summary, setSummary] = useState(app.handover_summary || `Dịch vụ: ${app.service || ''}. Đã hoàn tất chăm sóc hậu phẫu ${ms.filter(m => m.done).length}/${ms.length} mốc. Lưu ý cho CSKH: `);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSummary(app.handover_summary || `Dịch vụ: ${app.service || ''}. Đã hoàn tất chăm sóc hậu phẫu ${ms.filter(m => m.done).length}/${ms.length} mốc. Lưu ý cho CSKH: `); }, [app.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (inCskh(app) && !app.handover_status) return null;               // ca cũ đã ở CSKH
  const last = ms[ms.length - 1];
  const reachedEnd = !!last?.date && startOfDay(last.date) <= startOfDay(new Date());
  const signs = Array.isArray(app.warning_signs) ? app.warning_signs : [];
  const risky = app.post_op_status === 'Có biến chứng' || signs.length > 0;
  const undone = ms.filter(m => m.status !== 'pending' && !m.done && m.off > 0);
  const checks = [
    { ok: reachedEnd, label: `Đã tới mốc cuối (${last?.label || 'D30'}${last?.date ? ' · ' + last.date.toLocaleDateString('vi-VN') : ''})` },
    { ok: undone.length === 0, label: undone.length ? `Còn ${undone.length} mốc chưa hoàn thành: ${undone.map(m => m.label).join(', ')}` : 'Các mốc chăm sóc đã hoàn thành' },
    { ok: !risky, label: risky ? `Còn dấu hiệu nguy cơ / biến chứng: ${[app.post_op_status === 'Có biến chứng' ? 'Có biến chứng' : null, ...signs].filter(Boolean).join(', ')}` : 'Không còn dấu hiệu nguy cơ, không biến chứng' },
    { ok: !!app.next_recheck_at, label: app.next_recheck_at ? `Có lịch tái khám tiếp: ${new Date(app.next_recheck_at).toLocaleDateString('vi-VN')}` : 'Chưa có lịch tái khám tiếp (ghi rõ trong tóm tắt nếu không cần)' },
    { ok: summary.trim().length > 40, label: 'Có tóm tắt cho CSKH (không ghi chi tiết y khoa)' },
  ];
  const nameOf = (id) => nurses.find(n => n.id === id)?.full_name || 'Nhân viên';
  const nurseSign = async () => {
    if (!summary.trim() || summary.trim().length <= 40) { toast.error('Viết tóm tắt cho CSKH (tối thiểu vài câu)'); return; }
    let override = null;
    if (risky) {
      if (!(isAdm || isDoc)) { toast.error('Còn dấu hiệu nguy cơ / biến chứng — cần bác sĩ hoặc admin xác nhận mới được bàn giao'); return; }
      const r = await askReason({ title: 'Bàn giao NGOẠI LỆ khi còn nguy cơ', subtitle: 'Bác sĩ / admin ghi lý do (lưu lịch sử)', options: HANDOVER_OVERRIDE });
      if (!r) return; override = r.text;
    } else if (!reachedEnd && !isAdm) { toast.error(`Chưa tới mốc cuối (${last?.label}) — chưa bàn giao được`); return; }
    setBusy(true);
    const patch = { handover_status: 'cho_nhan', handover_summary: summary.trim(), handover_override: override, handover_nurse_by: profile.id, handover_nurse_at: new Date().toISOString(),
      handover_checklist: checks.map(c => ({ ok: c.ok, label: c.label })) };
    const { error } = await supabase.from('customer_appointments').update(patch).eq('id', app.id);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Đã ký bàn giao — chờ CSKH ký nhận'); onDone(patch);
  };
  const cskhAccept = async () => {
    setBusy(true);
    const patch = { handover_status: 'da_nhan', handover_cskh_by: profile.id, handover_cskh_at: new Date().toISOString() };
    const { error } = await supabase.from('customer_appointments').update(patch).eq('id', app.id);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success('CSKH đã nhận bàn giao — khách chuyển sang tab CSKH'); onDone(patch);
  };
  const undo = async () => {
    const patch = { handover_status: null, handover_nurse_by: null, handover_nurse_at: null, handover_override: null };
    const { error } = await supabase.from('customer_appointments').update(patch).eq('id', app.id);
    if (error) { toast.error(error.message); return; }
    toast.success('Đã huỷ bàn giao'); onDone(patch);
  };
  const st = app.handover_status;
  return (
    <div className={`e-card e-card-pad border ${st === 'da_nhan' ? 'border-success-200' : st === 'cho_nhan' ? 'border-teal-300' : reachedEnd ? 'border-warning-200' : 'border-slate-200'}`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="e-card-title flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 grid place-items-center shrink-0"><Headset className="w-4 h-4" /></span> Bàn giao Điều dưỡng → CSKH</h3>
        <span className={`e-badge e-badge-sm ${st === 'da_nhan' ? 'e-tone-success' : st === 'cho_nhan' ? 'e-tone-brand' : reachedEnd ? 'e-tone-warning' : 'e-tone-neutral'}`}>{st === 'da_nhan' ? '✓ CSKH đã nhận' : st === 'cho_nhan' ? 'Chờ CSKH ký nhận' : reachedEnd ? 'Đến hạn bàn giao' : 'Chưa tới mốc bàn giao'}</span>
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-slate-500 uppercase tracking-wide">Checklist</div>
          {(st ? (app.handover_checklist || []) : checks).map((c, i) => (
            <div key={i} className={`flex gap-2 text-[13px] ${c.ok ? 'text-slate-700' : 'text-danger-600'}`}><span className="shrink-0">{c.ok ? '✅' : '⚠️'}</span><span>{c.label}</span></div>))}
          {app.handover_override && <div className="text-[12.5px] text-warning-700 bg-warning-50 rounded-lg px-2.5 py-1.5">Bàn giao ngoại lệ: {app.handover_override}</div>}
        </div>
        <div>
          <div className="text-[12px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Tóm tắt cho CSKH</div>
          {st ? <div className="text-[13.5px] text-slate-700 whitespace-pre-wrap rounded-xl bg-slate-50 px-3 py-2">{app.handover_summary}</div>
            : <textarea rows={5} value={summary} onChange={e => setSummary(e.target.value)} disabled={!canNurse} className="e-textarea resize-none text-[13.5px]" placeholder="Tình trạng chung, lịch tái khám, mong muốn của khách, lưu ý khi chăm sóc… (không ghi chi tiết y khoa)" />}
        </div>
        <div className="space-y-2.5">
          <div className="rounded-xl border border-slate-200 px-3 py-2">
            <div className="text-[12px] text-slate-500">Điều dưỡng ký giao</div>
            <div className="text-[13.5px] font-semibold text-slate-800">{app.handover_nurse_at ? `${nameOf(app.handover_nurse_by)} · ${new Date(app.handover_nurse_at).toLocaleString('vi-VN')}` : '—'}</div>
          </div>
          <div className="rounded-xl border border-slate-200 px-3 py-2">
            <div className="text-[12px] text-slate-500">CSKH ký nhận</div>
            <div className="text-[13.5px] font-semibold text-slate-800">{app.handover_cskh_at ? `${nameOf(app.handover_cskh_by)} · ${new Date(app.handover_cskh_at).toLocaleString('vi-VN')}` : '—'}</div>
          </div>
          {!st && canNurse && <button type="button" onClick={nurseSign} disabled={busy} className="e-btn e-btn-primary w-full">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Điều dưỡng ký bàn giao</button>}
          {st === 'cho_nhan' && canCskh && <button type="button" onClick={cskhAccept} disabled={busy} className="e-btn e-btn-primary w-full">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} CSKH ký nhận</button>}
          {st === 'cho_nhan' && (isAdm || app.handover_nurse_by === profile?.id) && <button type="button" onClick={undo} className="e-btn e-btn-ghost e-btn-sm w-full text-slate-500">Huỷ bàn giao</button>}
        </div>
      </div>
    </div>
  );
};

// ================== (4) MẪU MỐC CHĂM SÓC — sửa & bác sĩ duyệt ==================
const CareTemplateModal = ({ templates, canApprove, onClose, onSaved }) => {
  const [sel, setSel] = useState(templates[0]?.id || 'new');
  const cur = templates.find(t => t.id === sel);
  const blank = { name: 'Mẫu mới', service_group: '', milestones: MILESTONE_DEFS.map(({ key, off, label, desc }) => ({ key, off, label, desc })) };
  const [f, setF] = useState(cur ? { name: cur.name, service_group: cur.service_group || '', milestones: cur.milestones } : blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = templates.find(x => x.id === sel); setF(t ? { name: t.name, service_group: t.service_group || '', milestones: t.milestones } : blank); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRow = (i, k, v) => setF(x => ({ ...x, milestones: x.milestones.map((m, j) => j === i ? { ...m, [k]: k === 'off' ? Number(v) || 0 : v } : m) }));
  const clean = () => [...f.milestones].map(m => ({ ...m, off: Number(m.off) || 0, key: `d${Number(m.off) || 0}` })).sort((a, b) => a.off - b.off);
  const save = async (approve) => {
    const ms = clean();
    if (new Set(ms.map(m => m.key)).size !== ms.length) { toast.error('Hai mốc trùng ngày D+'); return; }
    setBusy(true);
    const row = { name: f.name.trim() || 'Mẫu', service_group: f.service_group.trim() || null, milestones: ms, ...(approve ? { status: 'approved' } : {}) };
    const { error } = cur ? await supabase.from('care_templates').update(row).eq('id', cur.id) : await supabase.from('care_templates').insert({ ...row, status: approve ? 'approved' : 'draft' });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(approve ? 'Đã duyệt mẫu — áp dụng cho ca mới bắt đầu chăm sóc' : 'Đã lưu (chờ bác sĩ duyệt)'); onSaved();
  };
  return (
    <div className="e-modal-backdrop z-[95] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="e-modal max-w-2xl w-full max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="e-modal-header items-center"><h3 className="e-modal-title">Mẫu mốc chăm sóc hậu phẫu</h3><button type="button" onClick={onClose} className="e-icon-btn w-9 h-9 border-transparent"><X className="w-[18px] h-[18px]" /></button></div>
        <div className="e-modal-body overflow-y-auto space-y-3">
          <p className="text-[12.5px] text-slate-500">Mẫu chỉ áp dụng khi <b>bác sĩ / admin duyệt</b>. Mỗi ca khi bắt đầu chăm sóc sẽ CHỐT bản mẫu lúc đó — sửa mẫu sau không làm thay đổi ca đang chạy. Đây là mốc nhắc việc, không phải phác đồ điều trị.</p>
          <div className="flex flex-wrap gap-1.5">
            {templates.map(t => <button key={t.id} type="button" onClick={() => setSel(t.id)} className={`px-3 h-9 rounded-xl text-[13px] font-semibold border ${sel === t.id ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-slate-600 border-slate-200'}`}>{t.name}{t.service_group ? ` · ${t.service_group}` : ''} <span className="opacity-75">v{t.version} {t.status === 'approved' ? '✓' : '(chờ duyệt)'}</span></button>)}
            <button type="button" onClick={() => setSel('new')} className={`px-3 h-9 rounded-xl text-[13px] font-semibold border ${sel === 'new' ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-teal-700 border-teal-200'}`}>+ Mẫu theo nhóm dịch vụ</button>
          </div>
          {cur?.status === 'approved' && <div className="text-[12.5px] text-success-700 bg-success-50 rounded-lg px-3 py-1.5">✓ Đã duyệt bởi {cur.approver?.full_name || 'bác sĩ'} · {cur.approved_at ? new Date(cur.approved_at).toLocaleString('vi-VN') : ''}</div>}
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[12.5px] text-slate-500">Tên mẫu<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className="e-input mt-1" /></label>
            <label className="text-[12.5px] text-slate-500">Nhóm dịch vụ (trống = mẫu chung)<input value={f.service_group} onChange={e => setF({ ...f, service_group: e.target.value })} placeholder="VD: Hàm mặt, Body, Tiểu phẫu" className="e-input mt-1" /></label>
          </div>
          <div className="space-y-2">
            {f.milestones.map((m, i) => (
              <div key={i} className="grid grid-cols-[70px_1fr_2fr_32px] gap-2 items-center">
                <label className="text-[11px] text-slate-400">D+<input type="number" min="0" value={m.off} onChange={e => setRow(i, 'off', e.target.value)} className="e-input h-9 px-2" /></label>
                <input value={m.label} onChange={e => setRow(i, 'label', e.target.value)} placeholder="Tên mốc" className="e-input h-9 self-end" />
                <input value={m.desc} onChange={e => setRow(i, 'desc', e.target.value)} placeholder="Việc cần làm ở mốc này" className="e-input h-9 self-end" />
                <button type="button" onClick={() => setF(x => ({ ...x, milestones: x.milestones.filter((_, j) => j !== i) }))} className="e-icon-btn w-8 h-8 self-end text-slate-400"><Trash2 className="w-4 h-4" /></button>
              </div>))}
            <button type="button" onClick={() => setF(x => ({ ...x, milestones: [...x.milestones, { key: '', off: (x.milestones[x.milestones.length - 1]?.off || 0) + 7, label: 'Mốc mới', desc: '' }] }))} className="e-btn e-btn-ghost e-btn-sm"><Plus className="w-4 h-4" /> Thêm mốc</button>
          </div>
        </div>
        <div className="e-modal-footer gap-2">
          <button type="button" onClick={() => save(false)} disabled={busy} className="e-btn e-btn-secondary">Lưu (chờ duyệt)</button>
          {canApprove && <button type="button" onClick={() => save(true)} disabled={busy} className="e-btn e-btn-primary"><ShieldCheck className="w-4 h-4" /> Bác sĩ duyệt & áp dụng</button>}
        </div>
      </div>
    </div>
  );
};

export default HauPhauPage;
