// Xử lý CHỮ dịch vụ (không phụ thuộc giao diện): bỏ dấu để so khớp, tách "Gọt hàm - nâng ngực" thành từng dịch vụ.
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

export const splitServices = (s) => String(s || '')
  .split(/\s*[,;+/|·&\n]\s*|\s+-\s*|\s*-\s+|\s+và\s+/i)
  .map(x => x.trim().replace(/^[-–.\s]+|[-–.\s]+$/g, ''))
  .filter(x => x.length >= 2);
