// Tiện ích đo thời gian cho test "tuyến tính / không treo": lấy MIN của vài lần chạy để loại nhiễu do máy bận
// (lần chậm do bị tranh CPU không phản ánh độ phức tạp thuật toán). Không nới ngưỡng, chỉ giảm nhiễu.
export const msOf = (fn) => { const t0 = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t0) / 1e6; };
export const bestMs = (fn, runs = 3) => { let b = Infinity; for (let i = 0; i < runs; i++) b = Math.min(b, msOf(fn)); return b; };
/** Chạy `attempt()` (trả {ok, msg}) tối đa `tries` lần; đạt ngay khi một lần ok. Lỗi thật (độ phức tạp sai) thì lần nào cũng hỏng. */
export const eventually = (attempt, tries = 3) => { let last; for (let i = 0; i < tries; i++) { last = attempt(); if (last.ok) return last; } return last; };
