// TRENDMIND dashboard (vanilla). Mọi dữ liệu động chèn bằng textContent / createTextNode, không dùng API chèn HTML.
import { createErrorState, performAction } from './source-actions.js';
const $ = (s) => document.querySelector(s);
const LATER = 'Chưa có (milestone sau)';

// Mỗi màn: route hash, nhãn, screen (tên màn), render (null = placeholder).
const SCREENS = [
  { screen: 'overview', hash: '#/overview', label: 'Tổng quan', key: 'o' },
  { screen: 'radar', hash: '#/radar', label: 'Trend Radar', key: 'd' },
  { screen: 'topics', hash: '#/topics', label: 'Chi tiết chủ đề', key: 't' },
  { screen: 'research', hash: '#/research', label: 'Deep Research Workspace', key: 'r' },
  { screen: 'library', hash: '#/library', label: 'Thư viện nghiên cứu', key: 'l' },
  { screen: 'studio', hash: '#/studio', label: 'Content Studio', key: 'c' },
  { screen: 'script', hash: '#/script', label: 'Video Script Editor', key: 'v' },
  { screen: 'published', hash: '#/published', label: 'Published Content', key: 'p' },
  { screen: 'analytics', hash: '#/analytics', label: 'Performance Analytics', key: 'a' },
  { screen: 'sources', hash: '#/sources', label: 'Nguồn dữ liệu', key: 's' },
  { screen: 'settings', hash: '#/settings', label: 'Cài đặt', key: 'e' },
];

const KIND_LABEL = {
  verified_fact: 'Sự thật đã xác minh', company_announcement: 'Công bố của công ty', independent_research: 'Nghiên cứu độc lập',
  opinion: 'Quan điểm', prediction: 'Dự đoán', inference: 'Suy luận', hypothesis: 'Giả thuyết',
};

// h(tag, attrs, ...children): children là chuỗi (text node) hoặc Node.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; } };
const SAMPLE_LABEL = 'SAMPLE (đã kiểm nguồn thủ công, chưa duyệt bởi người)';
const demoBadge = (r) => (r && r.demo === true ? h('span', { class: 'badge demo' }, 'DEMO') : r && r.sample === true ? h('span', { class: 'badge sample', title: 'Bản mẫu dựng từ nguồn thật; chưa có người duyệt' }, SAMPLE_LABEL) : null);
const fmtDate = (s) => (s ? String(s).slice(0, 10) : '—');
const empty = (msg) => h('div', { class: 'empty' }, msg);
const kindTag = (k) => h('span', { class: `kind kind-${String(k).replace(/[^a-z_]/g, '')}` }, KIND_LABEL[k] ?? k);
const link = (url, text) => {
  const u = safeUrl(url);
  return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', {}, text);
};
const table = (head, rows) => h('table', {}, h('thead', {}, h('tr', {}, head.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))));
const topicLink = (t) => h('a', { href: `#/topic/${encodeURIComponent(t.id)}` }, t.title);
const scoreText = (s) => (s ? `${s.total} (${s.bucket})` : 'chưa có điểm');

const PROPOSED_LABEL = { rule: 'luật', llm: 'LLM', 'llm+rule': 'LLM (một phần bị thay bằng luật)' };
const SERIES_LABEL = { 'ai-radar': 'AI Radar', 'ai-business-shift': 'AI Business Shift', 'agent-economy': 'Agent Economy', 'build-with-ai': 'Build With AI' };
const IDEA_STATUS = { new: 'mới', scripted: 'đã có script', dropped: 'bỏ' };
const SCRIPT_STATUS = { draft: 'Nháp', pending_approval: 'Chờ duyệt', approved: 'Đã duyệt', exported: 'Đã xuất' };
let studioTopic = null;
const statusBadge = (st) => h('span', { class: `badge st-${String(st).replace(/[^a-z_]/g, '')}` }, SCRIPT_STATUS[st] ?? st);
const scriptsTable = (scripts) => (scripts.length
  ? table(['Tiêu đề', 'Series', 'Trạng thái', 'Người duyệt', 'Cập nhật'], scripts.map((x) => [
    h('span', {}, h('a', { href: `#/script/${encodeURIComponent(x.id)}` }, x.title || x.id), demoBadge(x)),
    SERIES_LABEL[x.series] ?? x.series ?? '—', statusBadge(x.status), x.approvedBy ?? '—', fmtDate(x.updatedAt)]))
  : empty('Chưa có kịch bản.'));

const EDIT_FIELDS = [
  ['hook3s', 'Hook 3 giây', 2], ['script30', 'Kịch bản 30 giây', 6], ['script45', 'Kịch bản 45 giây', 8], ['script60', 'Kịch bản 60 giây', 10],
  ['voiceover', 'Voice-over', 8], ['caption', 'Caption', 3], ['cta', 'CTA', 2],
];
const PLATFORM_FIELDS = [['youtubeShorts', 'YouTube Shorts'], ['facebookReels', 'Facebook Reels'], ['instagramReels', 'Instagram Reels']];
const SEV_LABEL = { error: 'Lỗi', warning: 'Cảnh báo' };
const hashtagsOf = (v) => [...new Set(String(v).split(/[\s,]+/).filter(Boolean).map((t) => `#${t.replace(/^#+/, '')}`))];

// Khối "dùng khi đăng thủ công": textarea chỉ đọc (textContent) + nút chép. KHÔNG tự đăng.
function copyBox(label, text) {
  const ta = h('textarea', { rows: '3', readonly: true, 'aria-label': label }, text);
  const note = h('span', { class: 'muted', role: 'status' }, '');
  const btn = h('button', { type: 'button' }, 'Chép');
  btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); note.textContent = ' Đã chép.'; } catch { ta.select(); note.textContent = ' Không chép tự động được: nội dung đã được chọn, hãy bấm Ctrl/Cmd+C.'; }
  });
  return h('div', { class: 'field' }, h('label', {}, label, ta), btn, note);
}
function postingBlock(s) {
  const pv = Object.entries(s.platformVariants ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v : v?.caption ?? '']);
  return h('div', {}, h('h4', {}, 'Dùng khi đăng thủ công — KHÔNG tự đăng'),
    h('p', { class: 'muted' }, 'Caption, hashtag, CTA không được gửi cho LumReels: bạn tự dán khi đăng.'),
    copyBox('Caption', s.caption ?? ''), copyBox('Hashtag', (s.hashtags ?? []).join(' ')), copyBox('CTA', s.cta ?? ''),
    ...pv.map(([k, v]) => copyBox(`Caption ${k}`, v)));
}

// Màn sửa + duyệt script. Mọi chữ chèn bằng h()/textContent. Nút Duyệt chỉ bật khi: đang chờ duyệt, không còn issue mức lỗi, đã gõ tên người duyệt.
function scriptEditorNodes(d0, notice = '') {
  let d = d0;
  const rerender = (nd, msg = '') => { d = nd; $('#main').replaceChildren(...scriptEditorNodes(d, msg).flat().filter(Boolean)); };
  const s = d.script;
  const readOnly = s.status === 'pending_approval';
  const errCount = d.issues.filter((i) => i.severity === 'error').length;
  const warnCount = d.issues.length - errCount;
  const errBox = h('div', { class: 'err', role: 'alert' }, notice);
  const showErr = (e) => { errBox.textContent = e ? (e.message ?? String(e)) : ''; };
  const covered = new Set();
  const issueList = (...fields) => {
    fields.forEach((f) => covered.add(f));
    const xs = d.issues.filter((i) => fields.includes(i.field));
    return xs.length ? h('ul', { class: 'issues' }, xs.map((i) => h('li', { class: `issue sev-${i.severity}` },
      h('b', {}, SEV_LABEL[i.severity] ?? i.severity), ` [${i.code}] ${i.message}`, i.span ? h('span', { class: 'muted' }, ` — “${i.span}”`) : null))) : null;
  };
  const section = (label, control, ...fields) => h('section', { class: 'field' }, h('label', {}, label, control), issueList(...fields));

  const inputs = {};
  const sections = EDIT_FIELDS.map(([f, label, rows]) => {
    inputs[f] = h('textarea', { rows: String(rows), readonly: readOnly, 'aria-label': label }, s[f] ?? '');
    return section(label, inputs[f], f);
  });
  inputs.hashtags = h('input', { type: 'text', value: (s.hashtags ?? []).join(' '), readonly: readOnly, 'aria-label': 'Hashtag' });
  inputs.visuals = h('textarea', { rows: '4', readonly: readOnly, 'aria-label': 'Gợi ý hình ảnh' }, (s.visuals ?? []).join('\n'));
  const platform = PLATFORM_FIELDS.map(([p, label]) => {
    inputs[p] = h('textarea', { rows: '3', readonly: readOnly, 'aria-label': `Caption ${label}` }, (typeof s.platformVariants?.[p] === 'string' ? s.platformVariants[p] : s.platformVariants?.[p]?.caption) ?? '');
    return section(`Caption ${label}`, inputs[p], `platformVariants.${p}`);
  });
  const cited = new Set(s.citations ?? []);
  const claimBoxes = d.claims.map((c) => {
    const cb = h('input', { type: 'checkbox', value: c.id, disabled: readOnly, 'aria-label': `Trích claim ${c.id}` });
    cb.checked = cited.has(c.id);
    return h('li', {}, h('label', {}, cb, ' ', kindTag(c.kind), ' ', c.text), demoBadge(c),
      c.evidence.length ? h('ul', {}, c.evidence.map((e) => h('li', { class: 'muted' }, `“${e.quote}”`, e.document ? [' — ', link(e.document.url, e.document.title || e.document.url)] : null))) : null);
  });
  const citeSection = h('section', { class: 'field' }, h('h3', {}, 'Claim được trích (citations)'),
    d.claims.length ? h('ul', { class: 'claimlist' }, claimBoxes) : empty('Chủ đề không có claim.'), issueList('citations'));
  const other = d.issues.filter((i) => !covered.has(i.field));

  const currentPatch = () => {
    const p = {};
    for (const [f] of EDIT_FIELDS) if (inputs[f].value !== (s[f] ?? '')) p[f] = inputs[f].value;
    const tags = hashtagsOf(inputs.hashtags.value);
    if (JSON.stringify(tags) !== JSON.stringify(s.hashtags ?? [])) p.hashtags = tags;
    const vis = inputs.visuals.value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (JSON.stringify(vis) !== JSON.stringify(s.visuals ?? [])) p.visuals = vis;
    const pv = { ...(s.platformVariants ?? {}) }; let pvChanged = false;
    for (const [pf] of PLATFORM_FIELDS) {
      const old = s.platformVariants?.[pf]; const oldCap = (typeof old === 'string' ? old : old?.caption) ?? '';
      if (inputs[pf].value !== oldCap) { pv[pf] = { ...(typeof old === 'object' && old ? old : {}), caption: inputs[pf].value }; pvChanged = true; }
    }
    if (pvChanged) p.platformVariants = pv;
    const ids = claimBoxes.map((li) => li.querySelector('input')).filter((cb) => cb.checked).map((cb) => cb.value);
    if (JSON.stringify(ids) !== JSON.stringify(s.citations ?? [])) p.citations = ids;
    return p;
  };

  const saveBtn = h('button', { type: 'button' }, s.status === 'approved' || s.status === 'exported' ? 'Lưu thành bản sửa mới' : 'Lưu và kiểm tra');
  const submitBtn = h('button', { type: 'button' }, 'Gửi duyệt');
  const approver = h('input', { type: 'text', maxlength: '80', placeholder: 'Tên người duyệt (bắt buộc)', 'aria-label': 'Tên người duyệt' });
  const approveBtn = h('button', { type: 'button' }, 'Duyệt');
  const reason = h('input', { type: 'text', maxlength: '500', placeholder: 'Lý do từ chối (bắt buộc)', 'aria-label': 'Lý do từ chối' });
  const rejectBtn = h('button', { type: 'button' }, 'Từ chối');
  const spin = h('span', { class: 'muted', role: 'status' }, '');
  let busy = false;
  const refresh = () => {
    saveBtn.disabled = busy || readOnly;
    submitBtn.disabled = busy || s.status !== 'draft';
    approver.disabled = busy || s.status !== 'pending_approval';
    approveBtn.disabled = busy || s.status !== 'pending_approval' || errCount > 0 || !approver.value.trim();
    reason.disabled = busy || s.status !== 'pending_approval';
    rejectBtn.disabled = busy || s.status !== 'pending_approval' || !reason.value.trim();
  };
  approver.addEventListener('input', refresh); reason.addEventListener('input', refresh);
  const act = async (msg, fn) => {
    busy = true; spin.textContent = msg; showErr(null); refresh();
    try { await fn(); } catch (e) { showErr(e); } finally { busy = false; spin.textContent = ''; refresh(); }
  };
  const call = (path, method, body) => api(path, { method, body: JSON.stringify(body ?? {}) });
  const url = (x) => `/api/scripts/${encodeURIComponent(x)}`;
  const save = async () => {
    const patch = currentPatch();
    if (!Object.keys(patch).length) return null;
    const r = await call(url(s.id), 'PATCH', patch);
    if (r.revision) { location.hash = `#/script/${encodeURIComponent(r.script.id)}`; return r; }
    return r;
  };
  saveBtn.addEventListener('click', () => act('Đang lưu…', async () => {
    if (!Object.keys(currentPatch()).length) { showErr(new Error('Chưa có thay đổi nào để lưu.')); return; }
    const r = await save(); if (r && !r.revision) rerender(r);
  }));
  submitBtn.addEventListener('click', () => act('Đang gửi duyệt…', async () => {
    const r = await save(); if (r?.revision) return;
    try { rerender(await call(`${url(s.id)}/submit`, 'POST', {})); } catch (e) {
      if (e.status === 422) rerender(await api(url(s.id)), `Chưa gửi duyệt được: ${e.message}`); else throw e;
    }
  }));
  approveBtn.addEventListener('click', () => act('Đang duyệt…', async () => {
    try { rerender(await call(`${url(s.id)}/approve`, 'POST', { approver: approver.value.trim() })); } catch (e) {
      if (e.status === 422) rerender(await api(url(s.id)), `Không duyệt được: ${e.message}`); else throw e;
    }
  }));
  rejectBtn.addEventListener('click', () => act('Đang từ chối…', async () => { rerender(await call(`${url(s.id)}/reject`, 'POST', { reason: reason.value.trim(), ...(approver.value.trim() ? { by: approver.value.trim() } : {}) })); }));
  refresh();

  // Panel xuất sang LumReels: chỉ khi đã duyệt (hoặc đã xuất: hiện jobId). Chỉ TẠO JOB LumReels, không render, không đăng.
  const isDemo = s.demo === true || d.issues.some((i) => i.code === 'demo_content');
  const exportPanel = (() => {
    if (s.status === 'exported') {
      return h('section', { class: 'field' }, h('h3', {}, 'Đã xuất sang LumReels'),
        h('p', {}, `Job LumReels: `, h('code', {}, s.jobId ?? '(không rõ)'), s.exportedBy ? ` · xuất bởi ${s.exportedBy} lúc ${s.exportedAt}` : ''),
        postingBlock(s));
    }
    if (s.status !== 'approved') return null;
    const tpl = h('select', { 'aria-label': 'Mẫu LumReels' }, h('option', { value: '' }, 'Đang tải mẫu…'));
    const dur = h('select', { 'aria-label': 'Độ dài' }, [30, 45, 60].map((n) => h('option', { value: String(n) }, `${n} giây`)));
    const who = h('input', { type: 'text', maxlength: '80', placeholder: 'Tên người xuất (bắt buộc)', 'aria-label': 'Tên người xuất' });
    const demoCb = h('input', { type: 'checkbox', 'aria-label': 'Cho phép xuất dữ liệu demo' });
    const btn = h('button', { type: 'button' }, 'Export sang LumReels');
    const st = h('span', { class: 'muted', role: 'status' }, '');
    const err = h('div', { class: 'err', role: 'alert' }, '');
    let tplReady = false; let working = false;
    const sync = () => { btn.disabled = working || !tplReady || !tpl.value || !who.value.trim() || (isDemo && !demoCb.checked); };
    [tpl, who, demoCb].forEach((el) => el.addEventListener('input', sync));
    api('/api/lumreels/templates').then((r) => {
      tpl.replaceChildren(h('option', { value: '' }, r.templates.length ? 'Chọn mẫu…' : 'Không có mẫu'), ...r.templates.map((t) => h('option', { value: t.id }, `${t.id}${t.name ? ` · ${t.name}` : ''}`)));
      tplReady = r.templates.length > 0;
      if (r.error) err.textContent = r.error;
      sync();
    }).catch((e) => { tpl.replaceChildren(h('option', { value: '' }, 'Không tải được mẫu')); err.textContent = e.message; });
    const orphanBox = h('div', {});
    // Hành động mồ côi gọi POST /api/scripts/:id/export/release và POST /api/scripts/:id/export/link-job (suffix 'release' | 'link-job').
    const call2 = async (suffix, payload) => { await api(`/api/scripts/${encodeURIComponent(s.id)}/export/${suffix}`, { method: 'POST', body: JSON.stringify(payload) }); };
    const showOrphan = (data) => {
      const r = data.reservation ?? {};
      const reason = h('input', { type: 'text', maxlength: '500', placeholder: 'Lý do nhả (bắt buộc)', 'aria-label': 'Lý do nhả reservation' });
      const jobIn = h('input', { type: 'text', maxlength: '80', placeholder: 'ID job LumReels có thật', 'aria-label': 'ID job để liên kết' });
      if (r.jobId) jobIn.value = r.jobId;
      const relBtn = h('button', { type: 'button' }, 'Nhả reservation (không có job)');
      const linkBtn = h('button', { type: 'button' }, 'Liên kết job có sẵn');
      const oErr = h('div', { class: 'err', role: 'alert' }, '');
      const guard = () => { relBtn.disabled = !who.value.trim() || !reason.value.trim() || !!r.jobId; linkBtn.disabled = !who.value.trim() || !jobIn.value.trim(); };
      [who, reason, jobIn].forEach((el) => el.addEventListener('input', guard)); guard();
      const act2 = (suffix, payload) => async () => {
        oErr.textContent = '';
        try { await call2(suffix, payload()); rerender(await api(`/api/scripts/${encodeURIComponent(s.id)}`)); } catch (e) { oErr.textContent = e.message; }
      };
      relBtn.addEventListener('click', act2('release', () => ({ approver: who.value.trim(), reason: reason.value.trim() })));
      linkBtn.addEventListener('click', act2('link-job', () => ({ approver: who.value.trim(), jobId: jobIn.value.trim() })));
      orphanBox.replaceChildren(h('div', { class: 'err' },
        h('p', {}, h('b', {}, 'Lần xuất trước bị bỏ dở hoặc đang chạy.'), ` Reservation ${r.reservationId ?? '?'} lúc ${r.at ?? '?'}${r.jobId ? `, job ${r.jobId}` : ''}.`),
        h('p', {}, `Hãy kiểm tra thư mục jobs của LumReels${data.jobsDir ? ` (${data.jobsDir})` : ''} xem có job nào tạo gần thời điểm đó không. Nếu có job: liên kết. Nếu không: nhả reservation (cần lý do) rồi export lại. Cần nhập tên người xuất ở trên.`)),
        h('div', { class: 'row gate' }, reason, relBtn), h('div', { class: 'row gate' }, jobIn, linkBtn), oErr);
    };
    btn.addEventListener('click', async () => {
      working = true; st.textContent = 'Đang tạo job LumReels…'; err.textContent = ''; sync();
      try {
        const body = { templateId: tpl.value, durationS: Number(dur.value), approver: who.value.trim(), ...(isDemo && demoCb.checked ? { allowDemo: true } : {}) };
        await api(`/api/scripts/${encodeURIComponent(s.id)}/export`, { method: 'POST', body: JSON.stringify(body) });
        rerender(await api(`/api/scripts/${encodeURIComponent(s.id)}`));
      } catch (e) {
        if (e.data?.code === 'ExportInProgressOrOrphaned') showOrphan(e.data);
        err.textContent = e.data?.issues?.length ? `${e.message}: ${e.data.issues.filter((i) => i.severity === 'error').map((i) => i.message).join('; ')}` : e.message;
        working = false; st.textContent = ''; sync();
      }
    });
    sync();
    return h('section', { class: 'field' }, h('h3', {}, 'Export sang LumReels'),
      h('p', { class: 'muted' }, 'Chỉ tạo một job LumReels (chế độ manual); KHÔNG render, KHÔNG đăng lên nền tảng nào. Nội dung gửi là kịch bản đúng độ dài đã chọn.'),
      isDemo ? h('p', { class: 'err' }, 'Cảnh báo: script chứa dữ liệu DEMO (không phải thông tin thật). Mặc định bị chặn; chỉ tick bên dưới nếu cố ý xuất bản demo.') : null,
      h('div', { class: 'row gate' }, tpl, dur, who),
      isDemo ? h('label', {}, demoCb, ' Tôi hiểu đây là dữ liệu demo và vẫn muốn xuất') : null,
      h('div', { class: 'row gate' }, btn, st), err, orphanBox);
  })();

  const audit = d.audit.length
    ? table(['Thời điểm', 'Từ', 'Đến', 'Người', 'Lý do'], d.audit.map((a) => [a.at, a.from ? (SCRIPT_STATUS[a.from] ?? a.from) : '—', SCRIPT_STATUS[a.to] ?? a.to, `${a.actor.name} (${a.actor.type})`, a.reason ?? '']))
    : empty('Chưa có lần chuyển trạng thái nào.');

  return [
    h('h1', {}, s.title || 'Video Script Editor'),
    h('p', { class: 'muted' }, statusBadge(s.status), demoBadge(s), s.generatedBy ? h('span', { class: 'badge conf-medium', title: 'Provider đã sinh kịch bản này' }, `sinh bởi: ${s.generatedBy}`) : null, s.citationsAutofilled ? h('span', { class: 'badge no', title: 'Provider không trích claim hợp lệ; code tự điền citations' }, 'citations tự điền') : null, ` Series: ${SERIES_LABEL[s.series] ?? s.series ?? '—'} · Chủ đề: `,
      d.topic ? h('a', { href: `#/topic/${encodeURIComponent(d.topic.id)}` }, d.topic.title) : s.topicId,
      s.approvedBy ? ` · Duyệt bởi ${s.approvedBy} lúc ${s.approvedAt}` : '',
      s.parentId ? [' · Bản sửa của ', h('a', { href: `#/script/${encodeURIComponent(s.parentId)}` }, s.parentId)] : ''),
    s.lastRejection && s.status === 'draft' ? h('p', { class: 'err' }, `Bị từ chối bởi ${s.lastRejection.by}: ${s.lastRejection.reason}`) : null,
    readOnly ? h('p', { class: 'muted' }, 'Đang chờ duyệt: nội dung bị khoá. Muốn sửa, hãy từ chối (về nháp).') : null,
    s.status === 'approved' || s.status === 'exported' ? h('p', { class: 'muted' }, 'Bản này đã duyệt và được giữ nguyên: lưu thay đổi sẽ tạo một bản nháp mới (cần duyệt lại).') : null,
    h('p', {}, h('b', {}, `${errCount} lỗi`), `, ${warnCount} cảnh báo. Nút Duyệt chỉ bật khi không còn lỗi.`),
    errBox,
    ...sections.slice(0, 4), section('Hashtag (cách nhau bằng dấu cách)', inputs.hashtags, 'hashtags'), section('Gợi ý hình ảnh (mỗi dòng một ý)', inputs.visuals, 'visuals'),
    ...sections.slice(4), ...platform, citeSection,
    other.length ? h('section', { class: 'field' }, h('h3', {}, 'Vấn đề khác'), h('ul', { class: 'issues' }, other.map((i) => h('li', { class: `issue sev-${i.severity}` }, h('b', {}, SEV_LABEL[i.severity]), ` [${i.code}] ${i.field}: ${i.message}`)))) : null,
    h('div', { class: 'row gate' }, saveBtn, submitBtn, spin),
    h('div', { class: 'row gate' }, approver, approveBtn),
    h('div', { class: 'row gate' }, reason, rejectBtn),
    exportPanel,
    h('p', { class: 'muted' }, 'Tên người duyệt là tên tự khai của người dùng cục bộ (công cụ không có đăng nhập). Hệ thống và LLM không thể duyệt. Xuất sang LumReels là bước riêng, chỉ khi script đã duyệt, và chỉ tạo job (không đăng).'),
    h('h2', {}, 'Nhật ký chuyển trạng thái'), audit,
  ];
}

async function api(p, opts = {}) {
  const r = await fetch(p, opts.method && opts.method !== 'GET' ? { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) }, body: opts.body ?? '{}' } : opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(j.error ?? `HTTP ${r.status}`); err.status = r.status; err.data = j; throw err; }
  return j;
}

const WORKFLOW_LABEL = {
  discover: 'Khám phá chủ đề (tài liệu chưa phân loại)', deep: 'Nghiên cứu sâu', verify: 'Kiểm chứng chéo / mâu thuẫn', compare: 'So sánh nguồn',
  technology: 'Phân tích công nghệ', landscape: 'Bản đồ cạnh tranh', business: 'Cơ hội kinh doanh', vietnam: 'Thị trường Việt Nam', forecast: 'Dự báo xu hướng',
};
const REASON_LABEL = {
  no_evidence: 'thiếu bằng chứng', unknown_document: 'tài liệu không tồn tại', quote_not_in_document: 'trích dẫn không có trong tài liệu',
  invalid_shape: 'sai định dạng', kind_not_allowed: 'loại claim không được phép', duplicate_topic: 'chủ đề đã tồn tại', persist_failed: 'không lưu được', link_failed: 'không gắn được tài liệu vào chủ đề',
};
const STATUS_LABEL = { ok: 'ok', partial: 'một phần', error: 'lỗi' };

const sourcesErr = createErrorState();
const radarErr = createErrorState();
const views = {
  async overview() {
    const o = await api('/api/overview');
    const cards = Object.entries({ sources: 'Nguồn', documents: 'Tài liệu', topics: 'Chủ đề', claims: 'Claim', scripts: 'Kịch bản' })
      .map(([k, label]) => h('div', { class: 'card' }, h('div', { class: 'num' }, o.counts[k]), h('div', { class: 'muted' }, label)));
    return [
      h('h1', {}, 'Tổng quan', o.demo ? h('span', { class: 'badge demo' }, 'DEMO') : null),
      o.demo ? h('p', { class: 'muted' }, 'Đang có dữ liệu DEMO (nội dung giữ chỗ, không phải thông tin thật).') : null,
      o.sample ? h('p', { class: 'muted' }, h('span', { class: 'badge sample' }, SAMPLE_LABEL), ' Có báo cáo/kịch bản MẪU dựng từ nguồn thật; cần người đọc và duyệt trước khi dùng.') : null,
      h('div', { class: 'grid' }, cards),
      h('h2', {}, 'Điểm mới nhất theo chủ đề (top 5)'),
      o.topScores.length ? table(['Chủ đề', 'Nhóm', 'Điểm'], o.topScores.map((t) => [[h('a', { href: `#/topic/${encodeURIComponent(t.topicId)}` }, t.title), demoBadge(t)], t.category, scoreText(t.score)]))
        : empty('Chưa có điểm xu hướng nào. Mở Trend Radar và bấm "Chấm điểm lại".'),
      h('h2', {}, 'Lần chạy job gần nhất'),
      o.latestRuns.length ? table(['Job', 'Bắt đầu', 'Trạng thái'], o.latestRuns.map((r) => [r.job, r.startedAt, r.status])) : empty('Chưa có lần chạy nào.'),
    ];
  },
  async topics() {
    const ts = await api('/api/topics');
    return [h('h1', {}, 'Chủ đề'), ts.length ? table(['Chủ đề', 'Nhóm', 'Claim', 'Điểm'], ts.map((t) => [[topicLink(t), demoBadge(t)], t.category, t.claimCount, scoreText(t.latestScore)])) : empty('Chưa có chủ đề. Chạy: node trendmind/cli.mjs seed')];
  },
  async topic(id) {
    const d = await api(`/api/topics/${encodeURIComponent(id)}`);
    const t = d.topic;
    const claims = d.claims.map((c) => h('div', { class: 'claim' },
      h('div', {}, kindTag(c.kind), ' ', h('span', { class: 'muted' }, `độ tin cậy: ${c.confidence}`), demoBadge(c)),
      h('p', {}, c.text),
      c.evidence.length ? h('ul', {}, c.evidence.map((e) => h('li', {},
        e.document ? [link(e.document.url, e.document.title), ' ', h('span', { class: 'muted' }, `· ${e.document.publisher ?? 'không rõ nhà xuất bản'} · đăng ${fmtDate(e.document.publishedAt)} · thu thập ${fmtDate(e.document.retrievedAt)}`), demoBadge(e.document)]
          : h('span', { class: 'err' }, `Tài liệu ${e.documentId} không còn`),
        h('div', { class: 'muted' }, `“${e.quote}”`)))) : h('div', { class: 'muted' }, 'Không có evidence (loại claim này không yêu cầu).')));
    let approveBox = null;
    if (t.status === 'approved') approveBox = h('p', { class: 'muted' }, `Đã duyệt${t.approvedBy ? ` bởi ${t.approvedBy}` : ''}${t.approvedAt ? ` lúc ${fmtDate(t.approvedAt)}` : ''}. Chỉ chủ đề đã duyệt được research-weekly và job ý tưởng xử lý.`);
    else if (t.status !== 'archived') {
      const who = h('input', { type: 'text', placeholder: 'Tên người duyệt', 'aria-label': 'Tên người duyệt', maxlength: '80' });
      const btn = h('button', { type: 'button' }, 'Duyệt chủ đề'); const err = h('span', { class: 'err', role: 'alert' }, '');
      btn.addEventListener('click', async () => {
        err.textContent = '';
        if (!who.value.trim()) { err.textContent = 'Nhập tên người duyệt (tự khai, không xác thực).'; who.focus(); return; }
        btn.disabled = true;
        try { await api(`/api/topics/${encodeURIComponent(t.id)}/approve`, { method: 'POST', body: JSON.stringify({ actor: { type: 'human', name: who.value.trim() } }) }); rerender(); } catch (e) { err.textContent = e.message; btn.disabled = false; }
      });
      approveBox = h('p', {}, who, ' ', btn, ' ', err);
    }
    return [
      h('p', {}, h('a', { href: '#/topics' }, '← Chủ đề')),
      h('h1', {}, t.title, demoBadge(t)),
      h('p', { class: 'muted' }, `${t.category} · trạng thái: ${t.status}`),
      approveBox,
      h('h2', {}, 'Claims'), claims.length ? claims : empty('Chưa có claim.'),
      h('h2', {}, 'Lịch sử điểm'),
      d.scoreHistory.length ? table(['Thời điểm', 'Tổng', 'Nhóm', 'Độ tin cậy', 'Đề xuất bởi', 'Ghi chú'], d.scoreHistory.map((s) => [s.computedAt, s.total, s.bucket, s.confidence, PROPOSED_LABEL[s.proposedBy] ?? s.proposedBy ?? '—', (s.notes ?? []).join(' | ')])) : empty('Chưa có điểm.'),
      h('h2', {}, 'Tài liệu nghiên cứu'),
      d.researchDocError ? h('p', { class: 'err', role: 'alert' }, d.researchDocError) : null,
      d.researchDoc ? [h('p', {}, `${d.researchDoc.meta.title} · cập nhật ${fmtDate(d.researchDoc.meta.lastUpdated)}`), d.researchDoc.markdown ? h('pre', {}, d.researchDoc.markdown) : null] : empty('Chưa có tài liệu nghiên cứu cho chủ đề này.'),
    ];
  },
  async library() {
    const { docs, errors = [] } = await api('/api/library');
    const warn = errors.length ? [h('p', { class: 'warn' }, `Bỏ qua ${errors.length} file báo cáo hỏng: ${errors.map((x) => x.file).join(', ')}`)] : [];
    return [h('h1', {}, 'Thư viện nghiên cứu'), ...warn, docs.length ? table(['Tiêu đề', 'Nhóm', 'Cập nhật', 'Claim', 'Tài liệu'], docs.map((m) => [[m.topicId ? h('a', { href: `#/topic/${encodeURIComponent(m.topicId)}` }, m.title) : m.title, demoBadge(m)], m.category, fmtDate(m.lastUpdated), (m.claimIds ?? []).length, (m.documentIds ?? []).length])) : empty('Thư viện trống: chưa có tài liệu nghiên cứu nào.')];
  },
  async sources() {
    const ss = await api('/api/sources');
    const errBox = h('div', { class: 'err', role: 'alert' }, sourcesErr.get()); // vẽ lại từ state => không mất lỗi sau reload
    const reload = async () => { const nodes = await views.sources(); $('#main').replaceChildren(...nodes.flat().filter(Boolean)); };
    const call = async (url, method, payload) => { await api(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }); return null; };
    const btn = (label, action, disabled, title) => {
      const b = h('button', { type: 'button', title: title ?? null }, label);
      b.disabled = !!disabled;
      b.addEventListener('click', async () => {
        b.disabled = true;
        try { await performAction(sourcesErr, action, reload); } finally { b.disabled = !!disabled; } // không kẹt nút nếu reload lỗi
      });
      return b;
    };
    const run = async (s) => {
      const r = await api(`/api/sources/${encodeURIComponent(s.id)}/run`, { method: 'POST' });
      return r.error ? `${s.name}: ${r.error}` : null;
    };
    const verify = async (s) => {
      const r = await api(`/api/sources/${encodeURIComponent(s.id)}/verify`, { method: 'POST' });
      return r.ok ? null : `Xác minh thất bại (${s.name}): ${r.error}`;
    };
    const rows = ss.map((s) => [
      [link(s.url, s.name), demoBadge(s)], s.type, s.tier,
      h('span', { class: s.reliability >= 70 ? '' : 'err' }, s.reliability),
      s.lastOkAt ? fmtDate(s.lastOkAt) : '—',
      s.lastError ? h('span', { class: 'err' }, s.lastError) : '—',
      s.failCount ?? 0,
      [h('span', { class: `badge ${s.verified ? 'ok' : 'no'}` }, s.verified ? 'đã xác minh' : 'chưa xác minh'), h('span', { class: `badge ${s.enabled ? 'ok' : 'no'}` }, s.enabled ? 'đang bật' : 'đang tắt')],
      s.docCount, s.notes ?? '',
      h('div', { class: 'actions' },
        btn('Run', () => run(s), !s.enabled || !s.verified || !s.collectible, 'Chạy thu thập ngay'),
        btn('Verify', () => verify(s), !s.collectible, s.collectible ? 'Tải thử và parse' : 'Loại nguồn không thu thập được'),
        btn(s.enabled ? 'Tắt' : 'Bật', () => call(`/api/sources/${encodeURIComponent(s.id)}`, 'PATCH', { enabled: !s.enabled }), !s.enabled && !s.verified, !s.enabled && !s.verified ? 'Cần xác minh trước khi bật' : null)),
    ]);
    const f = {
      url: h('input', { name: 'url', type: 'url', required: true, placeholder: 'https://… (feed RSS/Atom)' }),
      name: h('input', { name: 'name', required: true, placeholder: 'Tên nguồn' }),
      tier: h('select', { name: 'tier' }, [1, 2, 3].map((t) => h('option', { value: String(t) }, `Tier ${t}`))),
      type: h('select', { name: 'type' }, ['rss', 'atom', 'api', 'manual'].map((t) => h('option', { value: t }, t))),
    };
    f.tier.value = '3';
    const form = h('form', { class: 'row' }, f.url, f.name, f.tier, f.type, h('button', { type: 'submit' }, 'Thêm nguồn'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      await performAction(sourcesErr, () => call('/api/sources', 'POST', { url: f.url.value.trim(), name: f.name.value.trim(), tier: Number(f.tier.value), type: f.type.value }), reload);
    });
    return [
      h('h1', {}, 'Nguồn dữ liệu'),
      h('p', { class: 'muted' }, 'Nguồn mới luôn ở trạng thái chưa xác minh và tắt. Verify (tải thử, parse ≥ 1 item) rồi mới bật được.'),
      errBox,
      ss.length ? table(['Nguồn', 'Loại', 'Tier', 'Tin cậy', 'Lần OK gần nhất', 'Lỗi gần nhất', 'Số lần lỗi', 'Trạng thái', 'Tài liệu', 'Ghi chú', 'Thao tác'], rows) : empty('Chưa có nguồn.'),
      h('h2', {}, 'Thêm nguồn'), form,
    ];
  },
  async research() {
    const [topics, info] = await Promise.all([api('/api/topics'), api('/api/research/runs')]);
    const topicSel = h('select', { name: 'topic', 'aria-label': 'Chủ đề' }, topics.map((t) => h('option', { value: t.id }, `${t.title} (${t.category})`)));
    const wfSel = h('select', { name: 'workflow', 'aria-label': 'Workflow' }, info.workflows.map((w) => h('option', { value: w }, WORKFLOW_LABEL[w] ?? w)));
    const runBtn = h('button', { type: 'button' }, 'Chạy');
    const spinner = h('span', { class: 'muted', role: 'status' }, '');
    const panel = h('div', { class: 'result', 'aria-live': 'polite' });
    const showResult = (r) => {
      panel.replaceChildren(...[
        h('h2', {}, 'Kết quả'),
        h('p', {}, h('span', { class: `badge ${r.status === 'ok' ? 'ok' : 'no'}` }, STATUS_LABEL[r.status] ?? r.status), ` Nhận ${r.accepted}, từ chối ${r.rejected}, trùng ${r.skipped}.`),
        h('p', { class: 'muted' }, `Provider: ${r.provider ?? '—'} · token vào ${r.usage?.inTokens ?? '?'} / ra ${r.usage?.outTokens ?? '?'}`),
        r.downgraded ? h('p', { class: 'muted' }, `${r.downgraded} claim bị hạ cấp kind (quy tắc agent-economy / B2A).`) : null,
        r.error ? h('p', { class: 'err', role: 'alert' }, r.error) : null,
        r.docError ? h('p', { class: 'err' }, `Không ghi được tài liệu: ${r.docError}`) : null,
        r.persisted === false ? h('p', { class: 'err', role: 'alert' }, 'Không ghi được lịch sử lần chạy (runs.jsonl): kết quả vẫn đã lưu nhưng không hiện trong bảng.') : null,
        (r.warnings ?? []).map((w) => h('p', { class: 'muted' }, `Cảnh báo: ${w}`)),
        r.topicId ? h('p', {}, h('a', { href: `#/topic/${encodeURIComponent(r.topicId)}` }, 'Mở chi tiết chủ đề')) : null,
        (r.topics ?? []).length ? h('div', {}, h('h3', {}, 'Chủ đề đề xuất (chờ duyệt)'), h('ul', {}, r.topics.map((t) => h('li', {}, h('a', { href: `#/topic/${encodeURIComponent(t.id)}` }, t.title), ` · ${t.category}`)))) : null,
        r.rejections.length ? h('div', {}, h('h3', {}, 'Claim bị từ chối'), table(['Lý do', 'Loại', 'Nội dung'], r.rejections.map((x) => [`${REASON_LABEL[x.reason] ?? x.reason}${x.cause ? ` (${x.cause})` : ''}`, x.kind ?? '—', x.text]))) : null,
      ].flat().filter(Boolean));
    };
    runBtn.addEventListener('click', async () => {
      if (!topicSel.value && wfSel.value !== 'discover') { panel.replaceChildren(h('p', { class: 'err', role: 'alert' }, 'Chưa chọn chủ đề.')); return; }
      runBtn.disabled = true; spinner.textContent = 'Đang chạy… (có thể mất vài chục giây)';
      try {
        const r = await api('/api/research/run', { method: 'POST', body: JSON.stringify({ workflow: wfSel.value, ...(topicSel.value ? { topicId: topicSel.value } : {}) }) });
        showResult(r);
        try { const fresh = await api('/api/research/runs'); runsBox.replaceChildren(...runsNodes(fresh.runs)); } catch (e) { runsBox.replaceChildren(h('p', { class: 'err', role: 'alert' }, `Không tải lại được danh sách lần chạy: ${e.message}`)); }
      } catch (e) { panel.replaceChildren(h('p', { class: 'err', role: 'alert' }, e.message)); } finally { runBtn.disabled = false; spinner.textContent = ''; }
    });
    const runsNodes = (runs) => (runs.length ? [table(['Bắt đầu', 'Workflow', 'Chủ đề', 'Trạng thái', 'Nhận / từ chối', 'Lý do từ chối', 'Lỗi'], runs.map((x) => [x.startedAt, x.stats?.workflow ?? x.job, x.stats?.topicId ?? '—', STATUS_LABEL[x.status] ?? x.status, `${x.stats?.accepted ?? 0} / ${x.stats?.rejected ?? 0}`, Object.entries(x.stats?.rejectionReasons ?? {}).map(([k, n]) => `${REASON_LABEL[k] ?? k}: ${n}`).join('; ') || '—', x.error ?? '']))] : [empty('Chưa có lần chạy nào.')]);
    const runsBox = h('div', {}, runsNodes(info.runs));
    return [
      h('h1', {}, 'Deep Research Workspace'),
      h('p', { class: 'muted' }, `Provider: ${info.provider ?? '—'}. Claim chỉ được lưu khi bằng chứng (document + trích dẫn) qua kiểm tra bằng code.`),
      info.warnings.map((w) => h('p', { class: 'muted' }, `Cảnh báo: ${w}`)),
      topics.length ? null : empty('Chưa có chủ đề. Chạy: node trendmind/cli.mjs seed'),
      h('div', { class: 'row' }, topicSel, wfSel, runBtn, spinner),
      panel,
      h('h2', {}, 'Các lần chạy gần đây'), runsBox,
    ];
  },
  async radar() {
    const COMP_LABEL = { momentum: 'Momentum', growth: 'Growth', business: 'Business', viral: 'Viral', differentiation: 'Differentiation', credibility: 'Credibility' };
    const CONF_LABEL = { low: 'tin cậy thấp', medium: 'tin cậy vừa', high: 'tin cậy cao' };
    const COLS = [['trending_now', 'Trending Now'], ['emerging', 'Emerging'], ['long_term', 'Long-term']];
    const data = await api('/api/radar');
    const rerender = async () => { const nodes = await views.radar(); $('#main').replaceChildren(...nodes.flat().filter(Boolean)); };
    const errBox = h('div', { class: 'err', role: 'alert' }, radarErr.get());

    const scoreBtn = h('button', { type: 'button' }, 'Chấm điểm lại');
    const spin = h('span', { class: 'muted', role: 'status' }, '');
    scoreBtn.addEventListener('click', async () => {
      scoreBtn.disabled = true; spin.textContent = 'Đang chấm điểm…';
      await performAction(radarErr, async () => {
        const r = await api('/api/radar/score', { method: 'POST', body: '{}' });
        const msgs = [];
        if (r.failed?.length) msgs.push(`Lỗi khi chấm ${r.failed.length} chủ đề: ${r.failed.map((f) => `${f.topicId}: ${f.error}`).join('; ')}`);
        if (r.llmFallbacks > 0) msgs.push(`LLM lỗi ở ${r.llmFallbacks} chủ đề: điểm dùng luật offline.`);
        if (r.warnings?.length) msgs.push(`Cảnh báo: ${r.warnings.join('; ')}`);
        return msgs.length ? msgs.join(' ') : null;
      }, rerender).finally(() => { scoreBtn.disabled = false; spin.textContent = ''; });
    });

    const card = (c) => {
      const evBox = h('div', { class: 'ev', hidden: true });
      const evBtn = h('button', { type: 'button', 'aria-expanded': 'false' }, 'xem evidence');
      evBtn.addEventListener('click', () => {
        const open = evBox.hidden;
        evBox.hidden = !open; evBtn.setAttribute('aria-expanded', String(open));
        if (open && !evBox.childNodes.length) {
          evBox.replaceChildren(c.evidence.length
            ? h('ul', {}, c.evidence.map((d) => h('li', {}, link(d.url, d.title), ' ', h('span', { class: 'muted' }, `· ${d.publisher ?? 'không rõ nhà xuất bản'} · ${fmtDate(d.publishedAt)}`), demoBadge(d))))
            : h('div', { class: 'muted' }, 'Không có evidence được lưu cho điểm này.'));
        }
      });
      const formBox = h('div', { hidden: true });
      const editBtn = h('button', { type: 'button', 'aria-expanded': 'false' }, 'chỉnh điểm');
      editBtn.addEventListener('click', () => {
        const open = formBox.hidden;
        formBox.hidden = !open; editBtn.setAttribute('aria-expanded', String(open));
        if (open && !formBox.childNodes.length) formBox.replaceChildren(adjustForm(c));
      });
      const comps = h('div', { class: 'comps' }, Object.entries(COMP_LABEL).map(([k, label]) => {
        const adj = c.adjustments.find((a) => a.component === k);
        return h('span', { class: adj ? 'comp adj' : 'comp', title: adj ? `Đã chỉnh: ${adj.reason}` : null }, `${label} ${c.components[k]}${adj ? '*' : ''}`);
      }));
      return h('article', { class: 'radar-card' },
        h('div', { class: 'rc-head' }, h('a', { href: `#/topic/${encodeURIComponent(c.topicId)}` }, c.title), h('span', { class: 'rc-total' }, c.total)),
        h('div', { class: 'muted' }, c.category, h('span', { class: `badge conf-${c.confidence}` }, CONF_LABEL[c.confidence] ?? c.confidence), demoBadge(c), c.adjusted ? h('span', { class: 'badge adjusted' }, 'đã chỉnh') : null,
          c.proposedBy ? h('span', { class: `badge proposed-${c.proposedBy.replace('+', '-')}`, title: 'Ai đề xuất bốn thành phần chủ quan' }, `đề xuất: ${PROPOSED_LABEL[c.proposedBy] ?? c.proposedBy}`) : null),
        comps,
        h('p', { class: 'rationale' }, c.rationale),
        c.notes?.length ? h('ul', { class: 'muted score-notes' }, c.notes.map((n) => h('li', {}, n))) : null,
        h('div', { class: 'actions' }, evBtn, editBtn), evBox, formBox);
    };

    const adjustForm = (c) => {
      const sel = h('select', { name: 'component', 'aria-label': 'Thành phần' }, Object.entries(COMP_LABEL).map(([k, label]) => h('option', { value: k }, label)));
      const val = h('input', { name: 'value', type: 'number', min: '0', max: '100', step: '1', required: true, 'aria-label': 'Giá trị mới (0-100)', placeholder: '0-100' });
      const reason = h('input', { name: 'reason', required: true, maxlength: '500', 'aria-label': 'Lý do', placeholder: 'Lý do (bắt buộc)' });
      const submit = h('button', { type: 'submit' }, 'Lưu điều chỉnh');
      const err = h('div', { class: 'err', role: 'alert' }, '');
      const fill = () => { val.value = String(c.components[sel.value]); };
      sel.addEventListener('change', fill); fill();
      const form = h('form', { class: 'row adjust' }, sel, val, reason, submit, err);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.textContent = ''; submit.disabled = true;
        try {
          await api(`/api/topics/${encodeURIComponent(c.topicId)}/adjust`, { method: 'POST', body: JSON.stringify({ component: sel.value, value: Number(val.value), reason: reason.value }) });
          await rerender();
        } catch (e) { err.textContent = e.message; submit.disabled = false; }
      });
      return form;
    };

    const total = Object.values(data.buckets).reduce((a, x) => a + x.length, 0);
    return [
      h('h1', {}, 'Trend Radar'),
      h('p', { class: 'muted' }, `Điểm hiệu lực = điểm mới nhất + điều chỉnh tay (lịch sử điểm không bị sửa). Phiên bản chấm điểm ${data.scoringVersion}. Điểm là ước lượng từ dữ liệu hiện có, không phải dự báo.`),
      h('div', { class: 'row' }, scoreBtn, spin), errBox,
      total ? null : empty(data.unscored ? 'Chưa có điểm nào. Bấm "Chấm điểm lại" (chỉ chấm chủ đề approved/proposed có tài liệu) hoặc chạy: node trendmind/cli.mjs score' : 'Chưa có chủ đề. Chạy: node trendmind/cli.mjs seed'),
      h('div', { class: 'radar-cols' }, COLS.map(([b, label]) => h('section', { class: 'radar-col', 'aria-label': label },
        h('h2', {}, label, h('span', { class: 'muted' }, ` (${data.buckets[b].length})`)),
        data.buckets[b].length ? data.buckets[b].map(card) : empty('Chưa có chủ đề trong nhóm này.')))),
      h('h2', {}, 'Chưa phân loại', h('span', { class: 'muted' }, ` (${data.buckets.unclassified.length})`)),
      h('div', { class: 'radar-strip' }, data.buckets.unclassified.length ? data.buckets.unclassified.map(card) : empty('Không có.')),
      data.unscored ? h('p', { class: 'muted' }, `${data.unscored} chủ đề chưa có điểm.`) : null,
      (data.errors ?? []).length ? h('p', { class: 'err', role: 'alert' }, `Không hiển thị được ${data.errors.length} chủ đề: ${data.errors.map((x) => `${x.topicId} (${x.error})`).join('; ')}`) : null,
    ];
  },

  async studio() {
    const [topics, info] = await Promise.all([api('/api/topics'), api('/api/scripts')]);
    const sel = h('select', { name: 'topic', 'aria-label': 'Chủ đề' }, topics.map((t) => h('option', { value: t.id }, `${t.title} (${t.category}) · ${t.claimCount} claim`)));
    if (studioTopic && topics.some((t) => t.id === studioTopic)) sel.value = studioTopic;
    const genBtn = h('button', { type: 'button' }, 'Tạo ý tưởng');
    const spin = h('span', { class: 'muted', role: 'status' }, '');
    const errBox = h('div', { class: 'err', role: 'alert' }, '');
    const ideasBox = h('div', {});
    const showErr = (e) => { errBox.textContent = e ? (e.message ?? String(e)) : ''; };

    const ideaCard = (i) => {
      const btn = h('button', { type: 'button' }, 'Tạo script');
      const st = h('span', { class: 'muted', role: 'status' }, '');
      btn.addEventListener('click', async () => {
        btn.disabled = true; st.textContent = 'Đang tạo script…'; showErr(null);
        try {
          const r = await api('/api/scripts', { method: 'POST', body: JSON.stringify({ ideaId: i.id }) });
          location.hash = `#/script/${encodeURIComponent(r.script.id)}`;
        } catch (e) { showErr(e); } finally { btn.disabled = false; st.textContent = ''; }
      });
      return h('article', { class: 'radar-card' },
        h('div', { class: 'rc-head' }, h('span', {}, i.title), h('span', { class: 'badge conf-medium' }, SERIES_LABEL[i.series] ?? i.series)),
        h('div', { class: 'muted' }, `Trạng thái: ${IDEA_STATUS[i.status] ?? i.status} · ${i.claimIds.length} claim`, demoBadge(i),
          i.generatedBy ? h('span', { class: 'badge conf-medium', title: 'Provider đã sinh ý tưởng này' }, `sinh bởi: ${i.generatedBy}`) : null,
          i.droppedIdeas > 0 ? h('span', { class: 'badge no', title: 'Ý tưởng provider trả nhưng bị code loại (claimId lạ / trùng / vượt số lượng)' }, `đã loại ${i.droppedIdeas} ý tưởng`) : null),
        h('p', {}, h('b', {}, 'Đối tượng: '), i.audience), h('p', {}, h('b', {}, 'Vấn đề: '), i.problem), h('p', {}, h('b', {}, 'Góc nhìn: '), i.angle),
        h('div', { class: 'actions' }, btn, st));
    };
    const loadIdeas = async () => {
      if (!sel.value) { ideasBox.replaceChildren(empty('Chưa có chủ đề.')); return; }
      studioTopic = sel.value;
      try {
        const r = await api(`/api/ideas?topicId=${encodeURIComponent(sel.value)}`);
        ideasBox.replaceChildren(...(r.ideas.length ? [h('div', { class: 'radar-strip' }, r.ideas.map(ideaCard))] : [empty('Chủ đề này chưa có ý tưởng. Bấm "Tạo ý tưởng".')]));
      } catch (e) { showErr(e); }
    };
    sel.addEventListener('change', () => { showErr(null); loadIdeas(); });
    genBtn.addEventListener('click', async () => {
      if (!sel.value) { showErr(new Error('Chưa chọn chủ đề.')); return; }
      genBtn.disabled = true; spin.textContent = 'Đang tạo ý tưởng… (có thể mất vài chục giây)'; showErr(null);
      try { await api('/api/ideas', { method: 'POST', body: JSON.stringify({ topicId: sel.value }) }); await loadIdeas(); } catch (e) { showErr(e); } finally { genBtn.disabled = false; spin.textContent = ''; }
    });
    await loadIdeas();
    return [
      h('h1', {}, 'Content Studio'),
      h('p', { class: 'muted' }, 'Chọn chủ đề đã có claim (có bằng chứng) để tạo 3-5 góc nội dung; mỗi góc có thể tạo script nháp. Mọi script phải qua cổng duyệt của người trước khi xuất; không có đăng tự động.'),
      topics.length ? null : empty('Chưa có chủ đề. Chạy: node trendmind/cli.mjs seed'),
      h('div', { class: 'row' }, sel, genBtn, spin), errBox,
      h('h2', {}, 'Ý tưởng của chủ đề'), ideasBox,
      h('h2', {}, 'Kịch bản gần đây'), scriptsTable(info.scripts),
    ];
  },
  async script() {
    const info = await api('/api/scripts');
    return [
      h('h1', {}, 'Video Script Editor'),
      h('p', { class: 'muted' }, 'Chọn một kịch bản để sửa và duyệt. Tạo kịch bản mới từ ý tưởng trong Content Studio.'),
      scriptsTable(info.scripts),
    ];
  },
  async scriptEditor(id) {
    const d = await api(`/api/scripts/${encodeURIComponent(id)}`);
    return scriptEditorNodes(d);
  },
  async settings() {
    const [s, sc, rr] = await Promise.all([api('/api/settings'), api('/api/settings/schedules'), api('/api/automation/runs')]);
    const JOB_LABEL = {
      'collect-daily': 'Thu thập dữ liệu', 'report-daily': 'Báo cáo hằng ngày', 'research-weekly': 'Nghiên cứu hằng tuần (nháp)',
      ideas: 'Tạo ý tưởng (nháp)', refresh: 'Chấm lại điểm', 'performance-report': 'Báo cáo hiệu suất',
    };
    const STATUS_LABEL = { ok: 'ổn', partial: 'một phần', error: 'lỗi' };
    const fmtTime = (v) => (v ? String(v).replace('T', ' ').slice(0, 16) : '—');
    const providerNote = s.activeProvider === 'offline' && s.provider !== 'offline'
      ? `Đang dùng provider offline (cấu hình là "${s.provider}" nhưng không dùng được): kết quả chỉ là trích xuất theo luật, chất lượng thấp.`
      : s.activeProvider ? `Đang dùng provider "${s.activeProvider}".` : 'Chưa xác định provider đang dùng.';

    const generalErr = h('div', { class: 'err', role: 'alert' }, '');
    const saveSt = h('span', { class: 'muted', role: 'status' }, '');
    const rows = Object.entries(sc.schedules).map(([job, v]) => {
      const cron = h('input', { type: 'text', name: `cron-${job}`, value: v.cron, size: '14', 'aria-label': `Cron của ${job}`, maxlength: '100' });
      const on = h('input', { type: 'checkbox', name: `enabled-${job}`, 'aria-label': `Bật ${job}` });
      on.checked = v.enabled === true;
      const err = h('div', { class: 'err', role: 'alert' }, '');
      const runBtn = h('button', { type: 'button' }, 'Chạy ngay'); const spin = h('span', { class: 'muted', role: 'status' }, '');
      runBtn.addEventListener('click', async () => {
        runBtn.disabled = true; err.textContent = ''; spin.textContent = 'Đang chạy… (có thể mất vài phút)';
        try {
          const run = await api('/api/automation/run', { method: 'POST', body: JSON.stringify({ job }) });
          if (run.status === 'ok' && run.persisted !== false) rerender();
          else { err.textContent = `Kết quả: ${run.status}${run.persisted === false ? ' (không ghi được lịch sử chạy)' : ''}. ${(run.errors ?? []).join('; ')}`; spin.textContent = ''; runBtn.disabled = false; }
        } catch (e) { err.textContent = e?.message ?? String(e); spin.textContent = ''; runBtn.disabled = false; }
      });
      return { job, cron, on, err, cells: [h('span', {}, h('b', {}, JOB_LABEL[job] ?? job), h('div', { class: 'muted' }, job)), cron, on, fmtTime(v.lastRunAt), v.enabled ? fmtTime(v.nextDue) : `${fmtTime(v.nextDue)} (đang tắt)`, h('div', {}, runBtn, spin, err)] };
    });
    const saveBtn = h('button', { type: 'button' }, 'Lưu lịch');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true; generalErr.textContent = ''; saveSt.textContent = 'Đang lưu…'; for (const r of rows) r.err.textContent = '';
      const body = { schedules: Object.fromEntries(rows.map((r) => [r.job, { cron: r.cron.value.trim(), enabled: r.on.checked }])) };
      try { await api('/api/settings/schedules', { method: 'PUT', body: JSON.stringify(body) }); saveSt.textContent = 'Đã lưu.'; rerender(); } catch (e) {
        saveSt.textContent = '';
        const parts = String(e?.message ?? e).replace(/^Cron không hợp lệ: /, '').split('; ');
        let placed = false;
        for (const part of parts) { const r = rows.find((x) => part.startsWith(`${x.job}: `)); if (r && e.status === 422) { r.err.textContent = part.slice(r.job.length + 2); placed = true; } }
        if (!placed) generalErr.textContent = e?.message ?? String(e);
      } finally { saveBtn.disabled = false; }
    });

    return [
      h('h1', {}, 'Cài đặt'),
      h('div', { class: 'empty' }, h('b', {}, 'Không có tự đăng bài. Mọi kịch bản cần duyệt thủ công.'),
        h('div', {}, 'Lịch chỉ có hiệu lực khi một công cụ bên ngoài (cron hoặc launchd) gọi định kỳ lệnh ', h('code', {}, 'npm run tm -- run-due'), '. Giao diện này không tự chạy nền và chỉ lưu lịch; mặc định mọi job đang tắt.')),
      h('h2', {}, 'LLM provider'),
      table(['Khoá', 'Giá trị'], [
        ['Cấu hình', s.provider], ['Đang dùng', s.activeProvider ?? '—'], ['Model', s.model ?? '—'],
        ['API key Anthropic', s.hasApiKey ? 'đã đặt' : 'chưa đặt'], ['GitHub token', s.hasGithubToken ? 'đã đặt' : 'chưa đặt'],
      ]),
      h('p', { class: 'muted' }, providerNote),
      ...s.llmWarnings.map((w) => h('div', { class: 'err' }, `Cảnh báo: ${w}`)),
      h('h2', {}, 'Dữ liệu'),
      table(['Khoá', 'Giá trị'], [['Thư mục dữ liệu (chỉ xem)', s.dataDir], ['Cổng', s.port], ['Phiên bản chấm điểm', s.scoringVersion], ['Lệch múi giờ lịch (phút so với UTC)', sc.timezoneOffsetMinutes]]),
      h('h2', {}, 'Lịch chạy (cron 5 trường: phút giờ ngày tháng thứ)'),
      table(['Job', 'Cron', 'Bật', 'Lần chạy gần nhất (UTC)', 'Kế tiếp (UTC)', 'Thao tác'], rows.map((r) => r.cells)),
      h('div', { class: 'row' }, saveBtn, saveSt), generalErr,
      h('h2', {}, 'Lần chạy gần đây'),
      rr.runs.length ? table(['Thời điểm (UTC)', 'Job', 'Trạng thái', 'Chi tiết'], rr.runs.slice(0, 20).map((r) => [fmtTime(r.startedAt), r.job, STATUS_LABEL[r.status] ?? r.status, (r.errors ?? []).join('; ') || (r.stats?.note ?? '')])) : empty('Chưa có lần chạy nào.'),
      h('h2', {}, 'Trọng số chấm điểm'), table(['Thành phần', 'Trọng số'], Object.entries(s.weights).map(([k, v]) => [k, v])),
    ];
  },
};

// ---- Published Content + Performance Analytics ----
const PLATFORM_LABEL = { youtube_shorts: 'YouTube Shorts', facebook_reels: 'Facebook Reels', instagram_reels: 'Instagram Reels' };
const WARN_LABEL = {
  no_data: 'Chưa có dữ liệu chỉ số nào: hãy ghi nhận bài đã đăng rồi nhập chỉ số (tay hoặc CSV).',
  insufficient_data: 'Dữ liệu chưa đủ (số bài ít hơn ngưỡng tối thiểu): mọi nhóm bên dưới chỉ mang tính tham khảo, cột "Số bài" cho biết mẫu.',
  includes_demo: 'Báo cáo có lẫn dữ liệu DEMO (giữ chỗ, không phải số liệu thật).',
  orphan_metrics: 'Có dòng chỉ số không gắn với bài đăng hợp lệ; các dòng đó bị bỏ qua.',
  no_duration_group: 'Chưa có nhóm độ dài nào đủ số bài có tỷ lệ xem hết để so sánh.',
  duration_tie: 'Các nhóm độ dài đang hoà điểm nên chưa chọn nhóm tốt nhất.',
};
const METRIC_COLS = [['views', 'Lượt xem'], ['reach', 'Tiếp cận'], ['avgWatchTimeS', 'TG xem TB (s)'], ['retention', 'Giữ chân'], ['completionRate', 'Xem hết'], ['likes', 'Thích'], ['comments', 'Bình luận'], ['shares', 'Chia sẻ'], ['saves', 'Lưu'], ['followersGained', 'Người theo dõi mới']];
const cell = (v) => (v === null || v === undefined ? '—' : String(v));
const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 1000) / 10}%`);
const field = (label, input) => h('div', { class: 'field' }, h('label', {}, label, input));
// Chạy action với nút khóa + thông báo; luôn mở khóa khi lỗi (finally).
function wireSubmit(btn, status, errBox, action, onOk) {
  btn.addEventListener('click', async () => {
    btn.disabled = true; errBox.textContent = ''; status.textContent = 'Đang gửi…';
    try { const r = await action(); status.textContent = ''; await onOk(r); } catch (e) { errBox.textContent = e?.message ?? String(e); status.textContent = ''; } finally { btn.disabled = false; }
  });
}
const rerender = () => window.dispatchEvent(new Event('hashchange'));
let lastImport = null;

views.published = async function published() {
  const [pubs, scripts, mets] = await Promise.all([api('/api/publications'), api('/api/scripts'), api('/api/metrics')]);
  const exported = scripts.scripts.filter((x) => x.status === 'exported');
  const byPub = new Map();
  for (const m of mets.metrics) { if (!byPub.has(m.publicationId)) byPub.set(m.publicationId, []); byPub.get(m.publicationId).push(m); }

  const sel = h('select', { name: 'scriptId' }, exported.map((x) => h('option', { value: x.id }, `${x.title || x.id}${x.demo ? ' [DEMO]' : ''}`)));
  const plat = h('select', { name: 'platform' }, Object.entries(PLATFORM_LABEL).map(([k, v]) => h('option', { value: k }, v)));
  const dur = h('select', { name: 'durationS' }, h('option', { value: '' }, 'theo lần xuất'), [30, 45, 60].map((d) => h('option', { value: String(d) }, `${d} giây`)));
  const when = h('input', { type: 'datetime-local', name: 'publishedAt', required: 'required' });
  const url = h('input', { type: 'text', name: 'url', placeholder: 'https://… (tuỳ chọn, chỉ lưu, không bao giờ tự mở)', maxlength: '2000' });
  const notes = h('input', { type: 'text', name: 'notes', placeholder: 'Ghi chú (tuỳ chọn)', maxlength: '1000' });
  const btn = h('button', { type: 'button' }, 'Ghi nhận bài đã đăng'); const st = h('span', { class: 'muted', role: 'status' }, ''); const err = h('div', { class: 'err', role: 'alert' }, '');
  if (!exported.length) btn.disabled = true;
  wireSubmit(btn, st, err, () => {
    if (!sel.value || !when.value) throw new Error('Chọn script và thời điểm đăng.');
    const body = { scriptId: sel.value, platform: plat.value, publishedAt: new Date(when.value).toISOString() };
    if (dur.value) body.durationS = Number(dur.value);
    if (url.value.trim()) body.url = url.value.trim();
    if (notes.value.trim()) body.notes = notes.value.trim();
    return api('/api/publications', { method: 'POST', body: JSON.stringify(body) });
  }, rerender);

  const card = (p) => {
    const ms = [...(byPub.get(p.id) ?? [])].sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : -1));
    const inputs = Object.fromEntries(METRIC_COLS.map(([k, label]) => [k, h('input', { type: 'text', name: k, inputmode: 'decimal', placeholder: label, 'aria-label': label, size: '10' })]));
    const cap = h('input', { type: 'date', name: 'capturedAt', 'aria-label': 'Ngày chụp chỉ số' });
    const mbtn = h('button', { type: 'button' }, 'Thêm dòng chỉ số'); const mst = h('span', { class: 'muted', role: 'status' }, ''); const merr = h('div', { class: 'err', role: 'alert' }, '');
    wireSubmit(mbtn, mst, merr, () => {
      if (!cap.value) throw new Error('Chọn ngày chụp chỉ số.');
      const body = { publicationId: p.id, platform: p.platform, capturedAt: cap.value };
      for (const [k, el] of Object.entries(inputs)) if (el.value.trim() !== '') body[k] = el.value.trim();
      return api('/api/metrics', { method: 'POST', body: JSON.stringify(body) });
    }, rerender);
    return h('article', { class: 'radar-card' },
      h('div', { class: 'rc-head' }, h('span', {}, p.script ? h('a', { href: `#/script/${encodeURIComponent(p.script.id)}` }, p.script.title || p.script.id) : `Script ${p.scriptId} (không còn)`, demoBadge(p)),
        h('span', { class: 'badge conf-medium' }, PLATFORM_LABEL[p.platform] ?? p.platform)),
      h('div', { class: 'muted' }, `Đăng ${fmtDate(p.publishedAt)} · ${p.durationS ?? '?'} giây · `, p.url ? link(p.url, 'Mở bài đăng') : 'không có URL', p.notes ? ` · ${p.notes}` : ''),
      ms.length ? table(['Chụp lúc', 'Nguồn', ...METRIC_COLS.map(([, l]) => l)], ms.map((m) => [fmtDate(m.capturedAt), m.source, ...METRIC_COLS.map(([k]) => (k === 'retention' || k === 'completionRate' ? pct(m[k]) : cell(m[k])))])) : empty('Chưa có chỉ số.'),
      h('div', { class: 'row' }, cap, Object.values(inputs), mbtn, mst), h('div', { class: 'muted' }, 'Giữ chân/xem hết: nhập 0-1 hoặc 0-100 (có thể kèm %). Ô trống = không có dữ liệu (không phải 0).'), merr);
  };
  return [
    h('h1', {}, 'Published Content'),
    h('p', { class: 'muted' }, 'Bài do BẠN đăng thủ công; hệ thống không tự đăng và không bao giờ truy cập URL bạn nhập. Chỉ script đã xuất (exported) mới ghi nhận được.'),
    h('h2', {}, 'Ghi nhận bài đã đăng'),
    exported.length ? null : empty('Chưa có script nào ở trạng thái đã xuất. Duyệt và xuất một script trước.'),
    h('div', { class: 'row' }, sel, plat, dur, when), h('div', { class: 'row' }, url, notes, btn, st), err,
    h('h2', {}, 'Bài đã đăng'),
    pubs.publications.length ? pubs.publications.map(card) : empty('Chưa ghi nhận bài đăng nào.'),
  ];
};

function reportNodes(res) {
  const r = res.report;
  const warns = r.warnings.map((w) => h('div', { class: 'later-box' }, WARN_LABEL[w] ?? w));
  if (!r.sampleSize) return [...warns];
  const groups = (rows, head, mk) => (rows.length ? table(head, rows.map(mk)) : empty('Chưa đủ dữ liệu.'));
  return [
    ...warns,
    h('p', { class: 'muted' }, `Số bài có chỉ số: ${r.sampleSize} (ngưỡng tối thiểu ${r.minSample}). Mỗi bài dùng dòng chỉ số MỚI NHẤT; ô trống không được tính là 0. Điểm = trung bình (giữ chân, xem hết) hiện có.`),
    h('h2', {}, 'Độ dài tốt nhất'),
    r.bestDuration ? h('p', {}, h('b', {}, `${r.bestDuration} giây`), ' có tỷ lệ xem hết trung bình cao nhất (chỉ xét nhóm có ít nhất 2 bài).') : h('p', { class: 'muted' }, 'Chưa chọn được.'),
    groups(r.durationGroups, ['Độ dài', 'Số bài', 'Số bài có xem hết', 'Xem hết TB'], (g) => [`${g.durationS} giây`, g.publications, g.basedOnN, pct(g.meanCompletionRate)]),
    h('h2', {}, 'Chủ đề'), groups(r.topTopics, ['Chủ đề', 'Số bài', 'Điểm', 'Lượt xem TB'], (g) => [g.label, g.basedOnN, pct(g.score), cell(g.meanViews)]),
    h('h2', {}, 'Góc nội dung'), groups(r.topAngles, ['Góc', 'Số bài', 'Điểm', 'Lượt xem TB'], (g) => [g.label, g.basedOnN, pct(g.score), cell(g.meanViews)]),
    h('h2', {}, 'Hook (3 giây đầu)'), groups(r.topHooks, ['Hook', 'Số bài', 'Điểm', 'Lượt xem TB'], (g) => [g.hook, g.basedOnN, pct(g.score), cell(g.meanViews)]),
    h('h2', {}, 'Theo nền tảng'), groups(r.platformDiff, ['Nền tảng', 'Số bài', 'Lượt xem TB', 'Giữ chân TB', 'Xem hết TB'], (p) => [PLATFORM_LABEL[p.platform] ?? p.platform, p.n, cell(p.meanViews), pct(p.meanRetention), pct(p.meanCompletionRate)]),
    h('h2', {}, 'Khuyến nghị (chỉ tham khảo)'),
    h('p', { class: 'muted' }, res.note),
    res.recommendations.length ? h('ul', {}, res.recommendations.map((x) => h('li', {}, x.text, h('span', { class: 'badge conf-low' }, x.strength === 'moderate' ? 'vừa' : 'yếu'), h('div', { class: 'muted' }, `Dựa trên ${x.basedOnN} bài. ${x.caveat}`)))) : empty('Chưa có khuyến nghị.'),
  ];
}

views.analytics = async function analytics() {
  const platSel = h('select', { name: 'platform', 'aria-label': 'Lọc nền tảng' }, h('option', { value: '' }, 'Mọi nền tảng'), Object.entries(PLATFORM_LABEL).map(([k, v]) => h('option', { value: k }, v)));
  const serSel = h('select', { name: 'series', 'aria-label': 'Lọc series' }, h('option', { value: '' }, 'Mọi series'), Object.entries(SERIES_LABEL).map(([k, v]) => h('option', { value: k }, v)));
  const box = h('div', {}); const aerr = h('div', { class: 'err', role: 'alert' }, '');
  const load = async () => {
    aerr.textContent = '';
    try {
      const q = new URLSearchParams(); if (platSel.value) q.set('platform', platSel.value); if (serSel.value) q.set('series', serSel.value);
      const res = await api(`/api/analytics${q.size ? `?${q}` : ''}`);
      box.replaceChildren(...[res.report.demo ? h('h2', {}, 'Báo cáo ', h('span', { class: 'badge demo' }, 'DEMO')) : null, ...reportNodes(res)].filter(Boolean));
    } catch (e) { aerr.textContent = e.message; }
  };
  platSel.addEventListener('change', load); serSel.addEventListener('change', load);

  const ta = h('textarea', { name: 'csv', rows: '8', 'aria-label': 'Nội dung CSV', spellcheck: 'false', placeholder: 'Dán nội dung CSV, hoặc chọn file bên dưới' });
  const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'Chọn file CSV' });
  const out = h('div', { class: 'result', role: 'status' }); const ierr = h('div', { class: 'err', role: 'alert' }, '');
  const ibtn = h('button', { type: 'button' }, 'Nhập CSV'); const ist = h('span', { class: 'muted', role: 'status' }, '');
  const showResult = (r) => out.replaceChildren(
    h('p', {}, `Đã nhập ${r.imported} dòng, bỏ qua ${r.skipped} dòng trùng, ${r.errors.length} lỗi.`),
    ...r.warnings.map((w) => h('div', { class: 'muted' }, `Cảnh báo (dòng ${w.line}): ${w.message}`)),
    r.errors.length ? table(['Dòng', 'Mã', 'Lỗi'], r.errors.map((e) => [e.line, e.code, e.message])) : null);
  if (lastImport) showResult(lastImport);
  file.addEventListener('change', () => {
    const f = file.files?.[0]; ierr.textContent = '';
    if (!f) return;
    if (f.size > 1024 * 1024) { ierr.textContent = 'File quá lớn (tối đa 1 MB qua giao diện; dùng CLI "metrics import" cho file lớn hơn).'; file.value = ''; return; }
    const fr = new FileReader();
    fr.onload = () => { ta.value = String(fr.result ?? ''); };
    fr.onerror = () => { ierr.textContent = 'Không đọc được file.'; };
    fr.readAsText(f, 'utf-8');
  });
  wireSubmit(ibtn, ist, ierr, () => {
    if (!ta.value.trim()) throw new Error('Chưa có nội dung CSV.');
    return api('/api/metrics/import', { method: 'POST', body: JSON.stringify({ csv: ta.value }) });
  }, async (r) => { lastImport = r; showResult(r); await load(); });
  await load();
  return [
    h('h1', {}, 'Performance Analytics'),
    h('p', { class: 'muted' }, 'Nhập chỉ số do BẠN tải từ nền tảng (CSV hoặc nhập tay ở Published Content); hệ thống không đọc analytics của nền tảng. Nhập lại cùng file không tạo dòng trùng; cùng khoá khác giá trị bị báo conflict, không ghi đè.'),
    h('h2', {}, 'Nhập CSV'),
    h('p', { class: 'muted' }, 'Cột: publicationId, platform, capturedAt, views, reach, avgWatchTimeS, retention, completionRate, likes, comments, shares, saves, followersGained. Ô trống = không có dữ liệu; retention/completionRate nhận 0-1 hoặc 0-100 (có thể kèm %).'),
    ta, h('div', { class: 'row' }, file, ibtn, ist), ierr, out,
    h('h2', {}, 'Phân tích'), h('div', { class: 'row' }, platSel, serSel), aerr, box,
  ];
};

function placeholder(sc) {
  return [h('h1', {}, sc.label), h('div', { class: 'later-box' }, LATER)];
}

function buildNav() {
  const nav = $('#nav');
  nav.replaceChildren(...SCREENS.map((sc) => h('a', { href: sc.hash, 'data-screen': sc.screen, class: sc.later ? 'later' : '' }, h('span', {}, sc.label), sc.later ? h('small', {}, 'sau') : h('small', {}, sc.key ? `g ${sc.key}` : ''))));
  $('#help').replaceChildren(
    h('div', {}, h('kbd', {}, '/'), ' tìm / nhảy tới chủ đề'),
    h('div', {}, h('kbd', {}, 'g'), ' rồi ', h('kbd', {}, 'o'), ' tổng quan, ', h('kbd', {}, 't'), ' chủ đề, ', h('kbd', {}, 'l'), ' thư viện, ', h('kbd', {}, 'r'), ' nghiên cứu, ', h('kbd', {}, 's'), ' nguồn, ', h('kbd', {}, 'e'), ' cài đặt, ', h('kbd', {}, 'd'), ' Trend Radar, ', h('kbd', {}, 'c'), ' Content Studio, ', h('kbd', {}, 'v'), ' kịch bản, ', h('kbd', {}, 'p'), ' bài đã đăng, ', h('kbd', {}, 'a'), ' hiệu suất'),
    h('div', {}, h('kbd', {}, 'Esc'), ' thoát ô tìm'),
  );
}

let navToken = 0;
async function route() {
  const token = ++navToken;
  const hash = location.hash || '#/overview';
  const [, seg, arg] = hash.split('/');
  const main = $('#main');
  let screen = seg;
  let nodes;
  try {
    if (seg === 'topic' && arg) { screen = 'topics'; nodes = await views.topic(decodeURIComponent(arg)); }
    else if (seg === 'script' && arg) { screen = 'script'; nodes = await views.scriptEditor(decodeURIComponent(arg)); }
    else {
      const sc = SCREENS.find((x) => x.screen === seg) ?? SCREENS[0];
      screen = sc.screen;
      nodes = sc.later ? placeholder(sc) : await views[sc.screen]();
    }
  } catch (e) {
    nodes = [h('h1', {}, 'Lỗi'), h('p', { class: 'err' }, e.message)];
  }
  if (token !== navToken) return;
  main.replaceChildren(...nodes.flat().filter(Boolean));
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('active', a.dataset.screen === screen);
  main.focus({ preventScroll: true });
}

// Phím tắt: '/' focus ô tìm; 'g' + chữ cái đi tới màn.
let gPending = false; let gTimer;
function onKey(ev) {
  const typing = ev.target instanceof HTMLElement && ev.target.matches('input, textarea, select');
  if (ev.key === 'Escape' && typing) { ev.target.blur(); return; }
  if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.key === '/') { ev.preventDefault(); $('#jump').focus(); return; }
  if (gPending) {
    gPending = false; clearTimeout(gTimer);
    const sc = SCREENS.find((x) => x.key === ev.key);
    if (sc) location.hash = sc.hash;
    return;
  }
  if (ev.key === 'g') { gPending = true; gTimer = setTimeout(() => { gPending = false; }, 1200); }
}

async function jump(ev) {
  if (ev.key !== 'Enter') return;
  const q = ev.target.value.trim().toLowerCase();
  if (!q) return;
  try {
    const ts = await api('/api/topics');
    const t = ts.find((x) => x.title.toLowerCase().includes(q) || x.slug.includes(q));
    if (t) { location.hash = `#/topic/${encodeURIComponent(t.id)}`; ev.target.value = ''; ev.target.blur(); }
    else { ev.target.setCustomValidity('Không có chủ đề khớp'); ev.target.reportValidity(); }
  } catch (e) { ev.target.setCustomValidity(`Không tải được danh sách chủ đề: ${e?.message ?? e}`); ev.target.reportValidity(); }
}

buildNav();
document.addEventListener('keydown', onKey);
$('#jump').addEventListener('keydown', jump);
$('#jump').addEventListener('input', (ev) => ev.target.setCustomValidity(''));
window.addEventListener('hashchange', route);
route();
