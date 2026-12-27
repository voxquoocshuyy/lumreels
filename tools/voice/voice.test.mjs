import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareLine, numToVi, tokens, tooFast } from './match.mjs';
import { PENDING, REPORT, accept, approve, gateProblems, loadReport, markPending, saveReport, sha, videoFile } from './gate.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.mjs');
const ok = (a, b, al) => compareLine(a, b, al).ok;

test('lỗi thật của video 02 và 03 phải bị bắt', () => {
  for (const [want, heard] of [
    ['Ba: đọc điều khoản ngân hàng của bạn.', 'Đọc điều khoản ngân hàng của bạn'],
    ['AI agent đặt lệnh, coi như chính bạn cho phép.', 'Ai ái ơn đặt lệnh, coi như chính bạn cho phép.'],
    ['AI có hay mua nhầm không?', 'Ê, có hay mua nhầm không?'],
    ['Mua được rồi, nhưng chưa nên thả tay.', 'Ôi được rồi, nhưng chưa nên thả tay.'],
    ['giao dịch do agent thực hiện chưa tới 0,5%.', 'Giao dịch do Asian thực hiện chưa tới 0,5%.'],
    ['Hai ngân hàng lớn ở Mỹ đã ghi sẵn câu trả lời: bạn.', 'Hai ngân hàng lớn ở Mỹ đã ghi sẵn câu trả lời.'],
    ['Đừng vội trả tiền làm GEO.', 'Đừng vội trả tiền làm duy yêu.'],
    ['AI agent tự đi mua hàng, thật tới đâu?', 'Ây ai ấy trên tự đi mua hàng, thật tới đầu.'],
  ]) assert.equal(ok(want, heard), false, heard);
});
test('"AI" nghe ra từ hỏi "ai" là sai, và ngược lại', () => {
  assert.equal(ok('AI mua nhầm hàng, ai trả tiền?', 'Ai mua nhầm hàng, ai trả tiền?'), false);
  assert.equal(ok('AI mua nhầm hàng, ai trả tiền?', 'AI mua nhầm hàng, AI trả tiền?'), false);
  for (const h of ['AI mua nhầm hàng, ai trả tiền?', 'A.I. mua nhầm hàng ai trả tiền', 'Ây ai mua nhầm hàng, ai trả tiền?']) assert.equal(ok('AI mua nhầm hàng, ai trả tiền?', h), true, h);
});
test('số viết bằng chữ hay bằng số đều khớp, số sai thì bắt', () => {
  assert.equal(ok('Ba: đọc điều khoản.', '3. Đọc điều khoản.'), true);
  assert.equal(ok('Gần 43% lượt bị trượt.', 'gần bốn mươi ba phần trăm lượt bị trượt'), true);
  assert.equal(ok('chưa tới 0,5%.', 'chưa tới không phẩy năm phần trăm'), true);
  assert.equal(ok('chưa tới 0,5%.', 'chưa tới 0.5%'), true);
  assert.equal(ok('Gần 43% lượt', 'Gần 40% lượt'), false);
  assert.equal(ok('chưa tới 0,5%.', 'chưa tới 5%'), false);
  assert.equal(numToVi(22), 'hai mươi hai'); assert.equal(numToVi(105), 'một trăm lẻ năm'); assert.equal(numToVi(2024), 'hai nghìn không trăm hai mươi bốn');
  assert.deepEqual(tokens('hai mươi tư'), tokens('24'));
});
test('phụ âm giọng này đọc y hệt nhau thì không tính sai; khác thanh, khác vần vẫn bắt', () => {
  assert.equal(ok('Một: bắt chước người.', 'Một bắt trước người'), true); assert.equal(ok('sinh', 'xinh'), true); assert.equal(ok('gia', 'da'), true);
  assert.equal(ok('gì', 'dì'), false); assert.equal(ok('chước', 'chướt'), false); assert.equal(ok('cưới mình nhé', 'cưới mình nhá'), false); assert.equal(ok('bật', 'mật'), false); assert.equal(ok('ra', 'da'), false);
});
test('tên riêng chỉ khớp theo alias đã khai', () => {
  assert.equal(ok('Citi cũng vậy', 'City cũng vậy'), false);
  assert.equal(ok('Citi cũng vậy', 'City cũng vậy', { Citi: ['City'] }), true);
  assert.equal(ok('Citi cũng vậy', 'CD cũng vậy', { Citi: ['City'] }), false);
});
test('lời rỗng, thiếu, thừa', () => {
  assert.equal(ok('', ''), false); assert.equal(ok('Khoan đã.', ''), false); assert.equal(ok('Khoan đã.', 'Xin chào các bạn khoan đã'), false);
  assert.deepEqual(compareLine('một hai ba', 'một ba').missing, ['hai']);
  assert.equal(tooFast('Không cần gì cả đâu nhé', 0.5), true); assert.equal(tooFast('Không cần gì cả', 1), false);
});

function job(t, lines = [{ text: 'Khoan đã.', heard: 'Khoan đã.', ok: true }]) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'scene')); fs.mkdirSync(path.join(d, 'audio')); fs.writeFileSync(path.join(d, 'job.json'), '{}');
  fs.writeFileSync(path.join(d, 'scene', 'audio.json'), JSON.stringify({ voice: { speaker: 'A', lines: lines.map((l, i) => ({ t: i, text: l.text })) } }));
  saveReport(d, { speaker: 'A', aliases: {}, lines: lines.map((l, i) => { const f = `v${i}.wav`; fs.writeFileSync(path.join(d, 'audio', f), `am thanh ${i}`); return { ...l, file: f, dur: 1, sha: sha(path.join(d, 'audio', f)) }; }) });
  return d;
}
test('cổng: chặn khi chưa kiểm, chưa xác nhận; mở khi người xác nhận', (t) => {
  const d = job(t); assert.match(gateProblems(d).join(), /chưa có người nghe/);
  approve(d, 'Huy'); assert.deepEqual(gateProblems(d), []);
  fs.rmSync(path.join(d, REPORT)); assert.match(gateProblems(d).join(), /chưa kiểm giọng đọc/);
});
test('cổng: đổi file, đổi lời hoặc đổi giọng sau xác nhận thì chặn lại', (t) => {
  const d = job(t); approve(d, 'Huy'); const w = path.join(d, 'audio', 'v0.wav'), s = path.join(d, 'scene', 'audio.json'), keep = fs.readFileSync(s, 'utf8');
  fs.writeFileSync(s, keep.replace('Khoan đã.', 'Khoan nào.')); assert.match(gateProblems(d).join(), /khác lời đã kiểm/);
  fs.writeFileSync(s, keep.replace('"A"', '"B"')); assert.match(gateProblems(d).join(), /giọng trong audio\.json/); fs.writeFileSync(s, keep);
  fs.writeFileSync(w, 'khac'); assert.match(gateProblems(d).join(), /đã đổi sau khi kiểm/);
  const r = loadReport(d); r.lines[0].sha = sha(w); saveReport(d, r); assert.match(gateProblems(d).join(), /cần nghe lại/);
  fs.rmSync(w); assert.match(gateProblems(d).join(), /mất file/);
});
test('câu máy nghe sai: không xác nhận được cho tới khi người chấp nhận kèm lý do', (t) => {
  const d = job(t, [{ text: 'Citi cũng vậy', heard: 'CD cũng vậy', ok: false }]);
  assert.throws(() => approve(d, 'Huy'), /còn 1 câu/); assert.throws(() => accept(d, 1, 'Huy', ''), /lý do/); assert.throws(() => accept(d, 9, 'Huy', 'x'), /không có câu/);
  accept(d, 1, 'Huy', 'tên riêng, tôi nghe đúng'); approve(d, 'Huy'); assert.deepEqual(gateProblems(d), []);
});
test('máy không được tự xác nhận thay người', (t) => {
  const d = job(t); for (const n of ['', 'Claude', 'AI agent', 'bot', 'auto', undefined]) assert.throws(() => approve(d, n), /tên người/, String(n));
});
test('báo cáo hỏng thì báo lỗi, không cho qua', (t) => { const d = job(t); fs.writeFileSync(path.join(d, REPORT), '{'); assert.throws(() => gateProblems(d), /hỏng/); });
test('video không lời đọc thì không chặn', (t) => { const d = job(t); fs.writeFileSync(path.join(d, 'scene', 'audio.json'), '{"voice":null}'); assert.deepEqual(gateProblems(d), []); });
test('CLI: gate và render thoát 1 khi chưa xác nhận, không gọi render', (t) => {
  const d = job(t); for (const c of ['gate', 'render']) { const r = spawnSync(process.execPath, [CLI, c, d], { encoding: 'utf8' }); assert.equal(r.status, 1, c); assert.match(r.stderr, /CHƯA ĐƯỢC RENDER/); }
  assert.equal(fs.existsSync(path.join(d, 'out.mp4')), false); approve(d, 'Huy'); assert.equal(spawnSync(process.execPath, [CLI, 'gate', d]).status, 0);
});
test('chờ nghe: chỉ bỏ qua đúng một điều kiện là người chưa nghe, cổng final vẫn khoá', (t) => {
  const d = job(t); assert.deepEqual(gateProblems(d, { pending: true }), []); assert.match(gateProblems(d).join(), /chưa có người nghe/);
  const b = job(t, [{ text: 'Khoan đã.', heard: 'Khoan đá.', ok: false }]); assert.match(gateProblems(b, { pending: true }).join(), /máy nghe ra/);
  approve(d, 'Huy'); fs.writeFileSync(path.join(d, 'audio', 'v0.wav'), 'khac'); const r = loadReport(d); r.lines[0].sha = sha(path.join(d, 'audio', 'v0.wav')); saveReport(d, r);
  assert.deepEqual(gateProblems(d, { pending: true }), []); assert.match(gateProblems(d).join(), /cần nghe lại/);
});
test('chờ nghe: file mang tên riêng, chỉ người xác nhận mới đổi thành out.mp4', (t) => {
  const d = job(t), out = path.join(d, 'out.mp4'), wait = path.join(d, PENDING); fs.writeFileSync(out, 'phim');
  markPending(d); assert.equal(fs.existsSync(out), false); assert.equal(fs.readFileSync(wait, 'utf8'), 'phim'); assert.equal(videoFile(d), wait);
  assert.throws(() => approve(d, 'Claude'), /tên người/); assert.equal(fs.existsSync(wait), true);
  fs.writeFileSync(out, 'phim tron lai'); markPending(d); assert.equal(fs.readFileSync(wait, 'utf8'), 'phim tron lai');
  approve(d, 'Huy'); assert.equal(fs.readFileSync(out, 'utf8'), 'phim tron lai'); assert.equal(fs.existsSync(wait), false); assert.equal(videoFile(d), out);
});
test('alias chứa chính tên gốc khi bỏ dấu cách không bị thay hai lần', () => {
  const al = { ChatGPT: ['Chat GPT'], OpenAI: ['Open AI'] };
  assert.equal(ok('Nhóm một dùng ChatGPT.', 'Nhóm một dùng chat GPT.', al), true); assert.equal(ok('AI của OpenAI', 'AI của Open AI', al), true);
  assert.equal(ok('Nhóm một dùng ChatGPT.', 'Nhóm một dùng chat GP.', al), false);
});
test('dấu chấm hàng nghìn kiểu Việt là một số nguyên', () => {
  assert.equal(ok('gần hai nghìn câu', 'gần 2.000 câu'), true); assert.equal(ok('gần hai nghìn câu', 'gần 3.000 câu'), false); assert.equal(ok('chưa tới 0,5%', 'chưa tới 0.5%'), true);
});
