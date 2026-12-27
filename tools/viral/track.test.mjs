import test from 'node:test';
import assert from 'node:assert/strict';
import { median, parseCsv, report, variety } from './track.mjs';

const V = (n, o = {}) => ({ video: String(n), format: 'kiem-chung', ket: 'mot-hai', giay: '55', tru_cot: 'AI News', ...o });
const M = (n, o = {}) => ({ video: String(n), moc: '7d', luot_xem: '1000', dung_xem_pct: '60', xem_tb_pct: '70', dang_ky_moi: '2', ...o });

test('CSV: ô có nháy, dòng trống, CRLF; lệch số cột thì báo dòng', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,"x, ""y"""\r\n\r\n2,\r\n'), [{ a: '1', b: 'x, "y"' }, { a: '2', b: '' }]);
  assert.throws(() => parseCsv('a,b\n1'), /dòng 2/);
});
test('trung vị không bị một video nổ kéo lên, bỏ qua ô trống', () => {
  assert.equal(median([1000, 1100, 900, 1050, 900000]), 1050); assert.equal(median([1, 2, 3, 4]), 2.5); assert.equal(median([]), null); assert.equal(median([null, 5]), 5);
});
test('nhóm dưới 5 video: không kết luận', () => {
  const vs = [1, 2, 3, 4].map((n) => V(n)), r = report(vs, vs.map((v) => M(v.video)));
  assert.equal(r.groups.find((g) => g.by === 'format').enough, false); assert.equal(r.groups.find((g) => g.by === 'format').verdict, 'chưa đủ 5 video');
});
test('đủ 5 video thì so với ngưỡng thử nghiệm; chỉ dùng đúng mốc', () => {
  const vs = [1, 2, 3, 4, 5].map((n) => V(n)), ms = vs.map((v) => M(v.video, { dung_xem_pct: '72', xem_tb_pct: '88', dang_ky_moi: '6' }));
  const g = report(vs, [...ms, M(1, { moc: '24h', luot_xem: '9' })]).groups.find((x) => x.by === 'format'); assert.equal(g.n, 5); assert.equal(g.views, 1000); assert.equal(g.subsPer1k, 6); assert.equal(g.verdict, 'đáng làm tiếp');
  assert.equal(report(vs, vs.map((v) => M(v.video, { dung_xem_pct: '40' }))).groups[0].verdict, 'dưới mức khởi điểm');
  assert.equal(report(vs, vs.map((v) => M(v.video, { dung_xem_pct: '' }))).groups[0].verdict, 'thiếu số đo');
});
test('chỉ số của video lạ, mốc lạ, hoặc không phải số thì báo lỗi', () => {
  assert.throws(() => report([V(1)], [M(9)]), /video 9/); assert.throws(() => report([V(1)], [M(1, { moc: '3d' })]), /mốc/); assert.throws(() => report([V(1)], [M(1, { luot_xem: '1,2k' })]), /luot_xem/);
  assert.throws(() => report([V(1)], [M(1), M(1)]), /trùng/);
});
test('cảnh báo lặp khung trong 5 video gần nhất', () => {
  const same = [1, 2, 3, 4, 5].map((n) => V(n)); assert.equal(variety(same).length, 3);
  const mix = [V(1), V(2, { format: 'demo', giay: '30', ket: 'cau-treo' }), V(3), V(4, { ket: 'viec-lam' }), V(5, { giay: '25' })]; assert.deepEqual(variety(mix), []);
  assert.deepEqual(variety([V(1), V(2)]), []);
});
