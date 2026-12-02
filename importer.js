// טעינת נתוני הפתיחה (מקובץ course-seed.json הפרטי) ושל הקבצים הרשמיים.
import { OFFICIAL_FILES, lessonId } from './seed.js';

const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return h.toString(36); };
export const personId = (p) => (p.email ? p.email.trim().toLowerCase() : 'nomail-' + hash(p.name));

export function officialMeta(f) {
  return {
    lessonId: lessonId(f.lesson), type: f.type, kind: 'file', official: true, title: f.title, author: f.author || '',
    section: f.section || '', status: f.status || '', lang: 'he', originalName: f.file,
    uploaderEmail: '', uploaderName: 'חומרי הקורס',
  };
}

// לא דורס שיבוצים, אנשים או חומרים שכבר קיימים. את השיעורים מעדכן.
export async function runSeedImport(api, seed, log) {
  if (!seed || seed.version !== 1) throw new Error('זה לא קובץ הנתונים הנכון (course-seed.json)');
  const cur = await api.loadAll();
  const missing = (rows, n) => { const has = new Set(cur[n].map((x) => x.id)); return rows.filter(([id]) => !has.has(id)); };
  await api.batchSet('lessons', seed.lessons); log(`שיעורים: ${seed.lessons.length}`);
  const ppl = missing(seed.people, 'people'); await api.batchSet('people', ppl); log(`אנשים חדשים: ${ppl.length}`);
  const sl = missing(seed.slots, 'slots'); await api.batchSet('slots', sl); log(`שיבוצים חדשים: ${sl.length}`);
  const it = missing(seed.officialItems, 'items'); await api.batchSet('items', it); log(`חומרים רשמיים (ממתינים לקובץ): ${it.length}`);
  const rows = Object.entries(seed.text || {});
  for (const [k, t] of rows) await api.batchSet('searchText', [[k, { text: t }]]);
  log(`טקסט לחיפוש במאמרים: ${rows.length}`);
  log('הסתיים ✓');
}

const norm = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
export const matchOfficial = (name) => OFFICIAL_FILES.find((f) => norm(f.file) === norm(name)) || null;

// תמונת BMP כבדה → JPEG קל
export async function bmpToJpeg(file) {
  const img = await createImageBitmap(file);
  const c = new OffscreenCanvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  return new File([blob], file.name.replace(/\.bmp$/i, '.jpg'), { type: 'image/jpeg' });
}

export async function uploadOfficialFiles(api, files, log, onProgress) {
  let ok = 0;
  for (const raw of files) {
    const f = matchOfficial(raw.name);
    if (!f) { log(`דילוג (לא ברשימה): ${raw.name}`); continue; }
    const file = /\.bmp$/i.test(raw.name) ? await bmpToJpeg(raw) : raw;
    log(`מעלה: ${f.title}`);
    await api.uploadOfficial(f.key, file, officialMeta(f), (p) => onProgress && onProgress(f, p));
    ok++;
  }
  log(`הועלו ${ok} קבצים ✓`);
}
