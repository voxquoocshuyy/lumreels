"""Mốc câu đọc và phụ đề cho cảnh, tính từ voice-report.json.
Dùng: .venv/bin/python tools/video/timeline.py <job> [--end 59.2]
Ghi <job>/timeline.json: {"S":[giây bắt đầu từng câu],"caps":[[từ,đến,chữ]],"lines":[...],"end":giây}
Khoảng nghỉ giữa câu tự co giãn (tối đa 1,5 lần) để lời đọc kết thúc muộn nhất ở --end. D = độ dài video."""
import json, math, re, sys, argparse, os
import numpy as np, soundfile as sf

MAXC = 22
# từ ghép không được cắt đôi giữa hai phụ đề; gặp từ mới bị cắt thì thêm vào đây
GLUE = {tuple(x.split()) for x in """vân tay|điện thoại|hàng trăm|hàng chục|nghiên cứu|khuôn mặt|thông minh|trí thông|kiểm chứng|kiểm tra|tài khoản|khoản chính|chính thức|
người quen|gây hại|có thể|thể gây|có vẻ|vẻ không|đăng đầu|nhiều việc|gõ bừa|phối hợp|của họ|người thợ|đã soát|quá ít|bàn tay|bàn phím|mật khẩu|gia đình|ngân hàng|công an|giọng nói|người thân|
trung tâm|nhà máy|máy điện|máy chủ|câu trả|trả lời|thìa canh|ba thìa|chai nước|nửa lít|lượt xem|triệu lượt|bình luận|sóng não|đo sóng|chi tiết|chuyên gia|gia khác|làm mát|giọt nước|năm giọt|bạn bè|
tương tự|giám sát|cố tình|nhân viên|đồng nghiệp|bản gốc|bài mẫu|đúng số|số bạn|đã lưu|hồi nhỏ|con mèo|tin nhắn|công bố|tự công|thế giới|cả thế|áy náy|đời cũ|một chai|hai nghìn|nghìn câu|tiếng gõ|làm mới|mới thật|
thật sự|sự có|có ích|cảnh báo|ngay trước|gặp nạn|đang gặp|tiền gấp|vay tiền|chỉ khoảng|đại học|học MIT|các vùng|vùng não|đúng hai|hai chữ|bỏ mất|thợ xây|quá giỏi|nhóm chat|kẻ gian|hãng làm|làm ra|đoán trúng|lần thử|giúp AI""".replace('\n', '').split('|')}
cut = lambda parts: sum((a[-1].strip('.,:?!').lower() if a[-1] != 'MIT' else a[-1], b[0].strip('.,:?!')) in GLUE for a, b in zip(parts, parts[1:]))
def split(ws):
    """Tách một câu thành các cụm phụ đề cân nhau, không để rơi một tiếng lẻ."""
    groups, cur = [], []
    for w in ws:
        cur.append(w)
        if w[-1] in '.?!:,' : groups.append(cur); cur = []
    if cur: groups.append(cur)
    m = [groups[0]]
    for g in groups[1:]:
        if len(' '.join(m[-1] + g)) <= MAXC and m[-1][-1][-1] in ',:': m[-1] = m[-1] + g
        else: m.append(g)
    out = []
    for g in m:
        n = max(1, math.ceil(len(' '.join(g)) / MAXC))
        keep = None
        while True:
            best = None
            def rec(i, k, acc):
                nonlocal best
                if k == 1:
                    parts = acc + [g[i:]]; L = [len(' '.join(p)) for p in parts]
                    cost = max(L) - min(L) + 40 * cut(parts)
                    if max(L) <= MAXC + 1 and (best is None or cost < best[0]): best = (cost, parts)
                    return
                for j in range(i + 1, len(g) - k + 2):
                    if len(' '.join(g[i:j])) > MAXC + 1: break
                    rec(j, k - 1, acc + [g[i:j]])
            rec(0, n, [])
            if best and (keep is None or best[0] < keep[0]): keep = best
            if (keep and (keep[0] < 40 or n > math.ceil(len(' '.join(g)) / MAXC))) or n >= len(g): break
            n += 1
        out += keep[1] if keep else [g]
    return out
def weight(w):
    x = w.strip('.,:?!')
    if re.fullmatch(r'\d+', x): return max(1, len(x) + (1 if len(x) > 1 else 0))
    return {'AI': 2, 'ChatGPT': 4, 'OpenAI': 4, 'MIT': 3, 'Tesla': 2, 'Google': 2, 'Anthropic': 3, 'Elon': 2, 'video': 2, 'clip': 1}.get(x, 1)

def main():
    a = argparse.ArgumentParser(); a.add_argument('job'); a.add_argument('--end', type=float, default=58.4); o = a.parse_args()
    r = json.load(open(os.path.join(o.job, 'voice-report.json')))['lines']
    base = [0.05]
    for i in range(1, len(r)):
        t, p = r[i]['text'], r[i - 1]['text']
        base.append(0.75 if t.startswith('Khoan đã') else 0.3 if re.match(r'(Một|Hai|Ba):', t) else 0.55 if p.endswith('?') else 0.4)
    talk = sum(x['dur'] for x in r); k = (o.end - 0.05 - talk) / sum(base[1:])
    if k < 0.5: sys.exit(f'lời đọc {talk:.1f}s quá dài cho {o.end}s')
    k = min(k, 1.5)  # lời ngắn thì video ngắn, không kéo dài khoảng lặng
    t, S, C = 0, [], []
    for i, x in enumerate(r):
        t += base[i] * (k if i else 1); S.append(round(t, 2))
        w, sr = sf.read(os.path.join(o.job, 'audio', x['file'])); w = w if w.ndim == 1 else w.mean(1); n = int(sr * .02)
        e = np.array([20 * np.log10(np.sqrt(np.mean(w[j:j + n] ** 2)) + 1e-6) for j in range(0, len(w) - n + 1, n)]) > -40
        cum = np.cumsum(e) * .02; tot = cum[-1]; at = lambda f: float(np.searchsorted(cum, f * tot - 1e-6) * .02)
        ws = x['text'].split(); W = sum(map(weight, ws)); q = 0; ch = split(ws)
        for c in ch:
            s = at(q / W) if q else 0; q += sum(map(weight, c)); C.append([round(t + s, 2), round(t + (at(q / W) if q < W else x['dur']), 2), ' '.join(c)])
        t += x['dur']
    for i in range(len(C) - 1):
        if 0 < C[i + 1][0] - C[i][1] < .45: C[i][1] = C[i + 1][0]
    C[-1][1] = round(C[-1][1] + .4, 2); D = round(min(60, t + 1.6), 1)
    json.dump({'S': S, 'caps': C, 'lines': [x['text'] for x in r], 'end': round(t, 2), 'D': D}, open(os.path.join(o.job, 'timeline.json'), 'w'), ensure_ascii=False)
    print(f'nghỉ x{k:.2f}, hết {t:.2f}s, video {D}s'); [print(i, s, x['text']) for i, (s, x) in enumerate(zip(S, r))]; print(' | '.join(c[2] for c in C))
main()
