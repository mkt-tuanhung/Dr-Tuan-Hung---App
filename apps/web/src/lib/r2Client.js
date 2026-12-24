// ============================================================
// r2Client — upload qua Edge Function `r2-upload` (proxy), không chứa secret.
// Trình duyệt gửi file (FormData) cho function → function tự đẩy lên R2.
// Hàm uploadToR2(file, folder) giữ NGUYÊN chữ ký + giá trị trả về (URL công khai).
// ============================================================
import { supabase } from '@/lib/supabaseClient';

export const R2_PUBLIC_URL = import.meta.env.VITE_R2_PUBLIC_URL;

// Nén/thu nhỏ ảnh trước khi upload (ảnh chụp điện thoại rất nặng -> đẩy qua Edge Function dễ lỗi).
// Trả về File JPEG nhỏ gọn; nếu không nén được thì giữ nguyên file gốc.
export const compressImage = async (file, { maxDim = 1600, quality = 0.82 } = {}) => {
  const t = (file?.type || '').toLowerCase();
  if (!t.startsWith('image/') || t === 'image/svg+xml' || t === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    let { width, height } = bmp;
    if (Math.max(width, height) > maxDim) {
      const s = maxDim / Math.max(width, height);
      width = Math.round(width * s); height = Math.round(height * s);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
    bmp.close?.();
    // PNG giữ nguyên PNG để BẢO TOÀN NỀN TRONG SUỐT (đổi sang JPEG là mất kênh alpha,
    // ảnh cầu thủ tách nền sẽ bị nền đen/trắng). Các định dạng khác nén JPEG như cũ.
    const isPng = t === 'image/png';
    const blob = await new Promise(res => isPng ? canvas.toBlob(res, 'image/png') : canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file; // không nhỏ hơn thì giữ nguyên
    return isPng
      ? new File([blob], (file.name || 'image').replace(/\.\w+$/, '') + '.png', { type: 'image/png' })
      : new File([blob], (file.name || 'image').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file; // trình duyệt cũ / lỗi -> giữ nguyên
  }
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Ảnh (trừ SVG) / video / PDF — giống danh sách r2-upload cho phép
const isAllowedType = (t = '') => (t.startsWith('image/') && t !== 'image/svg+xml') || t.startsWith('video/') || t === 'application/pdf';

// PUT thẳng lên R2 bằng link ký sẵn, có hạn giờ để không treo khi mạng chập chờn
const putPresigned = async (file, folder, timeoutMs = 60000) => {
  const { data, error } = await supabase.functions.invoke('r2-presign', { body: { folder, filename: file.name || 'file' } });
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const put = await fetch(data.uploadUrl, { method: 'PUT', body: file, signal: ctl.signal });
    if (!put.ok) throw new Error('R2 từ chối (HTTP ' + put.status + ')');
  } finally { clearTimeout(timer); }
  return data.publicUrl;
};

// Cách cũ: gửi file qua Edge Function r2-upload (proxy)
const putViaFunction = async (file, folder) => {
  const form = new FormData();
  form.append('file', file);
  form.append('folder', folder);
  const { data, error } = await supabase.functions.invoke('r2-upload', { body: form });
  if (error) throw new Error(error.message);
  if (data?.error) { const e = new Error(data.error); e.final = true; throw e; }   // lỗi do server trả về: không thử lại
  return data.publicUrl;
};

// Ảnh tải THẲNG lên R2 (link ký sẵn) — file không phải đi qua Edge Function nên ít đứt khi sóng yếu/ảnh nặng.
// Lỗi thì thử lại giãn cách, cuối cùng mới lùi về cách cũ qua r2-upload. Giữ NGUYÊN chữ ký + giá trị trả về (URL công khai).
export const uploadToR2 = async (file, folder = 'avatars') => {
  const toSend = await compressImage(file);
  const type = (toSend.type || '').toLowerCase();
  if (!isAllowedType(type)) throw new Error('Loại file không được phép: ' + (toSend.type || 'không rõ'));
  let lastErr = null;
  for (const wait of [0, 1200, 3000]) {
    if (wait) await sleep(wait);
    try { return await putPresigned(toSend, folder); } catch (e) { lastErr = e; }
  }
  try { return await putViaFunction(toSend, folder); } catch (e) {
    if (e.final) throw new Error('Upload thất bại: ' + e.message);
    lastErr = e;
  }
  const net = /failed to send|fetch|network|abort|load failed/i.test(lastErr?.message || '');
  throw new Error(net
    ? 'Không gửi được ảnh — mạng đang yếu hoặc mất kết nối. Kiểm tra Wi-Fi/4G rồi bấm Lưu lại.'
    : 'Upload thất bại: ' + (lastErr?.message || 'không rõ lỗi'));
};

// Upload THẲNG lên R2 qua presigned URL (không qua Edge Function) — dùng cho file lớn
// như audio chất lượng cao, không vướng giới hạn dung lượng. Trả về URL công khai.
export const uploadViaPresign = async (file, folder = 'misc') => {
  const { data, error } = await supabase.functions.invoke('r2-presign', { body: { folder, filename: file.name } });
  if (error) throw new Error('Không lấy được link tải lên: ' + error.message);
  if (data?.error) throw new Error(data.error);
  const put = await fetch(data.uploadUrl, { method: 'PUT', body: file });
  if (!put.ok) throw new Error('Tải lên R2 thất bại (HTTP ' + put.status + ')');
  return data.publicUrl;
};

// Như uploadViaPresign nhưng báo % tiến độ (XHR) — dùng cho file lớn (video, PDF).
export const uploadViaPresignWithProgress = async (file, folder = 'misc', onProgress = () => {}) => {
  const { data, error } = await supabase.functions.invoke('r2-presign', { body: { folder, filename: file.name } });
  if (error) throw new Error('Không lấy được link tải lên: ' + error.message);
  if (data?.error) throw new Error(data.error);
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', data.uploadUrl);
    if (file.type) xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Tải lên R2 thất bại (HTTP ' + xhr.status + ')')));
    xhr.onerror = () => reject(new Error('Mất kết nối khi tải lên'));
    xhr.send(file);
  });
  return data.publicUrl;
};
