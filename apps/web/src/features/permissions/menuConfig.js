// ============================================================
// CẤU HÌNH MENU CHỨC NĂNG + QUYỀN MẶC ĐỊNH THEO VAI TRÒ
// Nguồn sự thật dùng chung cho: menu nhân sự (StaffDashboard) và trang
// Phân quyền của Admin (ma trận Vai trò × Chức năng, kiểu Ethics BOS).
// `roles` / `exclude` = quyền MẶC ĐỊNH. Admin có thể ghi đè từng ô trong
// bảng role_permissions — ô không ghi đè thì giữ nguyên mặc định ở đây.
// ============================================================
import {
  LayoutDashboard, CalendarCheck, Target, Banknote, Wallet, MessagesSquare,
  Database, Clapperboard, BarChart2, FolderOpen, PlayCircle, Image as ImageIcon, Sprout, PieChart,
  Activity, CalendarDays, Smile, UserCheck, ClipboardList, UserX, Handshake, CalendarRange, ScrollText,
  Inbox, PhoneCall, BarChart3, ListTodo, Columns3, BookOpen, Library, Stethoscope, Workflow, KanbanSquare,
  PartyPopper, Music2, ShoppingBag,
} from 'lucide-react';

export const ROLE_LABELS = {
  telesale: 'Telesale', sale_offline: 'Sale Offline', cskh: 'CSKH',
  truc_page: 'Trực Page', media: 'Media', marketing: 'Marketing', editor: 'Editor',
  seeding: 'Seeding',
  dieu_duong: 'Điều dưỡng', accountant: 'Kế toán', shareholder: 'Cổ đông', admin: 'Admin',
  bac_si: 'Bác sĩ', designer: 'Designer',
};

// Chức vụ Outsource (field position) bị ẩn các module này
export const OUTSOURCE_HIDE = ['appointments', 'attendance', 'advances'];

export const FULL_MENU = [
  { id: 'overview',   label: 'Tổng quan',      icon: LayoutDashboard, roles: ['all'], exclude: ['designer'] },
  { id: 'attendance', label: 'Chấm công',       icon: CalendarCheck, roles: ['all'], exclude: ['accountant', 'designer'] },
  { id: 'my_schedule', label: 'Lịch làm việc',   icon: CalendarRange, roles: ['all'], exclude: ['designer'] },
  { id: 'kpi',        label: 'KPI của tôi',     icon: Target, roles: ['all'], exclude: ['accountant', 'designer'] },
  { id: 'advances',   label: 'Tạm ứng chi',     icon: Banknote, roles: ['all'], exclude: ['designer'] },
  { id: 'my_payroll', label: 'Lương của tôi',   icon: Wallet, roles: ['all'] },
  { id: 'community',  label: 'Cộng đồng',       icon: MessagesSquare, roles: ['all'] },
  { id: 'tasks',      label: 'Công việc & Duyệt', icon: ListTodo, roles: ['all'] },
  { id: 'cskh_handbook', label: 'Sổ Tay CSKH',   icon: BookOpen, roles: ['all'] },
  { id: 'pro_handbook', label: 'Sổ Tay Chuyên môn', icon: Stethoscope, roles: ['all'] },
  { id: 'proc_handbook', label: 'Quy Trình Công Việc', icon: Workflow, roles: ['all'] },
  { id: 'library',    label: 'Tài liệu',        icon: Library, roles: ['all'] },

  // Event (sự kiện nội bộ) — mặc định mọi nhân sự đều thấy
  { id: 'event_hub',      label: 'Tất cả Event', icon: PartyPopper, roles: ['all'] },
  { id: 'event_van_nghe', label: 'Thi Văn Nghệ', icon: Music2, roles: ['all'] },

  // MKT / Finance / Sales
  { id: 'data_kh',    label: 'Data khách hàng',  icon: Database, roles: ['marketing', 'truc_page', 'media', 'telesale', 'admin', 'accountant', 'shareholder'] },
  // Lối tắt mở Data khách hàng ở chế độ Pipeline — dùng CHUNG quyền với data_kh (sameAs), không có ô riêng trong ma trận
  { id: 'crm_pipeline', label: 'Pipeline khách hàng', icon: Columns3, roles: ['marketing', 'truc_page', 'media', 'telesale', 'admin', 'accountant', 'shareholder'], sameAs: 'data_kh' },
  { id: 'marketing',  label: 'Marketing', icon: Clapperboard, children: [
    { id: 'content_overview', label: 'Tổng quan Marketing', icon: LayoutDashboard, roles: ['marketing', 'admin', 'accountant', 'shareholder'] },
    { id: 'ads_report',     label: 'Chi phí Ads', icon: BarChart2,  roles: ['marketing', 'admin', 'accountant'] },
    { id: 'content_kho',    label: 'Kho Media',   icon: FolderOpen, roles: ['media', 'editor', 'designer', 'marketing', 'admin', 'accountant', 'shareholder'] },
    { id: 'content_video',  label: 'Video Ads',   icon: PlayCircle, roles: ['editor', 'marketing', 'admin', 'accountant', 'shareholder'] },
    { id: 'content_images', label: 'Hình Ảnh',    icon: ImageIcon,  roles: ['media', 'editor', 'designer', 'marketing', 'admin', 'accountant', 'shareholder', 'seeding'] },
    { id: 'mkt_workspace',  label: 'Marketing Workspace', icon: KanbanSquare, roles: ['marketing', 'media', 'editor', 'designer', 'bac_si', 'admin'] },
  ] },
  { id: 'seeding_rev', label: 'Doanh thu Seeding', icon: Sprout, roles: ['seeding', 'admin', 'accountant', 'shareholder'] },
  { id: 'finance',    label: 'Doanh thu',       icon: Banknote, roles: ['marketing', 'accountant', 'admin', 'shareholder', 'telesale', 'sale_offline'] },
  { id: 'pl',         label: 'Lãi / Lỗ (P&L)',  icon: PieChart, roles: ['accountant', 'admin', 'shareholder'] },
  { id: 'cashflow',   label: 'Kế toán dòng tiền', icon: BarChart2, roles: ['accountant', 'admin', 'shareholder'] },
  { id: 'audit_log',  label: 'Nhật ký hoạt động', icon: ScrollText, roles: ['accountant', 'shareholder'] },
  { id: 'reports',    label: 'Báo cáo & Phân tích', icon: BarChart3, roles: ['accountant', 'shareholder'] },
  { id: 'inbox',      label: 'Hộp thư đa kênh', icon: Inbox, roles: ['marketing', 'truc_page', 'telesale', 'cskh', 'media', 'accountant', 'shareholder'] },
  { id: 'calls',      label: 'Tổng đài',        icon: PhoneCall, roles: ['marketing', 'truc_page', 'telesale', 'accountant', 'shareholder'] },
  { id: 'payroll',    label: 'Bảng lương',      icon: Wallet, roles: ['accountant', 'admin', 'shareholder'] },
  { id: 'vien_phi',   label: 'Viện phí / Vật tư', icon: Activity, roles: ['accountant', 'admin', 'dieu_duong', 'shareholder'] },

  // Bán sản phẩm — mọi nhân sự đều xem được doanh thu bán sản phẩm của nhau
  { id: 'product_sales', label: 'Bán sản phẩm', icon: ShoppingBag, roles: ['all'] },

  // CRM
  { id: 'appointments', label: 'Lịch hẹn',       icon: CalendarDays, roles: ['all'], exclude: ['designer'] },
  { id: 'service_quality', label: 'Đánh giá dịch vụ', icon: Smile, roles: ['admin', 'accountant', 'shareholder', 'cskh', 'dieu_duong'] },
  { id: 'khach_tu_van', label: 'Khách tư vấn',    icon: UserCheck, roles: ['sale_offline', 'admin'] },
  { id: 'khach_coc',    label: 'Khách Cọc',      icon: ClipboardList, roles: ['telesale', 'sale_offline', 'accountant', 'shareholder', 'marketing'] },
  { id: 'khach_bong',   label: 'Khách Bong',     icon: UserX, roles: ['telesale', 'sale_offline', 'cskh'] },

  // Phẫu thuật
  { id: 'khach_phau_thuat', label: 'Khách Phẫu thuật', icon: Activity, roles: ['dieu_duong', 'cskh', 'bac_si', 'accountant'] },
  { id: 'mo_doi_tac',    label: 'Mổ Đối Tác',       icon: Handshake, roles: ['accountant', 'admin'] },
  { id: 'hau_phau',      label: 'Hậu phẫu / CSKH', icon: ClipboardList, roles: ['dieu_duong', 'cskh', 'bac_si'] },
];

// Nhóm menu hiển thị trên sidebar (Ethics BOS). Mục nào chưa có nhóm -> nhóm "KHÁC".
export const STAFF_GROUPS = [
  { title: null, ids: ['overview'] },
  { title: 'CÁ NHÂN', ids: ['attendance', 'my_schedule', 'kpi', 'my_payroll', 'advances'] },
  // Mục cha (grp_*) chỉ để gom nhóm hiển thị kiểu Ethics BOS — quyền vẫn xét theo từng mục con.
  { title: 'KHÁCH HÀNG', ids: [
    { id: 'grp_crm', label: 'Khách hàng', icon: Database, ids: ['data_kh', 'crm_pipeline', 'khach_tu_van', 'khach_coc', 'khach_bong', 'service_quality'] },
    'appointments',
    'product_sales',
    { id: 'grp_channels', label: 'Inbox & Tổng đài', icon: Inbox, ids: ['inbox', 'calls'] },
    { id: 'grp_clinic', label: 'Phẫu thuật', icon: Activity, ids: ['khach_phau_thuat', 'mo_doi_tac', 'hau_phau'] },
  ] },
  // Marketing là 1 nhóm lớn riêng; flat = hiện thẳng các mục con (không lồng thêm mục cha "Marketing")
  { title: 'MARKETING', flat: true, ids: ['marketing'] },
  { title: 'TÀI CHÍNH', ids: ['reports', 'finance', 'pl', 'cashflow', 'payroll', 'vien_phi', 'seeding_rev', 'audit_log'] },
  { title: 'ĐÀO TẠO', ids: ['cskh_handbook', 'pro_handbook', 'proc_handbook', 'library'] },
  { title: 'SỰ KIỆN', ids: [
    { id: 'grp_event', label: 'Event', icon: PartyPopper, ids: ['event_hub', 'event_van_nghe'] },
  ] },
  { title: 'VẬN HÀNH', ids: ['tasks', 'community'] },
];

// Mọi id chức năng nằm trong 1 nhóm (kể cả bên trong mục cha grp_*)
export const groupIds = (g) => g.ids.flatMap(x => (typeof x === 'string' ? [x] : x.ids));

// Dựng menu hiển thị theo nhóm từ danh sách chức năng ĐƯỢC PHÉP.
// Mục cha chỉ có 1 con được phép -> hiện thẳng mục con (không bắt bấm mở).
export const buildMenuGroups = (allowedMenu) => {
  const find = (id) => allowedMenu.find(m => m.id === id);
  const grouped = new Set(STAFF_GROUPS.flatMap(groupIds));
  return [
    ...STAFF_GROUPS.map(g => ({
      title: g.title,
      items: g.ids.flatMap(x => {
        if (typeof x === 'string') { const m = find(x); return g.flat && m?.children ? m.children : [m]; }
        const kids = x.ids.map(find).filter(Boolean);
        if (!kids.length) return [];
        if (kids.length === 1) return [kids[0]];
        return [{ id: x.id, label: x.label, icon: x.icon, children: kids }];
      }).filter(Boolean),
    })),
    { title: 'KHÁC', items: allowedMenu.filter(m => !grouped.has(m.id)) },
  ].filter(g => g.items.length);
};

// Vai trò hiển thị trong ma trận phân quyền (admin luôn toàn quyền qua giao diện Admin)
export const MATRIX_ROLES = ['telesale', 'sale_offline', 'cskh', 'truc_page', 'marketing', 'media', 'editor', 'designer', 'seeding', 'dieu_duong', 'bac_si', 'accountant', 'shareholder'];

// Chức năng nhạy cảm (tài chính / lương) — đánh dấu khoá như Ethics
export const SENSITIVE = new Set(['finance', 'pl', 'cashflow', 'payroll', 'vien_phi', 'mo_doi_tac', 'seeding_rev', 'ads_report', 'audit_log', 'reports']);

// Danh sách phẳng mọi chức năng (kèm nhóm cha nếu là mục con)
// (bỏ các lối tắt sameAs — chúng theo quyền của chức năng gốc)
export const flatModules = () => FULL_MENU.flatMap(m => (m.children ? m.children.map(c => ({ ...c, parent: m.label })) : [m])).filter(m => !m.sameAs);

// Quyền MẶC ĐỊNH của 1 vai trò với 1 chức năng
export const defaultGrant = (role, m) =>
  !!role && (m.roles?.includes('all') || m.roles?.includes(role)) && !(m.exclude && m.exclude.includes(role));

// overrides: Map 'role|module' -> boolean
export const overrideKey = (role, module) => `${role}|${module}`;
export const effectiveGrant = (role, m, overrides) => {
  const k = overrideKey(role, m.sameAs || m.id);
  return overrides?.has(k) ? overrides.get(k) : defaultGrant(role, m);
};

// Quyền của 1 NHÂN SỰ (role + role_2) với 1 chức năng.
// Không có ô ghi đè nào cho các vai trò của người này -> giữ NGUYÊN logic cũ
// (để bảng trống = hành vi y hệt trước khi có phân quyền).
export const userCanModule = (profile, m, overrides) => {
  const roles = [profile?.role, profile?.role_2].filter(Boolean);
  if (profile?.position === 'Outsource' && OUTSOURCE_HIDE.includes(m.id)) return false;
  const hasOverride = roles.some(r => overrides?.has(overrideKey(r, m.sameAs || m.id)));
  if (!hasOverride) {
    return (m.roles?.includes('all') || roles.some(r => m.roles?.includes(r)))
      && !(m.exclude && roles.some(r => m.exclude.includes(r)));
  }
  return roles.some(r => effectiveGrant(r, m, overrides));
};
