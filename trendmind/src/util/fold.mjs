// Chuẩn hoá văn bản để so khớp thuật ngữ (dùng chung b2a + scoring). Chống lách bằng ký tự vô hình, dấu, fullwidth, chữ giống Latin.
// Chữ giống Latin (Cyrillic/Greek) -> Latin, áp dụng sau khi hạ chữ thường.
export const CONFUSABLES = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ј': 'j', 'ԁ': 'd', 'ѕ': 's', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w',
  'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h', 'ӏ': 'l', 'ɡ': 'g', 'đ': 'd',
  'α': 'a', 'ε': 'e', 'ο': 'o', 'ρ': 'p', 'ν': 'v', 'τ': 't', 'ι': 'i', 'κ': 'k', 'υ': 'u', 'χ': 'x', 'β': 'b',
};

// Chuẩn hoá để khớp thuật ngữ: NFKC; mọi gạch (\p{Pd}, U+2212, U+2011) -> '-'; bỏ \p{Cf}, U+180E, U+034F; hạ chữ thường;
// đồng nhất chữ giống Latin; NFD rồi bỏ dấu kết hợp \p{M}; '_' '.' '·' -> khoảng trắng; gộp khoảng trắng và "gạch có khoảng trắng".
export const foldForMatch = (s) => {
  let t = String(s ?? '').normalize('NFKC')
    .replace(/[\p{Pd}\u2212\u2011]/gu, '-')
    .replace(/[\p{Cf}\u180E\u034F]/gu, '')
    .toLowerCase();
  t = [...t].map((ch) => CONFUSABLES[ch] ?? ch).join('');
  return t.normalize('NFD').replace(/\p{M}/gu, '').replace(/[_.\u00B7]/g, ' ')
    .replace(/[\s\u0085]+/g, ' ').replace(/\s*-\s*/g, '-').trim();
};

