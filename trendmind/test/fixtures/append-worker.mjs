// FIXTURE (test only): tiến trình con ghi N dòng JSONL vào một file, dùng cho test khoá liên tiến trình.
import { appendJsonl } from '../../src/storage/store.mjs';

const [file, tag, n] = process.argv.slice(2);
for (let i = 0; i < Number(n); i++) await appendJsonl(file, { tag, i });
