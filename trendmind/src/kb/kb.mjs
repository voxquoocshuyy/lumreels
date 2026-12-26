// Ghi/đọc/liệt kê tài liệu nghiên cứu trong knowledge/<category>/<slug>.{md,json}.
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES } from '../storage/schemas.mjs';
import { readJson, writeJsonAtomic, writeTextAtomic } from '../storage/store.mjs';
import { renderResearchDocFull, SLUG_RE } from './render.mjs';

export { SECTIONS, renderResearchDoc, ResearchDocSchema } from './render.mjs';

// Kiểm category/slug và đường dẫn nằm trong knowledgeDir. Trả { dir, base }.
function safePaths(knowledgeDir, category, slug) {
  if (!CATEGORIES.includes(category)) throw new Error(`kb: category không hợp lệ: ${category}`);
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) throw new Error(`kb: slug không hợp lệ: ${slug}`);
  const root = path.resolve(knowledgeDir);
  const dir = path.resolve(root, category);
  const base = path.resolve(dir, slug);
  if (!dir.startsWith(root + path.sep) || !base.startsWith(dir + path.sep)) throw new Error('kb: đường dẫn ra ngoài knowledgeDir');
  return { dir, base };
}

export async function writeResearchDoc(knowledgeDir, category, slug, doc) {
  const { base } = safePaths(knowledgeDir, category, slug);
  if (doc?.category !== category || doc?.slug !== slug) throw new Error('kb: category/slug của doc không khớp tham số');
  const { markdown, citedDocumentIds, claimIds, doc: d } = renderResearchDocFull(doc);
  const mdPath = `${base}.md`; const jsonPath = `${base}.json`;
  await writeTextAtomic(mdPath, markdown);
  await writeJsonAtomic(jsonPath, {
    topicId: d.topicId, category, slug, title: d.title, lastUpdated: d.lastUpdated,
    claimIds, documentIds: citedDocumentIds, schemaVersion: 1,
  });
  return { mdPath, jsonPath };
}

export function readResearchDoc(knowledgeDir, category, slug) {
  const { base } = safePaths(knowledgeDir, category, slug);
  const meta = readJson(`${base}.json`, null);
  if (!meta) return null;
  let markdown = null;
  try { markdown = fs.readFileSync(`${base}.md`, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return { meta, markdown };
}

/** Như listResearchDocs nhưng trả {docs, errors[]}: file report .json hỏng bị bỏ qua và liệt kê, không làm hỏng cả danh sách. */
export function listResearchDocsDetailed(knowledgeDir) {
  const out = []; const errors = [];
  for (const category of CATEGORIES) {
    let names;
    try { names = fs.readdirSync(path.join(knowledgeDir, category)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
      try {
        const meta = readJson(path.join(knowledgeDir, category, n), null);
        if (meta) out.push(meta);
      } catch (e) { errors.push({ file: `${category}/${n}`, error: String(e?.message ?? e).slice(0, 200) }); }
    }
  }
  return { docs: out, errors };
}

export function listResearchDocs(knowledgeDir) { return listResearchDocsDetailed(knowledgeDir).docs; }
