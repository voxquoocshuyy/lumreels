"""Đọc (VieNeu) và nghe lại (faster-whisper), chạy trên máy.

  python tools/voice/speech.py takes <in.json>   in: {"voice","outDir","model","items":[{"id","say","takes","from"}]}
  python tools/voice/speech.py hear  <in.json>   in: {"model","files":[...]}
Mỗi kết quả in một dòng JSON.

VieNeu hay nuốt tiếng đầu tiên của đoạn âm: luôn đọc kèm câu mồi LEAD rồi cắt bỏ ở khoảng lặng sau câu mồi.
"""
import json
import os
import subprocess
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
SR = 16000
LEAD = "Xin chào các bạn. "


def load(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32)


def asr(model):
    from faster_whisper import WhisperModel

    _cpu["path"] = model
    if sys.platform == "darwin":
        try:  # nhanh khoảng 1,6 lần CPU trên Apple Silicon
            return WhisperModel(model, device="mps", compute_type="default")
        except Exception as e:  # noqa: BLE001
            print(f"không dùng được MPS, chuyển CPU: {e}", file=sys.stderr)
    return WhisperModel(model, device="cpu", compute_type="int8", cpu_threads=min(8, os.cpu_count() or 4))


_cpu = {}


def cpu_asr():
    if "m" not in _cpu:
        from faster_whisper import WhisperModel

        _cpu["m"] = WhisperModel(_cpu["path"], device="cpu", compute_type="int8", cpu_threads=min(8, os.cpu_count() or 4))
    return _cpu["m"]


def hear(m, a):
    pad = np.zeros(SR // 4, np.float32)
    x = np.concatenate([pad, a, pad])
    opt = {"language": "vi", "beam_size": 5, "condition_on_previous_text": False}
    try:
        segs = list(m.transcribe(x, word_timestamps=True, **opt)[0])
    except (IndexError, RuntimeError) as e:  # GPU của máy Mac (MPS) thỉnh thoảng hỏng với file dài
        print(f"nghe bằng GPU lỗi, chuyển CPU: {e}", file=sys.stderr)
        segs = list(cpu_asr().transcribe(x, word_timestamps=True, **opt)[0])
    words = [{"w": w.word.strip(), "s": max(0.0, w.start - 0.25), "e": max(0.0, w.end - 0.25), "p": round(w.probability, 2)} for s in segs for w in s.words]
    return " ".join(s.text.strip() for s in segs), words


def level(a, n=160):
    k = len(a) // n
    return 20 * np.log10(np.sqrt(np.mean(a[: k * n].reshape(k, n) ** 2, axis=1)) + 1e-6)


def cut_points(a):
    """(giây đầu, giây cuối) của lời thật, hoặc None. Câu mồi dài 0,6-1,5s, sau nó là khoảng lặng >= 80ms.
    Cắt nhầm thì câu mồi còn sót hoặc lời bị mất, và bước nghe lại sẽ báo sai."""
    q = level(a) < -42
    i, start = 55, None
    while i < min(len(q), 230):
        if q[i]:
            j = i
            while j < len(q) and q[j]:
                j += 1
            if j - i >= 8:
                start = j
                break
            i = j
        else:
            i += 1
    if start is None or start >= len(q) - 20:
        return None
    end = len(q)
    while end > start and q[end - 1]:
        end -= 1
    k = end  # tiếng thừa: mẩu < 0,35s đứng sau khoảng lặng >= 0,3s ở cuối
    while k > start and not q[k - 1]:
        k -= 1
    g = k
    while g > start and q[g - 1]:
        g -= 1
    tail = end - k < 35 and k - g >= 30
    return max(0.0, start / 100 - 0.05), min(len(a) / SR, end / 100 + 0.06), (min(len(a) / SR, g / 100 + 0.06) if tail else None)


def takes(cfg):
    from vieneu import Vieneu

    tts, m = Vieneu(), asr(cfg["model"])
    os.makedirs(cfg["outDir"], exist_ok=True)
    for it in cfg["items"]:
        for k in range(it.get("from", 0), it.get("from", 0) + it["takes"]):
            raw = os.path.join(cfg["outDir"], f"{it['id']}-{k}.raw.wav")
            out = raw.replace(".raw.wav", ".wav")
            tts.save(tts.infer(LEAD + it["say"], voice=cfg["voice"], temperature=cfg.get("temperature", 0.8)), raw)
            a = load(raw)
            c = cut_points(a)
            if c is None:
                print(json.dumps({"id": it["id"], "take": k, "ok": False, "error": "không tách được câu mồi"}, ensure_ascii=False), flush=True)
                continue
            for e in [c[1]] if c[2] is None else [c[1], c[2]]:  # có mẩu cuối đáng ngờ: thử cả hai cách cắt
                s = c[0]
                fade = f"afade=t=in:d=0.01,afade=t=out:st={max(0, e - s - 0.04):.3f}:d=0.04"
                dst = out if e == c[1] else out.replace(".wav", "t.wav")
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{s:.3f}", "-to", f"{e:.3f}", "-i", raw, "-af", fade, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", dst], check=True)
                b = load(dst)
                text, words = hear(m, b)
                print(json.dumps({"id": it["id"], "take": k, "ok": True, "file": dst, "dur": round(len(b) / SR, 3), "heard": text, "minProb": min([x["p"] for x in words] or [0]), "tailCut": e != c[1]}, ensure_ascii=False), flush=True)


def main():
    with open(sys.argv[2], encoding="utf-8") as f:
        cfg = json.load(f)
    if sys.argv[1] == "takes":
        return takes(cfg)
    m = asr(cfg["model"])
    for p in cfg["files"]:
        a = load(p)
        text, words = hear(m, a)
        print(json.dumps({"file": p, "dur": round(len(a) / SR, 3), "heard": text, "words": words}, ensure_ascii=False), flush=True)


main()
