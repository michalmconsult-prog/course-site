import { firebaseConfig } from './config.js';
import { COURSE, OFFICIAL_FILES } from './seed.js';
import { runSeedImport, uploadOfficialFiles, personId } from './importer.js';

const DEMO = !firebaseConfig.apiKey || firebaseConfig.apiKey === 'PASTE_HERE';
const api = DEMO
  ? (await import('./demo-api.js')).createDemoApi(await fetch('./course-seed.json').then((r) => (r.ok ? r.json() : null)).catch(() => null))
  : (await import('./firebase-api.js')).createFirebaseApi(firebaseConfig);

// ---------------------------------------------------------------- קבועים
const TYPES = {
  article: 'מאמר', presentation: 'מצגת', summary: 'תקציר', analysis: 'ניתוח', podcast: 'פודקאסט',
  lessonSummary: 'סיכום שיעור', documentation: 'תיעוד', feedback: 'משוב', form: 'טופס', course: 'מסמך קורס', other: 'אחר',
};
const UPLOAD_TYPES = ['summary', 'analysis', 'podcast', 'lessonSummary', 'documentation', 'feedback', 'presentation', 'other'];
const ADMIN_TYPES = Object.keys(TYPES);
const LANGS = { he: 'עברית', en: 'אנגלית', both: 'עברית + אנגלית' };
const TOOLS = ['Claude', 'NotebookLM', 'ChatGPT', 'Gemini', 'אחר'];
const KINDS = { co: 'הנחיה בקו', individual: 'הנחיה אישית', documentation: 'תיעוד', refreshments: 'כיבוד' };
const DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

const S = { user: null, person: null, admin: false, data: null, searchText: null, filters: {}, open: {} };
const $app = document.getElementById('app');

// ---------------------------------------------------------------- כלים
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDate = (iso, withDay = true) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${withDay ? `יום ${DAYS[dt.getDay()]}' · ` : ''}${d}.${m}.${String(y).slice(2)}`;
};
const fmtTs = (ts) => (ts ? new Date(ts).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '');
const fmtSize = (b) => (!b ? '' : b > 1048576 ? (b / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(b / 1024)) + 'KB');
const me = () => S.user?.email || '';
const myName = () => S.person?.name || S.user?.name || me();
const lessons = () => [...S.data.lessons].sort((a, b) => a.date.localeCompare(b.date) || (a.num || 0) - (b.num || 0));
const realLessons = () => lessons().filter((l) => !l.noMeeting);
const lessonById = (id) => S.data.lessons.find((l) => l.id === id);
const nextLesson = () => realLessons().find((l) => l.date >= todayIso()) || realLessons().at(-1);
const lessonLabel = (id) => { if (id === 'course') return 'חומרי קורס כלליים'; const l = lessonById(id); return l ? `שיעור ${l.num} · ${fmtDate(l.date, false)}` : ''; };
const itemsOf = (lid) => S.data.items.filter((i) => i.lessonId === lid);
const articles = () => S.data.items.filter((i) => i.official && i.type === 'article');
const articleTitle = (key) => S.data.items.find((i) => i.id === key)?.title || '';
const canEdit = (it) => S.admin || (it.uploaderEmail && it.uploaderEmail === me());
const isPast = (l) => l.date < todayIso();
const norm = (s) => String(s || '').normalize('NFC').replace(/[֑-ׇ]/g, '').replace(/[ךםןףץ]/g, (c) => ({ 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }[c])).replace(/[״"'׳`]/g, '').replace(/\s+/g, ' ').toLowerCase();

// ---------------------------------------------------------------- יומן פעילות
const where = (lid) => (lid === 'course' ? 'בחומרי הקורס הכלליים' : `בשיעור ${lessonById(lid)?.num ?? ''}`);
function describeItem(verb, it) {
  const art = it.articleKey ? ` למאמר "${articleTitle(it.articleKey)}"` : '';
  const how = it.kind === 'link' ? ' (קישור)' : it.kind === 'text' ? ' (טקסט)' : it.fileName ? ` (קובץ: ${it.fileName})` : '';
  return `${verb} ${TYPES[it.type] || ''} "${it.title}"${art} ${where(it.lessonId)}${how}`;
}
// כניסות ופעולות על רשימת המשתתפים נשארות פרטיות (רק מנהלים). כל השאר גלוי לכל המשתתפים.
function logAct(action, text, extra = {}) {
  if (!S.user) return;
  const { private: priv, ...rest } = extra;
  const pub = action !== 'login' && !priv;
  api.log({ at: Date.now(), email: me(), name: myName(), action, text, pub, ...rest }).catch((e) => console.warn('log', e));
}
// רשומות ישנות מלפני השינוי: מה מהן מותר להציג לכולם
const PEOPLE_ADMIN = /^(עדכון פרטי |הסרת .+ מהרשימה|הוספת .+ לרשימה)/;
const isPublicEntry = (r) => r.action !== 'login' && !(r.action === 'admin' && PEOPLE_ADMIN.test(r.text || ''));

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}
async function copy(text, msg = 'הועתק') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(msg); }
}
function md(src) {
  const lines = esc(src).split(/\r?\n/);
  let out = '', list = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const ln of lines) {
    let m;
    if ((m = ln.match(/^(#{1,4})\s+(.*)/))) { close(); out += `<h${Math.min(4, m[1].length + 1)}>${inline(m[2])}</h${Math.min(4, m[1].length + 1)}>`; }
    else if ((m = ln.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
    else if ((m = ln.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
    else if (!ln.trim()) close();
    else { close(); out += `<p>${inline(ln)}</p>`; }
  }
  close();
  return out;
}

// ---------------------------------------------------------------- התחלה
api.onAuth(async (u) => {
  S.user = u; S.person = null; S.data = null;
  if (!u) return renderLogin();
  $app.innerHTML = '<div class="empty" style="padding-top:30vh">טוען…</div>';
  try {
    S.person = await api.getPerson(u.email);
    // הכללים בשרת הם שקובעים. בעלת המערכת יכולה להיכנס גם לפני שנטענה רשימת המשתתפים.
    try { await reload(); } catch (e) { if (/permission|insufficient/i.test(e.code || e.message)) return renderDenied(); throw e; }
    if (S.person && !S.person.access) return renderDenied();
    S.admin = !S.person || !!S.person.admin;
    // מתי המשתמש/ת ביקר/ה לאחרונה, כדי לסמן בדף הבית מה חדש מאז
    S.lastSeen = 0;
    try {
      const sk = 'seen-' + u.email, ss = 'seen-session-' + u.email;
      const prev = sessionStorage.getItem(ss) ?? localStorage.getItem(sk) ?? '0';
      sessionStorage.setItem(ss, prev); localStorage.setItem(sk, String(Date.now()));
      S.lastSeen = +prev || 0;
    } catch { S.lastSeen = Date.now() - 7 * 864e5; }
    const k = 'logged-in-' + u.email;
    try { if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, '1'); logAct('login', 'כניסה למערכת'); } } catch { logAct('login', 'כניסה למערכת'); }
    route();
  } catch (e) { console.error(e); $app.innerHTML = `<div class="empty" style="padding-top:20vh">שגיאה בטעינה: ${esc(e.message)}</div>`; }
});
async function reload() { S.data = await api.loadAll(); }
window.addEventListener('hashchange', () => S.data && route());

function renderLogin() {
  $app.innerHTML = `<div class="login"><div class="card">
    <div class="chip" style="margin-bottom:12px">אזור סגור למשתתפי הקורס</div>
    <h1>${esc(COURSE.title)}</h1><p class="muted">${esc(COURSE.subtitle)}</p>
    <button class="gbtn" data-act="signin"><svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg> כניסה עם חשבון Google</button>
    <p class="small muted" style="margin-top:18px">הכניסה פתוחה רק לכתובות המייל שברשימת המשתתפים.</p>
    ${DEMO ? '<p class="small" style="color:#7a5b00">מצב הדגמה: הכניסה מתבצעת כמיכל, בלי Google.</p>' : ''}
  </div></div>`;
}
function renderDenied() {
  $app.innerHTML = `<div class="login"><div class="card"><h1>אין עדיין גישה</h1>
    <p>הכתובת <b dir="ltr">${esc(me())}</b> לא נמצאת ברשימת המשתתפים המורשים.</p>
    <p class="muted small">אם נכנסת עם חשבון אחר בטעות, אפשר להתנתק ולנסות שוב. אחרת, צריך לבקש ממנהלת המערכת להוסיף את הכתובת.</p>
    <button class="btn primary" data-act="signout">התנתקות</button></div></div>`;
}

// ---------------------------------------------------------------- ניתוב
function route() {
  const [, page = '', a = '', b = ''] = (location.hash || '#/').split('/');
  const nav = [['', 'בית'], ['lessons', 'שיעורים'], ['search', 'חיפוש'], ['signups', 'שיבוצים'], ['activity', 'פעילות'], ['people', 'אנשי קשר']];
  if (S.admin) nav.push(['admin', 'ניהול']);
  const active = page === 'lesson' ? 'lessons' : page;
  let body;
  if (page === 'lessons') body = pageLessons();
  else if (page === 'lesson') body = pageLesson(a);
  else if (page === 'search') body = pageSearch();
  else if (page === 'signups') body = pageSignups(a || 'co');
  else if (page === 'people') body = pagePeople();
  else if (page === 'activity') body = '<h1>פעילות במערכת</h1><p class="sub">מה הועלה, עודכן ונמחק, ומי נרשם לשיבוצים.</p><div id="logview"><div class="empty">טוען…</div></div>';
  else if (page === 'admin' && S.admin) body = pageAdmin(a || 'people');
  else body = pageHome();
  $app.innerHTML = `${DEMO ? '<div class="demo-bar">מצב הדגמה: שינויים לא נשמרים, ואין עדיין קבצים אמיתיים. המערכת תעבוד באמת אחרי חיבור ל-Firebase.</div>' : ''}
  <header class="top"><div class="top-in">
    <a class="brand" href="#/"><b><i></i>${esc(COURSE.title)}</b><span>${esc(COURSE.subtitle)}</span></a>
    <nav class="tabs">${nav.map(([k, t]) => `<a href="#/${k}" class="${active === k ? 'on' : ''}">${t}</a>`).join('')}</nav>
    <div class="me">${S.user.photo ? `<img src="${esc(S.user.photo)}" alt="" referrerpolicy="no-referrer">` : ''}<span class="hide-sm">${esc(myName())}</span><button data-act="signout">יציאה</button></div>
  </div></header><main>${body}</main>`;
  if (page === 'search') mountSearch();
  if (page === 'activity') mountLog(false);
  if (!['lessons', 'lesson', 'search', 'signups', 'people', 'activity', 'admin'].includes(page) || (page === 'admin' && !S.admin)) mountHomeFeed();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- בית
function pageHome() {
  const nl = nextLesson();
  const empty = !S.data.lessons.length;
  const mine = mySlots();
  const recent = [...S.data.items].filter((i) => !i.official).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 6);
  return `<div class="row spread" style="margin-bottom:16px"><div><h1>שלום ${esc((myName() || '').split(' ')[0])}</h1>
    <p class="sub" style="margin:0">${esc(COURSE.schedule)}</p></div>
    <button class="btn lime" data-act="upload">+ העלאת חומר</button></div>
  ${empty ? `<div class="card" style="border-color:var(--lime-d)"><h2>המערכת עוד ריקה</h2><p>${S.admin ? 'צריך לטעון את נתוני הפתיחה: שיעורים, משתתפים ושיבוצים.' : 'החומרים עוד לא נטענו.'}</p>${S.admin ? '<a class="btn primary" href="#/admin/import">לטעינת נתונים</a>' : ''}</div>` : `
  <div class="grid g2">
    <div class="stack">
      ${nl ? `<div class="card"><div class="row spread"><span class="chip">${nl.date >= todayIso() ? 'השיעור הקרוב' : 'השיעור האחרון'}</span><span class="muted small">${fmtDate(nl.date)}</span></div>
        <h2 style="margin-top:10px">שיעור ${nl.num}: ${esc(nl.topics[0] || '')}</h2>
        ${nl.topics.length > 1 ? `<ul class="muted" style="margin:0 0 10px;padding-inline-start:20px">${nl.topics.slice(1).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        ${readingsHtml(nl, true)}
        <div class="row" style="margin-top:12px"><a class="btn primary" href="#/lesson/${nl.id}">לעמוד השיעור</a></div></div>` : ''}
      <div class="card"><div class="row spread"><h2 style="margin:0">חומרים אחרונים שהועלו</h2><a class="small" href="#/search">לכל החומרים</a></div>
        <div class="items" style="margin-top:12px">${recent.length ? recent.map((i) => itemHtml(i, true)).join('') : '<div class="empty">עוד לא הועלו תקצירים או פודקאסטים. אפשר להיות הראשונים.</div>'}</div></div>
    </div>
    <div class="stack">
      <div class="card" id="homefeed"><div class="row spread"><h2 style="margin:0">מה חדש</h2><a class="small" href="#/activity">לכל הפעילות</a></div><div class="empty">טוען…</div></div>
      <div class="card"><h2>השיבוצים שלי</h2>${mine.length ? mine.map(({ s, l }) => `<div class="slot"><div><b>${esc(s.label)}</b><div class="small muted">שיעור ${l.num} · ${fmtDate(l.date)}</div></div><div class="item-actions">${isPast(l) ? '' : `<button class="btn sm ghost" data-act="myslot" data-slot="${s.id}">שינוי / ויתור</button>`}<a class="btn sm" href="#/lesson/${l.id}">לשיעור</a></div></div>`).join('') : '<div class="empty">אין שיבוצים על שמך עדיין.</div>'}
        <div class="row" style="margin-top:10px"><a class="btn sm" href="#/signups/individual">להרשמה להנחיה אישית</a><a class="btn sm" href="#/signups/refreshments">כיבוד ותיעוד</a></div></div>
      <div class="card"><h2>הקורס במספרים</h2><div class="kpi">
        <div><b>${realLessons().filter(isPast).length}/${realLessons().length}</b>שיעורים</div>
        <div><b>${S.data.items.filter((i) => !i.official).length}</b>חומרי משתתפים</div>
        <div><b>${S.data.slots.filter((s) => s.kind === 'individual' && slotNames(s).length < s.capacity).length}</b>הנחיות אישיות פנויות</div></div></div>
    </div>
  </div>`}`;
}
function slotNames(s) { return [...(s.fixed || []), ...Object.values(s.signups || {})]; }
function isMine(s) { return !!(s.signups || {})[me()] || (s.fixed || []).includes(S.person?.name); }
function mySlots() {
  return S.data.slots.filter(isMine).map((s) => ({ s, l: lessonById(s.lessonId) })).filter((x) => x.l && x.l.date >= todayIso()).sort((a, b) => a.l.date.localeCompare(b.l.date));
}

// ---------------------------------------------------------------- שיעורים
function countsHtml(lid) {
  const c = {};
  itemsOf(lid).forEach((i) => (c[i.type] = (c[i.type] || 0) + 1));
  return Object.entries(c).map(([t, n]) => `<span class="chip t-${t}">${TYPES[t]} ${n}</span>`).join('');
}
function pageLessons() {
  const nl = nextLesson();
  const course = itemsOf('course');
  return `<h1>שיעורים</h1><p class="sub">${realLessons().length} מפגשים · לחיצה על שיעור פותחת את הנושאים, חומרי הקריאה, כל מה שהמשתתפים העלו והשיבוצים.</p>
  <div class="lesson-list">
  ${course.length ? `<a class="lrow" href="#/lesson/course"><div class="lnum"><b>📁</b></div><div class="ltopics">חומרי קורס כלליים<small>סילבוס, רשימת קריאה, טפסים ומאמרים שלא שויכו לשיעור</small></div><div class="counts">${countsHtml('course')}</div></a>` : ''}
  ${lessons().map((l) => l.noMeeting
    ? `<div class="lrow nomeet"><div class="lnum"><span>${fmtDate(l.date, false)}</span></div><div>${esc(l.topics[0])}</div></div>`
    : `<a class="lrow ${isPast(l) && l !== nl ? 'past' : ''} ${l === nl ? 'next' : ''}" href="#/lesson/${l.id}">
        <div class="lnum"><b>${l.num}</b><span>${fmtDate(l.date, false)}</span></div>
        <div class="ltopics">${esc(l.topics[0] || '')}${l.online ? ' <span class="chip">זום</span>' : ''}<small>${esc(l.topics.slice(1, 3).join(' · '))}${l.facilitator && !l.facilitator.includes('קלעי') ? ' · ' + esc(l.facilitator) : ''}</small></div>
        <div class="counts">${countsHtml(l.id)}</div></a>`).join('')}
  </div>`;
}
function readingsHtml(l, compact = false) {
  const keys = l.readings || [];
  if (!keys.length) return compact ? '' : '<div class="empty">אין קריאה מוגדרת לשיעור הזה.</div>';
  return `${compact ? '<h3 style="margin-top:6px">קריאה לקראת השיעור</h3>' : ''}<div>${keys.map((k) => {
    const it = S.data.items.find((i) => i.id === k);
    if (!it) return '';
    const derived = S.data.items.filter((i) => i.articleKey === k);
    return `<div class="reading"><div><div class="r-title">${esc(it.title)}</div>
      <div class="small muted">${esc(it.author)}${it.section ? ` · סעיף ${esc(it.section)}` : ''}</div>
      <div class="row" style="gap:5px;margin-top:4px">${it.status ? `<span class="chip ${it.status === 'חובה' ? 'req' : 'opt'}">${esc(it.status)}</span>` : ''}
      ${derived.map((d) => `<span class="chip t-${d.type}">${TYPES[d.type]}</span>`).join('')}</div></div>
      <div class="item-actions">${it.storagePath ? `<button class="btn sm" data-act="open" data-id="${it.id}">פתיחה</button>` : '<span class="pending">הקובץ טרם הועלה</span>'}
      ${compact ? '' : `<button class="btn sm ghost" data-act="upload" data-lesson="${l.id}" data-article="${k}">+ תקציר / פודקאסט</button>`}
      ${!compact && S.admin ? `<button class="btn sm ghost" data-act="movereading" data-lesson="${l.id}" data-article="${k}">↔ העברה לשיעור אחר</button>` : ''}</div></div>`;
  }).join('')}</div>`;
}
function pageLesson(id) {
  if (id === 'course') {
    const its = itemsOf('course');
    return `<div class="lesson-head"><h1>חומרי קורס כלליים</h1><p class="on-head" style="margin:0">סילבוס, רשימת קריאה, טפסים ומאמרי רשות שלא שויכו לשיעור מסוים.</p></div>
      <div class="card" style="margin-top:16px"><div class="row spread"><h2 style="margin:0">חומרים</h2><button class="btn lime sm" data-act="upload" data-lesson="course">+ העלאה</button></div>
      <div class="items" style="margin-top:12px">${its.map((i) => itemHtml(i)).join('') || '<div class="empty">אין חומרים.</div>'}</div></div>`;
  }
  const l = lessonById(id);
  if (!l) return '<div class="empty">השיעור לא נמצא.</div>';
  const list = realLessons(); const ix = list.indexOf(l);
  const prev = list[ix - 1], next = list[ix + 1];
  const reads = new Set(l.readings || []);
  const its = itemsOf(id).filter((i) => !reads.has(i.id));
  const f = S.filters['lesson-' + id] || 'all';
  const types = [...new Set(its.map((i) => i.type))];
  const shown = its.filter((i) => f === 'all' || i.type === f).sort((a, b) => (a.official === b.official ? (b.createdAt || 0) - (a.createdAt || 0) : a.official ? -1 : 1));
  const slots = S.data.slots.filter((s) => s.lessonId === id).sort(slotSort);
  return `<div class="lesson-head">
    <div class="row" style="gap:6px"><span class="chip">שיעור ${l.num}</span><span class="chip">${fmtDate(l.date)}</span>${l.online ? '<span class="chip">זום</span>' : ''}${(l.notes || []).map((n) => `<span class="chip">${esc(n)}</span>`).join('')}</div>
    <h1 style="margin-top:10px">${esc(l.topics[0] || '')}</h1>
    ${l.topics.length > 1 ? `<ul>${l.topics.slice(1).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    <div class="small on-head" style="margin-top:8px;opacity:.85">${esc(l.facilitator || '')}</div>
    ${S.admin ? `<button class="btn sm" data-act="editlesson" data-id="${l.id}" style="margin-top:10px">✏️ עריכת פרטי השיעור</button>` : ''}
    <div class="pager">${prev ? `<a href="#/lesson/${prev.id}">→ שיעור ${prev.num}</a>` : '<span></span>'}${next ? `<a href="#/lesson/${next.id}">שיעור ${next.num} ←</a>` : ''}</div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="stack">
      <div class="card"><h2>קריאה לקראת השיעור</h2>${readingsHtml(l)}</div>
      <div class="card"><div class="row spread"><h2 style="margin:0">חומרים מהשיעור</h2><button class="btn lime sm" data-act="upload" data-lesson="${id}">+ העלאת חומר</button></div>
        ${types.length > 1 ? `<div class="filters" style="margin-top:12px"><button class="${f === 'all' ? 'on' : ''}" data-act="lfilter" data-v="all">הכול</button>${types.map((t) => `<button class="${f === t ? 'on' : ''}" data-act="lfilter" data-v="${t}">${TYPES[t]}</button>`).join('')}</div>` : ''}
        <div class="items" style="margin-top:12px">${shown.map((i) => itemHtml(i)).join('') || '<div class="empty">עוד לא הועלו חומרים לשיעור הזה.</div>'}</div></div>
    </div>
    <div class="stack"><div class="card"><div class="row spread"><h2 style="margin:0">שיבוצים בשיעור</h2>${S.admin ? `<div class="row" style="gap:6px">${['documentation', 'refreshments'].filter((k) => !slots.some((s) => s.kind === k)).map((k) => `<button class="btn lime sm" data-act="addslot" data-lesson="${id}" data-kind="${k}">+ ${KINDS[k]}</button>`).join('')}</div>` : ''}</div>
      <div style="margin-top:8px">${slots.map((s) => slotHtml(s, l)).join('') || '<div class="empty">אין שיבוצים בשיעור הזה.</div>'}</div></div></div>
  </div>`;
}

// ---------------------------------------------------------------- פריט
function itemHtml(it, showLesson = false) {
  const kindIcon = it.kind === 'link' ? '🔗' : it.kind === 'text' ? '📝' : /audio/.test(it.mime || '') ? '🎧' : '📄';
  const meta = [
    showLesson || it.lessonId === 'course' ? esc(lessonLabel(it.lessonId)) : '',
    it.official ? esc(it.author || '') : esc(it.uploaderName || ''),
    it.articleKey ? 'על: ' + esc(articleTitle(it.articleKey)) : '',
    it.lang ? LANGS[it.lang] : '', it.tool ? esc(it.tool) : '',
    it.fileSize ? fmtSize(it.fileSize) : '', !it.official ? fmtTs(it.createdAt) : '',
  ].filter(Boolean).map((x) => `<bdi>${x}</bdi>`).join(' · ');
  const open = S.open[it.id];
  let body = '';
  if (open && it.kind === 'text') body = `<div class="item-body prose">${md(it.text)}</div>`;
  if (open && open.url && /audio/.test(it.mime || '')) body = `<div class="item-body"><audio controls autoplay src="${esc(open.url)}"></audio></div>`;
  if (open && open.url && /image/.test(it.mime || '')) body = `<div class="item-body"><img src="${esc(open.url)}" style="max-width:100%;border-radius:8px" alt=""></div>`;
  const has = it.kind !== 'file' || it.storagePath;
  return `<div class="item" data-id="${it.id}"><div class="item-top"><div>
    <div class="row" style="gap:6px"><span class="chip t-${it.type}">${TYPES[it.type] || it.type}</span><span class="item-title">${kindIcon} ${esc(it.title)}</span></div>
    <div class="item-meta">${meta}</div>${it.description ? `<div class="small" style="margin-top:4px">${esc(it.description)}</div>` : ''}${it._snippet || ''}</div>
    <div class="item-actions">
      ${has ? `<button class="btn sm" data-act="open" data-id="${it.id}">${it.kind === 'text' ? (open ? 'סגירה' : 'קריאה') : it.kind === 'link' ? 'לקישור' : /audio/.test(it.mime || '') ? (open ? 'סגירה' : 'האזנה') : 'פתיחה'}</button>` : '<span class="pending">ממתין לקובץ</span>'}
      ${it.kind === 'text' ? `<button class="btn sm ghost" data-act="copytext" data-id="${it.id}" title="העתקת הטקסט">העתקה</button>` : ''}
      ${it.kind === 'file' && it.storagePath && /audio|image/.test(it.mime || '') ? `<button class="btn sm ghost" data-act="dl" data-id="${it.id}">הורדה</button>` : ''}
      ${canEdit(it) ? `<button class="btn sm ghost" data-act="edit" data-id="${it.id}">עריכה</button><button class="btn sm ghost danger" data-act="del" data-id="${it.id}">מחיקה</button>` : ''}
    </div></div>${body}</div>`;
}

// ---------------------------------------------------------------- שיבוצים
function slotSort(a, b) {
  const o = { co: 0, individual: 1, documentation: 2, refreshments: 3 };
  return o[a.kind] - o[b.kind] || (a.order || 0) - (b.order || 0);
}
function slotHtml(s, l, withLesson = false) {
  const names = [...(s.fixed || []).map((n) => ({ n, mine: n === S.person?.name })), ...Object.entries(s.signups || {}).map(([e, n]) => ({ n, mine: e === me() }))];
  const free = Math.max(0, s.capacity - names.length);
  const mineSignup = !!(s.signups || {})[me()];
  const past = l && isPast(l);
  return `<div class="slot"><div>
    <b>${esc(s.label)}</b>${withLesson && l ? ` <span class="small muted">· שיעור ${l.num}, ${fmtDate(l.date)}</span>` : ''}
    <div class="who" style="margin-top:4px">${names.map((x) => `<span class="name ${x.mine ? 'mine' : ''}">${esc(x.n)}</span>`).join('')}${'<span class="free">מקום פנוי</span>'.repeat(free)}</div></div>
    <div class="item-actions">
      ${isMine(s) && !past ? `<button class="btn sm" data-act="myslot" data-slot="${s.id}">שינוי / ויתור</button>` : free && !past && !isMine(s) ? `<button class="btn sm primary" data-act="signup" data-slot="${s.id}">הרשמה</button>` : ''}
      ${S.admin ? `<button class="btn sm ghost" data-act="editslot" data-slot="${s.id}">עריכה</button>` : ''}
    </div></div>`;
}
function pageSignups(kind) {
  const list = S.data.slots.filter((s) => s.kind === kind).map((s) => ({ s, l: lessonById(s.lessonId) })).filter((x) => x.l)
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || (a.s.order || 0) - (b.s.order || 0));
  const hint = {
    co: 'הנחיה בזוג, 30 דקות, על אחד מנושאי השיעור שבו היא מתקיימת. שני מקומות בכל הנחיה.',
    individual: 'הנחיה אישית: מקום אחד בכל מועד.',
    documentation: 'מתעד/ת אחד/ת בכל שיעור. טופס התיעוד נמצא בחומרי הקורס הכלליים.',
    refreshments: 'שני אחראים על הכיבוד בכל שיעור פרונטלי.',
  }[kind];
  const free = list.filter(({ s, l }) => !isPast(l) && slotNames(s).length < s.capacity).length;
  return `<h1>שיבוצים</h1><p class="sub">הרשמה עצמית למקומות פנויים. אפשר לבטל הרשמה שעשית בעצמך.</p>
  <div class="filters" style="margin-bottom:14px">${Object.entries(KINDS).map(([k, t]) => `<a class="btn sm ${k === kind ? 'primary' : ''}" href="#/signups/${k}">${t}</a>`).join('')}</div>
  <div class="card"><div class="row spread" style="margin-bottom:6px"><span class="muted small">${hint}</span><span class="chip">${free} פנויים</span></div>
  ${list.map(({ s, l }) => slotHtml(s, l, true)).join('') || '<div class="empty">אין שיבוצים.</div>'}</div>`;
}

// ---------------------------------------------------------------- חיפוש
function pageSearch() {
  const f = S.filters.search || (S.filters.search = { q: '', types: [], lesson: '', lang: '' });
  const allTypes = [...new Set(S.data.items.map((i) => i.type))];
  return `<h1>חיפוש</h1><p class="sub">חיפוש חופשי בכותרות, בתקצירים, בשמות ובתוכן המאמרים הסרוקים.</p>
  <div class="card"><input class="i" id="q" placeholder="למשל: לכידות, יאלום, משוב…" value="${esc(f.q)}" autocomplete="off" style="font-size:17px">
  <div class="filters" style="margin-top:12px">${allTypes.map((t) => `<button class="${f.types.includes(t) ? 'on' : ''}" data-act="stype" data-v="${t}">${TYPES[t]}</button>`).join('')}</div>
  <div class="two" style="margin-top:12px"><select class="i" id="slesson"><option value="">כל השיעורים</option><option value="course" ${f.lesson === 'course' ? 'selected' : ''}>חומרי קורס כלליים</option>${realLessons().map((l) => `<option value="${l.id}" ${f.lesson === l.id ? 'selected' : ''}>שיעור ${l.num} · ${esc(l.topics[0])}</option>`).join('')}</select>
  <select class="i" id="slang"><option value="">כל השפות</option>${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${f.lang === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
  <div id="results" style="margin-top:16px"></div>`;
}
async function mountSearch() {
  const q = document.getElementById('q');
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { S.filters.search.q = q.value; runSearch(); }, 180); });
  document.getElementById('slesson').addEventListener('change', (e) => { S.filters.search.lesson = e.target.value; runSearch(); });
  document.getElementById('slang').addEventListener('change', (e) => { S.filters.search.lang = e.target.value; runSearch(); });
  q.focus();
  runSearch();
  if (!S.searchText) {
    try { const raw = await api.loadSearchText(); S.searchText = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, { raw: v, n: norm(v) }])); runSearch(); } catch (e) { console.warn(e); }
  }
}
function snippet(raw, nq) {
  const flat = raw.replace(/\s+/g, ' ');
  const n = norm(flat);
  const ix = n.indexOf(nq);
  if (ix < 0) return '';
  const s = Math.max(0, ix - 70), e = Math.min(flat.length, ix + nq.length + 90);
  const part = flat.slice(s, e);
  const local = norm(part).indexOf(nq);
  const hl = local >= 0 && norm(part).length === part.length ? esc(part.slice(0, local)) + '<mark>' + esc(part.slice(local, local + nq.length)) + '</mark>' + esc(part.slice(local + nq.length)) : esc(part);
  return `<div class="snippet">…${hl}…</div>`;
}
function runSearch() {
  const box = document.getElementById('results');
  if (!box) return;
  const f = S.filters.search;
  const words = norm(f.q).split(' ').filter(Boolean);
  const res = [];
  for (const it of S.data.items) {
    if (f.types.length && !f.types.includes(it.type)) continue;
    if (f.lesson && it.lessonId !== f.lesson) continue;
    if (f.lang && it.lang !== f.lang && it.lang !== 'both') continue;
    if (!words.length) { res.push({ it, score: 0 }); continue; }
    const head = norm([it.title, it.author, it.uploaderName, it.description, it.tool, TYPES[it.type], articleTitle(it.articleKey), lessonLabel(it.lessonId)].join(' '));
    const bodyRaw = it.kind === 'text' ? it.text : S.searchText?.[it.id]?.raw || '';
    const body = it.kind === 'text' ? norm(it.text) : S.searchText?.[it.id]?.n || '';
    let score = 0, ok = true;
    for (const w of words) { if (head.includes(w)) score += 10; else if (body.includes(w)) score += 1; else { ok = false; break; } }
    if (!ok) continue;
    const snip = !head.includes(words[0]) && bodyRaw ? snippet(bodyRaw, words[0]) : '';
    res.push({ it: { ...it, _snippet: snip }, score });
  }
  res.sort((a, b) => b.score - a.score || (b.it.createdAt || 0) - (a.it.createdAt || 0));
  const lessonHits = words.length ? realLessons().filter((l) => words.every((w) => norm(l.topics.join(' ')).includes(w))) : [];
  box.innerHTML = `${lessonHits.length ? `<div class="card" style="margin-bottom:12px"><h3>שיעורים שעוסקים בזה</h3><div class="row">${lessonHits.map((l) => `<a class="btn sm" href="#/lesson/${l.id}">שיעור ${l.num} · ${esc(l.topics.find((t) => words.every((w) => norm(t).includes(w))) || l.topics[0])}</a>`).join('')}</div></div>` : ''}
    <div class="muted small" style="margin-bottom:8px">${res.length} תוצאות${!S.searchText && words.length ? ' · טוען את תוכן המאמרים…' : ''}</div>
    <div class="items">${res.slice(0, 150).map((r) => itemHtml(r.it, true)).join('') || '<div class="empty">לא נמצאו תוצאות.</div>'}</div>`;
}

// ---------------------------------------------------------------- אנשי קשר
function pagePeople() {
  const ppl = [...S.data.people].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const parts = ppl.filter((p) => p.role !== 'staff'), staff = ppl.filter((p) => p.role === 'staff');
  const wa = (ph) => 'https://wa.me/972' + ph.replace(/\D/g, '').replace(/^0/, '');
  const table = (list) => `<table class="t"><thead><tr><th>שם</th><th>טלפון</th><th class="hide-sm">מייל</th><th></th></tr></thead><tbody>${list.map((p) => `<tr>
    <td><b>${esc(p.name)}</b>${p.title ? `<div class="small muted">${esc(p.title)}</div>` : ''}</td>
    <td dir="ltr" style="text-align:right">${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : ''}</td>
    <td class="hide-sm" dir="ltr" style="text-align:right">${p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : '<span class="muted">—</span>'}</td>
    <td>${p.phone ? `<a class="btn sm ghost" href="${wa(p.phone)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</td></tr>`).join('')}</tbody></table>`;
  return `<div class="row spread"><div><h1>אנשי קשר</h1><p class="sub">${parts.length} משתתפים</p></div>
    <div class="row"><label class="small row" style="gap:5px"><input type="checkbox" id="withstaff"> כולל צוות הקורס</label>
    <button class="btn lime" data-act="copyemails">העתקת כל המיילים</button></div></div>
  <p class="small muted" style="margin-top:-8px">ההעתקה מוכנה להדבקה בשדה השיתוף של Google Drive, ‏NotebookLM או מייל.</p>
  <div class="card">${table(parts)}</div>
  ${staff.length ? `<h2 style="margin-top:22px">צוות הקורס</h2><div class="card">${table(staff)}</div>` : ''}`;
}

// ---------------------------------------------------------------- ניהול
function pageAdmin(tab) {
  const tabs = [['people', 'משתתפים והרשאות'], ['log', 'יומן פעילות'], ['import', 'טעינת נתונים וקבצים'], ['lessons', 'עריכת שיעורים']];
  let body = '';
  if (tab === 'people') {
    const ppl = [...S.data.people].sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'he') : a.role === 'staff' ? 1 : -1));
    body = `<div class="row spread" style="margin-bottom:10px"><span class="muted small">רק מי שמסומן/ת "גישה" יכול/ה להיכנס, עם חשבון Google של הכתובת הרשומה.</span><button class="btn primary sm" data-act="editperson">+ הוספת אדם</button></div>
    <div class="card"><table class="t"><thead><tr><th>שם</th><th class="hide-sm">מייל</th><th>גישה</th><th>ניהול</th><th></th></tr></thead><tbody>${ppl.map((p) => `<tr>
      <td><b>${esc(p.name)}</b><div class="small muted">${p.role === 'staff' ? 'צוות' : 'משתתף/ת'}${p.phone ? ' · ' + esc(p.phone) : ''}</div></td>
      <td class="hide-sm" dir="ltr" style="text-align:right">${esc(p.email) || '<span class="muted">חסר מייל</span>'}</td>
      <td>${p.access ? '✅' : '—'}</td><td>${p.admin ? '⭐' : ''}</td>
      <td><button class="btn sm ghost" data-act="editperson" data-id="${esc(p.id)}">עריכה</button></td></tr>`).join('')}</tbody></table></div>`;
  } else if (tab === 'log') {
    body = '<div id="logview"><div class="empty">טוען את היומן…</div></div>';
  } else if (tab === 'import') {
    const status = OFFICIAL_FILES.map((f) => ({ f, it: S.data.items.find((i) => i.id === f.key) }));
    const done = status.filter((x) => x.it?.storagePath).length;
    body = `<div class="stack">
    <div class="card"><h2>גיבוי נתונים</h2><p class="small muted">מוריד למחשב קובץ אחד עם כל נתוני האתר: השיעורים, כל החומרים ובאיזה שיעור כל אחד נמצא, השיבוצים וההרשמות, והמשתתפים. הקבצים עצמם (PDF, סיכומים, הקלטות) לא נכללים – הם נשארים באחסון של האתר. הכפתור רק קורא נתונים ולא משנה דבר.</p>
      <button class="btn lime" data-act="backup">הורדת גיבוי מלא</button></div>
    <div class="card"><h2>שלב 1: נתוני פתיחה</h2><p class="small muted">הקובץ course-seed.json (שנשלח בנפרד, ולא עולה ל-GitHub) טוען את השיעורים, רשימת המשתתפים (גם כרשימת גישה), השיבוצים הקיימים והטקסט של המאמרים לחיפוש. אפשר להריץ שוב בבטחה: שיבוצים, אנשים וחומרים שכבר קיימים לא נדרסים.</p>
      <button class="btn primary" data-act="seed">בחירת הקובץ course-seed.json וטעינה</button><input type="file" id="seedfile" accept=".json" class="hidden"><div class="log hidden" id="seedlog" style="margin-top:10px"></div></div>
    <div class="card"><h2>שלב 2: הקבצים הרשמיים (${done}/${OFFICIAL_FILES.length})</h2>
      <p class="small muted">גוררים לכאן את כל הקבצים מתיקיית הקורס: מאמרים, מצגות, תיעודים, טפסים וסילבוס. כל קובץ משויך אוטומטית לשיעור שלו לפי שם הקובץ המקורי. קבצי BMP מומרים ל-JPG קל. קבצים שלא ברשימה פשוט מדלגים עליהם.</p>
      <div class="drop" id="offdrop">גרירת קבצים לכאן, או לחיצה לבחירה<input type="file" id="offfiles" multiple class="hidden"></div>
      <div class="progress hidden" id="offprog"><div></div></div><div class="log hidden" id="offlog" style="margin-top:10px"></div>
      <details style="margin-top:12px"><summary class="small">רשימת הקבצים הצפויים</summary><table class="t small">${status.map(({ f, it }) => `<tr><td>${it?.storagePath ? '✅' : '⏳'}</td><td>${esc(f.title)}</td><td class="muted hide-sm">${esc(f.file)}</td></tr>`).join('')}</table></details></div></div>`;
  } else {
    body = `<div class="card"><table class="t"><thead><tr><th>מפגש</th><th>תאריך</th><th>נושא</th><th></th></tr></thead><tbody>${lessons().map((l) => `<tr>
      <td>${l.num || '—'}</td><td>${fmtDate(l.date, false)}</td><td>${esc(l.topics[0] || '')}</td>
      <td><button class="btn sm ghost" data-act="editlesson" data-id="${l.id}">עריכה</button></td></tr>`).join('')}</tbody></table>
      <button class="btn sm" data-act="editlesson" style="margin-top:12px">+ הוספת מפגש</button></div>`;
  }
  setTimeout(() => { if (tab === 'import') mountOfficialDrop(); if (tab === 'log') mountLog(true); }, 0);
  return `<h1>ניהול</h1><div class="filters" style="margin:10px 0 16px">${tabs.map(([k, t]) => `<a class="btn sm ${k === tab ? 'primary' : ''}" href="#/admin/${k}">${t}</a>`).join('')}</div>${body}`;
}
const ACTIONS = { login: 'כניסה', upload: 'העלאה', edit: 'עדכון', delete: 'מחיקה', signup: 'הרשמה', cancel: 'ביטול הרשמה', admin: 'ניהול' };
const ACT_CHIP = { login: '', upload: 't-summary', edit: 't-analysis', delete: 't-presentation', signup: 't-documentation', cancel: 't-feedback', admin: 't-podcast' };
const fmtWhen = (ts) => new Date(ts).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const logErr = (e) => `<div class="empty">לא ניתן לטעון את הפעילות: ${esc(e.code === 'permission-denied' ? 'צריך לעדכן את כללי Firestore' : e.message)}</div>`;
const lessonLink = (r) => (r.lessonId && r.lessonId !== 'course' ? ` <a class="small" href="#/lesson/${esc(r.lessonId)}">לשיעור</a>` : '');
// רשומות ישנות בלי סימון pub: המנהלת מסמנת אותן פעם אחת כשהיא פותחת את היומן
async function backfillPub(rows) {
  const todo = rows.filter((r) => r.pub === undefined).map((r) => [r.id, isPublicEntry(r)]);
  if (!todo.length) return;
  try { await api.markLogPub(todo); todo.forEach(([id, p]) => (rows.find((r) => r.id === id).pub = p)); } catch (e) { console.warn('backfill', e); }
}
async function mountHomeFeed() {
  const box = document.getElementById('homefeed');
  if (!box) return;
  const head = box.firstElementChild.outerHTML;
  let rows;
  try { rows = await api.listPublicLog(); } catch (e) { box.innerHTML = head + logErr(e); return; }
  if (!document.body.contains(box)) return;
  const fresh = rows.filter((r) => r.at > S.lastSeen && r.email !== me());
  const show = fresh.length ? fresh.slice(0, 8) : rows.slice(0, 5);
  const line = (r) => `<div class="feed-row${fresh.includes(r) ? ' new' : ''}"><div><b>${esc(r.name || r.email)}</b> <span class="chip ${ACT_CHIP[r.action] || ''}">${ACTIONS[r.action] || esc(r.action)}</span><div class="small">${esc(r.text)}${lessonLink(r)}</div></div><span class="small muted" style="white-space:nowrap">${fmtWhen(r.at)}</span></div>`;
  const note = fresh.length
    ? `<p class="small" style="margin:8px 0 4px"><span class="chip t-summary">${fresh.length === 1 ? 'עדכון חדש אחד' : fresh.length + ' עדכונים חדשים'}</span> מאז ${S.lastSeen ? 'הביקור הקודם שלך' : 'תחילת הדרך'}</p>`
    : `<p class="small muted" style="margin:8px 0 4px">אין חדש מאז הביקור הקודם שלך. הפעילות האחרונה:</p>`;
  box.innerHTML = head + (rows.length ? note + show.map(line).join('') + (fresh.length > 8 ? `<a class="small" href="#/activity">ועוד ${fresh.length - 8}…</a>` : '') : '<div class="empty">עוד אין פעילות.</div>');
}
async function mountLog(full) {
  const box = document.getElementById('logview');
  if (!box) return;
  let rows;
  try { rows = full ? await api.listLog() : await api.listPublicLog(); } catch (e) { box.innerHTML = logErr(e); return; }
  if (full) backfillPub(rows);
  if (!document.body.contains(box)) return;
  const f = S.filters.log || (S.filters.log = { who: '', act: '', q: '' });
  const fmt = fmtWhen;
  const ppl = S.data.people.filter((p) => p.access && p.email).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const last = {}; rows.forEach((r) => { if (r.action === 'login' && !last[r.email]) last[r.email] = r.at; });
  const week = Date.now() - 7 * 864e5;
  const activeWeek = ppl.filter((p) => last[p.email] && last[p.email] > week).length;
  const never = ppl.filter((p) => !last[p.email]);
  const draw = () => {
    const nq = norm(f.q);
    const shown = rows.filter((r) => (!f.who || r.email === f.who) && (!f.act || r.action === f.act) && (!nq || norm(r.text + ' ' + r.name).includes(nq)));
    box.querySelector('#logrows').innerHTML = shown.slice(0, 400).map((r) => `<tr><td class="small" style="white-space:nowrap">${fmt(r.at)}</td><td><b>${esc(r.name || r.email)}</b></td>
      <td><span class="chip ${ACT_CHIP[r.action] || ''}">${ACTIONS[r.action] || esc(r.action)}</span></td><td>${esc(r.text)}${lessonLink(r)}${full && r.pub === false ? ' <span class="small muted" title="רק מנהלים רואים">🔒</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">אין רשומות</td></tr>';
    box.querySelector('#logcount').textContent = `${shown.length} רשומות`;
  };
  const acts = Object.entries(ACTIONS).filter(([k]) => full || k !== 'login');
  const loginCard = `<div class="card"><h3>כניסה אחרונה של כל משתתף</h3><div class="kpi" style="margin-bottom:10px"><div><b>${activeWeek}/${ppl.length}</b>נכנסו בשבוע האחרון</div><div><b>${never.length}</b>עוד לא נכנסו</div></div>
      <details><summary class="small">פירוט</summary><table class="t small">${ppl.map((p) => `<tr><td>${esc(p.name)}</td><td class="muted">${last[p.email] ? fmt(last[p.email]) : 'עוד לא נכנס/ה'}</td></tr>`).join('')}</table></details></div>`;
  box.innerHTML = `<div class="grid ${full ? 'g2' : ''}" style="margin-bottom:16px">
    ${full ? loginCard : ''}
    <div class="card"><h3>סינון</h3>
      <select class="i" id="lwho" style="margin-bottom:8px"><option value="">כל המשתתפים</option>${ppl.map((p) => `<option value="${esc(p.email)}">${esc(p.name)}</option>`).join('')}</select>
      <div class="two"><select class="i" id="lact"><option value="">כל הפעולות</option>${acts.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <input class="i" id="lq" placeholder="חיפוש בפירוט"></div></div></div>
    <div class="card"><div class="row spread" style="margin-bottom:6px"><span class="muted small" id="logcount"></span><span class="muted small">${full ? 'כניסה נרשמת פעם אחת בכל פתיחה של האתר · 🔒 = רק מנהלים רואים' : ''}</span></div>
    <table class="t"><thead><tr><th>מתי</th><th>מי</th><th>פעולה</th><th>פירוט</th></tr></thead><tbody id="logrows"></tbody></table></div>`;
  const w = box.querySelector('#lwho'), a = box.querySelector('#lact'), q = box.querySelector('#lq');
  w.value = f.who; a.value = f.act; q.value = f.q;
  w.onchange = () => { f.who = w.value; draw(); }; a.onchange = () => { f.act = a.value; draw(); }; q.oninput = () => { f.q = q.value; draw(); };
  draw();
}

function mountOfficialDrop() {
  const drop = document.getElementById('offdrop'), input = document.getElementById('offfiles');
  if (!drop) return;
  const go = async (files) => {
    const log = document.getElementById('offlog'), prog = document.getElementById('offprog');
    log.classList.remove('hidden'); prog.classList.remove('hidden');
    try {
      await uploadOfficialFiles(api, [...files], (m) => { log.textContent += m + '\n'; log.scrollTop = 1e9; }, (f, p) => (prog.firstElementChild.style.width = Math.round(p * 100) + '%'));
      logAct('admin', `טעינת ${files.length} קבצים רשמיים`);
      await reload(); toast('הקבצים נטענו');
    } catch (e) { log.textContent += 'שגיאה: ' + e.message + '\n'; }
  };
  drop.onclick = () => input.click();
  input.onchange = () => go(input.files);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); go(e.dataTransfer.files); };
}

// ---------------------------------------------------------------- חלונות
function modal(html, mount) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) bg.remove(); });
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close));
  mount && mount(bg.querySelector('.modal'), close);
  return close;
}
function uploadModal({ lesson, article, item } = {}) {
  const edit = !!item;
  const d = item || { lessonId: lesson || nextLesson()?.id || 'course', type: 'summary', articleKey: article || '', lang: 'he', tool: 'Claude', kind: 'file' };
  const types = S.admin ? ADMIN_TYPES : UPLOAD_TYPES;
  const artOpts = (lid) => { const a = articles(); const here = a.filter((x) => x.lessonId === lid), rest = a.filter((x) => x.lessonId !== lid); return `<option value="">— לא קשור למאמר מסוים —</option>${here.length ? `<optgroup label="קריאה בשיעור">${here.map((x) => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</optgroup>` : ''}<optgroup label="מאמרים אחרים">${rest.map((x) => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</optgroup>`; };
  modal(`<h2>${edit ? 'עריכת חומר' : 'העלאת חומר'}</h2>
    <div class="two"><label class="f"><span>שיעור</span><select class="i" name="lessonId"><option value="course">חומרי קורס כלליים</option>${realLessons().map((l) => `<option value="${l.id}">שיעור ${l.num} · ${fmtDate(l.date, false)} · ${esc(l.topics[0]).slice(0, 40)}</option>`).join('')}</select></label>
    <label class="f"><span>סוג</span><select class="i" name="type">${types.map((t) => `<option value="${t}">${TYPES[t]}</option>`).join('')}</select></label></div>
    <label class="f"><span>מתייחס למאמר</span><select class="i" name="articleKey"></select></label>
    <label class="f"><span>כותרת</span><input class="i" name="title" placeholder="אם ריק, תיווצר אוטומטית" value="${esc(edit ? d.title : '')}"></label>
    <div class="two"><label class="f"><span>שפה</span><select class="i" name="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label class="f"><span>נוצר בעזרת</span><select class="i" name="tool"><option value="">—</option>${TOOLS.map((t) => `<option>${t}</option>`).join('')}</select></label></div>
    <label class="f"><span>הערה קצרה (לא חובה)</span><input class="i" name="description" value="${esc(d.description || '')}"></label>
    ${edit && d.kind === 'file' ? `<p class="small muted">קובץ: ${esc(d.fileName || d.originalName || '')}</p>` : `<div class="seg">${edit ? '' : '<button data-kind="file">קובץ</button>'}<button data-kind="text">הדבקת טקסט</button><button data-kind="link">קישור</button></div>
    <div data-pane="file"><div class="drop" id="updrop">גרירת קובץ לכאן או לחיצה לבחירה<br><span class="small">PDF, Word, אודיו של פודקאסט, תמונה</span><input type="file" id="upfile" class="hidden"></div><div class="small" id="upname" style="margin-top:6px"></div></div>
    <div data-pane="text"><textarea class="i" name="text" placeholder="מדביקים כאן את התקציר או הניתוח כמו שהוא, כולל כותרות ותבליטים">${esc(d.text || '')}</textarea></div>
    <div data-pane="link"><input class="i" name="url" dir="ltr" placeholder="https://notebooklm.google.com/…" value="${esc(d.url || '')}"><p class="small muted">קישור לשיחה ששותפה מ-Claude, למחברת NotebookLM, לקובץ ב-Drive וכו'. לוודא שהשיתוף פתוח למשתתפים.</p></div>`}
    <div class="progress hidden" id="upprog"><div></div></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>ביטול</button><button class="btn primary" id="upsave">${edit ? 'שמירה' : 'העלאה'}</button></div>`,
  (m, close) => {
    const F = (n) => m.querySelector(`[name="${n}"]`);
    F('lessonId').value = d.lessonId; F('type').value = d.type; F('lang').value = d.lang || 'he'; F('tool').value = d.tool || '';
    const fillArt = () => { const v = F('articleKey').value || d.articleKey; F('articleKey').innerHTML = artOpts(F('lessonId').value); F('articleKey').value = v || ''; };
    fillArt(); F('lessonId').onchange = fillArt;
    let kind = edit ? d.kind : 'file', file = null;
    const setKind = (k) => { kind = k; m.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === k)); m.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== k)); };
    m.querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => setKind(b.dataset.kind)));
    if (!(edit && d.kind === 'file')) setKind(kind);
    const drop = m.querySelector('#updrop'), inp = m.querySelector('#upfile');
    const pick = (f) => { file = f; m.querySelector('#upname').textContent = f ? `נבחר: ${f.name} (${fmtSize(f.size)})` : ''; if (f && /audio/.test(f.type)) F('type').value = 'podcast'; };
    if (drop) {
      drop.onclick = () => inp.click(); inp.onchange = () => pick(inp.files[0]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); pick(e.dataTransfer.files[0]); };
    }
    m.querySelector('#upsave').onclick = async (ev) => {
      const btn = ev.currentTarget;
      const type = F('type').value, articleKey = F('articleKey').value;
      const title = F('title').value.trim() || `${TYPES[type]}${articleKey ? ' – ' + articleTitle(articleKey) : file ? ' – ' + file.name.replace(/\.[^.]+$/, '') : ''}`;
      const rec = { lessonId: F('lessonId').value, type, articleKey, title, lang: F('lang').value, tool: F('tool').value, description: F('description').value.trim() };
      if (!(edit && d.kind === 'file')) {
        rec.kind = kind;
        if (kind === 'text') { rec.text = F('text').value.trim(); if (!rec.text) return toast('צריך להדביק טקסט'); }
        if (kind === 'link') { rec.url = F('url').value.trim(); if (!/^https?:\/\//.test(rec.url)) return toast('צריך קישור שמתחיל ב-https://'); }
        if (kind === 'file' && !edit && !file) return toast('צריך לבחור קובץ');
        if (kind === 'file' && file && file.size > 300 * 1048576) return toast('הקובץ גדול מ-300MB');
      }
      btn.disabled = true;
      const prog = m.querySelector('#upprog');
      try {
        if (edit) { await api.updateItem(d.id, rec); logAct('edit', describeItem('עדכון', { ...d, ...rec }), { itemId: d.id, lessonId: rec.lessonId }); }
        else {
          Object.assign(rec, { uploaderEmail: me(), uploaderName: myName(), uploaderUid: S.user.uid, official: false });
          if (file) prog.classList.remove('hidden');
          const added = await api.addItem(rec, kind === 'file' ? file : null, (p) => (prog.firstElementChild.style.width = Math.round(p * 100) + '%'));
          logAct('upload', describeItem('הוספת', added), { itemId: added.id, lessonId: rec.lessonId });
        }
        await reload(); close(); route(); toast(edit ? 'נשמר' : 'הועלה, תודה!');
      } catch (e) { console.error(e); btn.disabled = false; toast('שגיאה: ' + e.message); }
    };
  });
}
function personModal(p) {
  const d = p || { name: '', phone: '', email: '', role: 'participant', access: true, admin: false, title: '' };
  modal(`<h2>${p ? 'עריכת' : 'הוספת'} אדם</h2>
    <div class="two"><label class="f"><span>שם</span><input class="i" name="name" value="${esc(d.name)}"></label>
    <label class="f"><span>טלפון</span><input class="i" name="phone" dir="ltr" value="${esc(d.phone)}"></label></div>
    <label class="f"><span>מייל (חשבון Google)</span><input class="i" name="email" dir="ltr" value="${esc(d.email)}"></label>
    <div class="two"><label class="f"><span>תפקיד</span><select class="i" name="role"><option value="participant">משתתף/ת</option><option value="staff">צוות הקורס</option></select></label>
    <label class="f"><span>תיאור (לצוות)</span><input class="i" name="title" value="${esc(d.title)}"></label></div>
    <label class="row small"><input type="checkbox" name="access" ${d.access ? 'checked' : ''}> גישה למערכת</label>
    <label class="row small" style="margin-top:6px"><input type="checkbox" name="admin" ${d.admin ? 'checked' : ''}> מנהל/ת מערכת</label>
    <div class="row spread" style="margin-top:16px">${p ? '<button class="btn danger" id="pdel">מחיקה</button>' : '<span></span>'}<div class="row"><button class="btn" data-close>ביטול</button><button class="btn primary" id="psave">שמירה</button></div></div>`,
  (m, close) => {
    const F = (n) => m.querySelector(`[name="${n}"]`);
    F('role').value = d.role;
    m.querySelector('#psave').onclick = async () => {
      const rec = { name: F('name').value.trim(), phone: F('phone').value.trim(), email: F('email').value.trim().toLowerCase(), role: F('role').value, title: F('title').value.trim(), access: F('access').checked, admin: F('admin').checked };
      if (!rec.name) return toast('חסר שם');
      if (rec.access && !rec.email) return toast('לגישה צריך מייל');
      const id = personId(rec);
      if (p && p.id !== id && S.data.people.some((x) => x.id === id)) return toast('כבר קיים אדם עם המייל הזה');
      await api.setDoc('people', id, rec);
      if (p && p.id !== id) await api.deleteDoc('people', p.id);
      const changes = p ? ['name', 'phone', 'email', 'access', 'admin', 'role'].filter((f) => p[f] !== rec[f]).map((f) => ({ name: 'שם', phone: 'טלפון', email: 'מייל', access: 'גישה', admin: 'ניהול', role: 'תפקיד' }[f])) : [];
      logAct('admin', p ? `עדכון פרטי ${rec.name}${changes.length ? ' (' + changes.join(', ') + ')' : ''}${p.access && !rec.access ? ' · הגישה נחסמה' : ''}` : `הוספת ${rec.name} לרשימה${rec.access ? ' עם גישה' : ''}`, { private: true });
      await reload(); close(); route(); toast('נשמר');
    };
    const del = m.querySelector('#pdel');
    if (del) del.onclick = async () => { if (!confirm(`למחוק את ${d.name}? הגישה שלו/ה תיחסם.`)) return; await api.deleteDoc('people', p.id); logAct('admin', `הסרת ${d.name} מהרשימה`, { private: true }); await reload(); close(); route(); };
  });
}
function slotModal(s) {
  modal(`<h2>עריכת שיבוץ: ${esc(s.label)}</h2><p class="small muted">${esc(lessonLabel(s.lessonId))}</p>
    <label class="f"><span>שמות קבועים (שורה לכל שם)</span><textarea class="i" name="fixed" style="min-height:90px">${esc((s.fixed || []).join('\n'))}</textarea></label>
    <label class="f"><span>מספר מקומות</span><input class="i" type="number" min="1" name="cap" value="${s.capacity}"></label>
    ${Object.keys(s.signups || {}).length ? `<div class="f"><span>נרשמו דרך המערכת</span>${Object.entries(s.signups).map(([e, n]) => `<div class="row spread small" style="padding:4px 0"><span>${esc(n)} <span class="muted" dir="ltr">${esc(e)}</span></span><button class="btn sm danger" data-rm="${esc(e)}">הסרה</button></div>`).join('')}</div>` : ''}
    <div class="row spread" style="margin-top:14px"><button class="btn danger" id="sdel">מחיקת השיבוץ</button><div class="row"><button class="btn" data-close>ביטול</button><button class="btn primary" id="ssave">שמירה</button></div></div>`,
  (m, close) => {
    const signups = { ...(s.signups || {}) };
    m.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { delete signups[b.dataset.rm]; b.parentElement.remove(); }));
    m.querySelector('#ssave').onclick = async () => {
      const { id, ...rest } = s;
      logAct('admin', `עריכת שיבוץ ${s.label} ${where(s.lessonId)}`);
      await api.setDoc('slots', id, { ...rest, fixed: m.querySelector('[name=fixed]').value.split('\n').map((x) => x.trim()).filter(Boolean), capacity: Math.max(1, +m.querySelector('[name=cap]').value || 1), signups });
      await reload(); close(); route(); toast('נשמר');
    };
    m.querySelector('#sdel').onclick = async () => { if (!confirm('למחוק את השיבוץ?')) return; await api.deleteDoc('slots', s.id); logAct('admin', `מחיקת שיבוץ ${s.label} ${where(s.lessonId)}`); await reload(); close(); route(); };
  });
}
// שינוי שיבוץ אישי: העברה למקום פנוי, החלפה עם משתתפת אחרת, או ויתור
const slotWhere = (s) => { const l = lessonById(s.lessonId); return l ? `שיעור ${l.num} · ${fmtDate(l.date, false)}` : ''; };
function dropMe(d) { d.fixed = d.fixed.filter((n) => n !== myName()); delete d.signups[me()]; }
function addMe(d) { if (d.fixed.length + Object.keys(d.signups).length >= d.capacity) throw new Error('full'); d.signups[me()] = myName(); }
function mySlotModal(s) {
  const open = S.data.slots.filter((o) => o.kind === s.kind && o.id !== s.id && !isMine(o)).map((o) => ({ o, l: lessonById(o.lessonId) }))
    .filter(({ l }) => l && !isPast(l)).sort((a, b) => a.l.date.localeCompare(b.l.date) || (a.o.order || 0) - (b.o.order || 0));
  const freeOpts = open.filter(({ o }) => slotNames(o).length < o.capacity);
  const people = S.data.people || [];
  const swapOpts = [];
  for (const { o } of open) {
    for (const n of o.fixed || []) { const p = people.find((x) => x.name === n && x.email); if (p) swapOpts.push({ o, email: p.email, name: n, from: 'fixed' }); }
    for (const [e, n] of Object.entries(o.signups || {})) swapOpts.push({ o, email: e, name: n, from: 'signup' });
  }
  const optLabel = (o) => `${slotWhere(o)}${o.label !== KINDS[o.kind] ? ' · ' + o.label : ''}`;
  modal(`<h2>שינוי השיבוץ שלי</h2><p><b>${esc(s.label)}</b> <span class="small muted">· ${esc(slotWhere(s))}</span></p>
    <div class="card" style="padding:12px;margin-bottom:10px"><b>החלפה עם משתתפת אחרת</b>
      ${swapOpts.length ? `<select class="i" name="swap" style="margin-top:6px">${swapOpts.map((x, i) => `<option value="${i}">${esc(x.name)} · ${esc(optLabel(x.o))}</option>`).join('')}</select>
      <p class="small muted" style="margin:6px 0">את עוברת לשיבוץ שלה, והיא עוברת לשיבוץ שלך. כדאי לתאם איתה קודם – ההחלפה מופיעה ביומן הפעילות.</p>
      <button class="btn primary sm" id="doswap">החלפה</button>` : '<div class="small muted" style="margin-top:6px">אין משתתפות אחרות משובצות לסוג הזה בשיעורים הבאים.</div>'}</div>
    <div class="card" style="padding:12px;margin-bottom:10px"><b>העברה למקום פנוי בשיעור אחר</b>
      ${freeOpts.length ? `<select class="i" name="move" style="margin-top:6px">${freeOpts.map(({ o }) => `<option value="${o.id}">${esc(optLabel(o))}</option>`).join('')}</select>
      <button class="btn primary sm" id="domove" style="margin-top:8px">העברה</button>` : '<div class="small muted" style="margin-top:6px">אין כרגע מקומות פנויים מהסוג הזה בשיעורים הבאים.</div>'}</div>
    <div class="row spread"><button class="btn danger sm" id="dodrop">ויתור על השיבוץ</button><button class="btn" data-close>סגירה</button></div>`,
  (m, close) => {
    const run = async (btn, ids, fn, log, msg) => {
      btn.disabled = true;
      try { await api.changeSlots(ids, fn); log(); await reload(); close(); route(); toast(msg); }
      catch (err) { btn.disabled = false; await reload(); route(); toast(err.message === 'full' ? 'המקום כבר נתפס' : err.message === 'gone' ? 'השיבוץ השתנה בינתיים, נסי שוב' : 'שגיאה: ' + (err.code === 'permission-denied' ? 'אין הרשאה (צריך לעדכן את כללי Firestore)' : err.message)); }
    };
    m.querySelector('#doswap')?.addEventListener('click', (ev) => {
      const x = swapOpts[+m.querySelector('[name=swap]').value];
      if (!confirm(`להחליף עם ${x.name}?\nאת תעברי ל${slotWhere(x.o)}, והיא תעבור ל${slotWhere(s)}.`)) return;
      run(ev.target, [s.id, x.o.id], (d) => {
        const mine = d[s.id], other = d[x.o.id];
        const there = x.from === 'fixed' ? other.fixed.includes(x.name) : !!other.signups[x.email];
        if (!there) throw new Error('gone');
        dropMe(mine); mine.signups[x.email] = x.name;
        if (x.from === 'fixed') other.fixed = other.fixed.filter((n) => n !== x.name); else delete other.signups[x.email];
        other.signups[me()] = myName();
      }, () => logAct('signup', `החלפת ${s.label}: ${myName()} עברה ל${slotWhere(x.o)} ו${x.name} עברה ל${slotWhere(s)}`, { lessonId: x.o.lessonId }), 'ההחלפה בוצעה ✓');
    });
    m.querySelector('#domove')?.addEventListener('click', (ev) => {
      const to = S.data.slots.find((o) => o.id === m.querySelector('[name=move]').value);
      run(ev.target, [s.id, to.id], (d) => { dropMe(d[s.id]); addMe(d[to.id]); },
        () => logAct('signup', `העברת ${s.label} מ${slotWhere(s)} אל ${slotWhere(to)}`, { lessonId: to.lessonId }), 'השיבוץ הועבר ✓');
    });
    m.querySelector('#dodrop').addEventListener('click', (ev) => {
      if (!confirm('לוותר על השיבוץ? המקום יתפנה ומשתתפת אחרת תוכל להירשם אליו.')) return;
      run(ev.target, [s.id], (d) => dropMe(d[s.id]), () => logAct('cancel', `ויתור על ${s.label} ${where(s.lessonId)}`, { lessonId: s.lessonId }), 'ויתרת על השיבוץ');
    });
  });
}
// הוספת שיבוץ לשיעור (מנהלים בלבד)
function addSlotModal(lid, kind0) {
  const l = lessonById(lid);
  const caps = { co: 2, individual: 1, documentation: 1, refreshments: 2 };
  const nextOrder = (kind) => Math.max(0, ...S.data.slots.filter((s) => s.kind === kind).map((s) => s.order || 0)) + 1;
  const defLabel = (kind) => (kind === 'co' || kind === 'individual' ? `${KINDS[kind]} ${nextOrder(kind)}` : KINDS[kind]);
  modal(`<h2>הוספת שיבוץ ${KINDS[kind0]}</h2><p class="small muted">${esc(lessonLabel(lid))}</p>
    <input type="hidden" name="kind" value="${kind0}"><input type="hidden" name="label" value="${esc(defLabel(kind0))}">
    <label class="f"><span>מספר מקומות</span><input class="i" type="number" min="1" name="cap" value="${caps[kind0]}"></label>
    <label class="f"><span>שמות קבועים (שורה לכל שם · אפשר להשאיר ריק כדי שהמשתתפים יירשמו בעצמם)</span><textarea class="i" name="fixed" style="min-height:70px"></textarea></label>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>ביטול</button><button class="btn primary" id="asave">הוספה</button></div>`,
  (m, close) => {
    const F = (n) => m.querySelector(`[name="${n}"]`);
    m.querySelector('#asave').onclick = async (ev) => {
      const kind = F('kind').value, label = F('label').value.trim() || defLabel(kind);
      const fixed = F('fixed').value.split('\n').map((x) => x.trim()).filter(Boolean);
      const order = kind === 'co' || kind === 'individual' ? (+(label.match(/(\d+)\s*$/) || [])[1] || nextOrder(kind)) : null;
      let sid = `${lid}-${kind}${order ? '-' + order : ''}`;
      for (let n = 2; S.data.slots.some((s) => s.id === sid); n++) sid = `${lid}-${kind}${order ? '-' + order : ''}-${n}`;
      const rec = { kind, lesson: l?.num || null, lessonId: lid, label, capacity: Math.max(1, +F('cap').value || 1, fixed.length), fixed, signups: {} };
      if (order) rec.order = order;
      ev.target.disabled = true;
      try {
        await api.setDoc('slots', sid, rec);
        logAct('admin', `הוספת שיבוץ ${label} ${where(lid)}`);
        await reload(); close(); route(); toast('השיבוץ נוסף');
      } catch (err) { ev.target.disabled = false; toast('שגיאה: ' + (err.code === 'permission-denied' ? 'אין הרשאה' : err.message)); }
    };
  });
}
// העברת פריט קריאה משיעור לשיעור (מנהלים בלבד)
function moveReadingModal(fromId, key) {
  const from = lessonById(fromId), it = S.data.items.find((i) => i.id === key);
  const derived = S.data.items.filter((i) => i.articleKey === key && !i.official && i.lessonId === fromId);
  const opts = realLessons().filter((l) => l.id !== fromId).map((l) => `<option value="${l.id}">שיעור ${l.num} · ${fmtDate(l.date, false)} · ${esc(l.topics[0] || '')}</option>`).join('');
  modal(`<h2>העברת קריאה לשיעור אחר</h2>
    <p><b>${esc(it?.title || key)}</b><br><span class="small muted">כרגע בשיעור ${from.num} (${fmtDate(from.date, false)})</span></p>
    <label class="f"><span>להעביר אל</span><select class="i" name="to">${opts}<option value="course">חומרי קורס כלליים (בלי שיעור)</option></select></label>
    ${derived.length ? `<label class="row small"><input type="checkbox" name="withDerived" checked> להעביר איתו גם ${derived.length === 1 ? 'חומר אחד (תקציר / פודקאסט / ניתוח) שהועלה' : derived.length + ' חומרים (תקצירים / פודקאסטים / ניתוחים) שהועלו'} על המאמר הזה בשיעור ${from.num}</label>` : ''}
    <p class="small muted">שום דבר לא נמחק: המאמר וכל מה שהועלה עליו רק מוצגים תחת השיעור החדש.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>ביטול</button><button class="btn primary" id="mvsave">העברה</button></div>`,
  (m, close) => {
    m.querySelector('#mvsave').onclick = async (ev) => {
      ev.target.disabled = true;
      const to = m.querySelector('[name=to]').value;
      const withDerived = !!m.querySelector('[name=withDerived]')?.checked;
      const strip = ({ id, ...r }) => r;
      try {
        if (to !== 'course') {
          const dest = lessonById(to);
          await api.setDoc('lessons', to, { ...strip(dest), readings: [...new Set([...(dest.readings || []), key])] });
        }
        await api.setDoc('lessons', fromId, { ...strip(from), readings: (from.readings || []).filter((k) => k !== key) });
        if (it) await api.updateItem(key, { lessonId: to });
        if (withDerived) for (const d of derived) await api.updateItem(d.id, { lessonId: to });
        logAct('admin', `העברת הקריאה "${it?.title || key}" משיעור ${from.num} אל ${lessonLabel(to)}`, { lessonId: to });
        await reload(); close(); location.hash = '#/lesson/' + to; route(); toast('הקריאה הועברה');
      } catch (err) { ev.target.disabled = false; toast('שגיאה: ' + (err.code === 'permission-denied' ? 'אין הרשאה' : err.message)); }
    };
  });
}
function lessonModal(l) {
  const d = l || { num: (realLessons().at(-1)?.num || 0) + 1, date: todayIso(), topics: [], notes: [], facilitator: 'ד"ר אלעד קלעי', readings: [], online: false, noMeeting: false };
  modal(`<h2>${l ? 'עריכת' : 'הוספת'} מפגש</h2>
    <div class="two"><label class="f"><span>מספר מפגש</span><input class="i" type="number" name="num" value="${d.num || ''}"></label>
    <label class="f"><span>תאריך</span><input class="i" type="date" name="date" value="${d.date}"></label></div>
    <label class="f"><span>כותרת ראשית</span><input class="i" name="title" value="${esc(d.topics[0] || '')}"></label>
    <label class="f"><span>נקודות מתחת לכותרת (שורה לכל נקודה)</span><textarea class="i" name="points" style="min-height:100px">${esc(d.topics.slice(1).join('\n'))}</textarea></label>
    <label class="f"><span>בועות הערה (שורה לכל בועה, למשל "יום שישי · 6 שעות" או "חנוכה")</span><textarea class="i" name="notes" style="min-height:60px">${esc((d.notes || []).join('\n'))}</textarea></label>
    <p class="small muted" style="margin:-4px 0 8px">הבועות "שיעור N", התאריך ו"זום" נוצרות אוטומטית מהשדות של המספר, התאריך ואופן המפגש.</p>
    <label class="f"><span>מנחה</span><input class="i" name="facilitator" value="${esc(d.facilitator || '')}"></label>
    <label class="f"><span>אופן המפגש</span><select class="i" name="mode"><option value="f2f" ${d.online ? '' : 'selected'}>פרונטלי (פנים אל פנים)</option><option value="zoom" ${d.online ? 'selected' : ''}>זום</option></select></label>
    <label class="row small" style="margin-top:6px"><input type="checkbox" name="noMeeting" ${d.noMeeting ? 'checked' : ''}> אין מפגש בתאריך הזה</label>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>ביטול</button><button class="btn primary" id="lsave">שמירה</button></div>`,
  (m, close) => {
    const F = (n) => m.querySelector(`[name="${n}"]`);
    m.querySelector('#lsave').onclick = async () => {
      const lines = (n) => F(n).value.split('\n').map((x) => x.trim()).filter(Boolean);
      const noMeeting = F('noMeeting').checked, num = +F('num').value || null;
      const rec = { ...(l ? (({ id, ...r }) => r)(l) : {}), num: noMeeting ? null : num, date: F('date').value, topics: [F('title').value.trim(), ...lines('points')].filter(Boolean), notes: lines('notes'), facilitator: F('facilitator').value.trim(), online: F('mode').value === 'zoom', noMeeting, readings: d.readings || [] };
      if (!rec.date || !F('title').value.trim()) return toast('חסר תאריך או כותרת');
      const id = l?.id || (noMeeting ? 'X' + rec.date : 'L' + String(num).padStart(2, '0'));
      await api.setDoc('lessons', id, rec);
      logAct('admin', `${l ? 'עריכת' : 'הוספת'} ${rec.noMeeting ? 'תאריך ללא מפגש' : 'שיעור ' + (rec.num || '')} (${fmtDate(rec.date, false)})`);
      await reload(); close(); route(); toast('נשמר');
    };
  });
}

// ---------------------------------------------------------------- פעולות
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, id = el.dataset.id;
  const item = id && S.data?.items.find((i) => i.id === id);
  try {
    if (act === 'signin') await api.signIn().catch((err) => toast(err.code === 'auth/popup-closed-by-user' ? 'החלון נסגר' : 'הכניסה נכשלה: ' + err.message));
    else if (act === 'signout') await api.signOut();
    else if (act === 'upload') uploadModal({ lesson: el.dataset.lesson, article: el.dataset.article });
    else if (act === 'edit') uploadModal({ item });
    else if (act === 'del') {
      if (!confirm(`למחוק את "${item.title}"?`)) return;
      await api.deleteItem(item); logAct('delete', describeItem('מחיקת', item), { itemId: item.id, lessonId: item.lessonId }); await reload(); route(); toast('נמחק');
    } else if (act === 'copytext') copy(item.text, 'הטקסט הועתק');
    else if (act === 'open' || act === 'dl') {
      if (item.kind === 'link') return window.open(item.url, '_blank', 'noopener');
      if (item.kind === 'text') { S.open[id] = !S.open[id]; return rerenderItem(id); }
      const inline = act === 'open' && !!el.closest('.item') && /audio|image/.test(item.mime || '');
      if (inline && S.open[id]) { delete S.open[id]; return rerenderItem(id); }
      const w = inline ? null : window.open('', '_blank');
      const url = await api.fileUrl(item);
      if (!url) { w && w.close(); return toast('במצב הדגמה אין קובץ אמיתי'); }
      if (inline) { S.open[id] = { url }; rerenderItem(id); } else w.location.href = url;
    } else if (act === 'signup') {
      el.disabled = true;
      const s = S.data.slots.find((x) => x.id === el.dataset.slot);
      let ok = true;
      await api.signup(s.id, me(), myName()).catch((err) => { ok = false; toast(err.message === 'full' ? 'המקום כבר נתפס' : 'שגיאה: ' + err.message); });
      if (ok) logAct('signup', `הרשמה ל${s.label} ${where(s.lessonId)}`);
      await reload(); route(); if (ok) toast('נרשמת ✓');
    } else if (act === 'cancel') {
      if (!confirm('לבטל את ההרשמה?')) return;
      const s = S.data.slots.find((x) => x.id === el.dataset.slot);
      await api.cancel(s.id, me()); logAct('cancel', `ביטול הרשמה ל${s.label} ${where(s.lessonId)}`); await reload(); route(); toast('ההרשמה בוטלה');
    } else if (act === 'editslot') slotModal(S.data.slots.find((s) => s.id === el.dataset.slot));
    else if (act === 'lfilter') { const lid = location.hash.split('/')[2]; S.filters['lesson-' + lid] = el.dataset.v; route(); }
    else if (act === 'stype') { const t = S.filters.search.types; const v = el.dataset.v; S.filters.search.types = t.includes(v) ? t.filter((x) => x !== v) : [...t, v]; el.classList.toggle('on'); runSearch(); }
    else if (act === 'copyemails') {
      const staff = document.getElementById('withstaff')?.checked;
      const list = S.data.people.filter((p) => p.email && (staff || p.role !== 'staff')).map((p) => p.email);
      copy(list.join(', '), `${list.length} כתובות מייל הועתקו`);
    } else if (act === 'editperson') personModal(S.data.people.find((p) => p.id === id));
    else if (act === 'editlesson') lessonModal(id && lessonById(id));
    else if (act === 'myslot') mySlotModal(S.data.slots.find((s) => s.id === el.dataset.slot));
    else if (act === 'addslot') addSlotModal(el.dataset.lesson, el.dataset.kind);
    else if (act === 'movereading') moveReadingModal(el.dataset.lesson, el.dataset.article);
    else if (act === 'backup') {
      const cur = await api.loadAll();
      const at = new Date();
      const data = {};
      for (const n of ['lessons', 'items', 'slots', 'people']) data[n] = cur[n];
      const b = { type: 'course-backup', at: at.toISOString(), counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])), data };
      const p = (x) => String(x).padStart(2, '0');
      const name = `course-backup-${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}.json`;
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      logAct('admin', 'הורדת גיבוי נתונים');
      toast(`הגיבוי ירד: ${b.counts.lessons} שיעורים, ${b.counts.items} חומרים, ${b.counts.slots} שיבוצים, ${b.counts.people} אנשים`);
    }
    else if (act === 'seed') {
      const inp = document.getElementById('seedfile');
      inp.onchange = async () => {
        const log = document.getElementById('seedlog'); log.classList.remove('hidden'); el.disabled = true;
        try {
          const seed = JSON.parse(await inp.files[0].text());
          await runSeedImport(api, seed, (m) => (log.textContent += m + '\n'));
          logAct('admin', 'טעינת נתוני פתיחה');
          await reload(); toast('נתוני הפתיחה נטענו'); setTimeout(() => route(), 1200);
        } catch (err) { log.textContent += 'שגיאה: ' + err.message + '\n'; el.disabled = false; }
      };
      inp.click();
    }
  } catch (err) { console.error(err); toast('שגיאה: ' + (err.code === 'permission-denied' ? 'אין הרשאה' : err.message)); }
});
function rerenderItem(id) {
  const it = S.data.items.find((i) => i.id === id);
  document.querySelectorAll(`.item[data-id="${id}"]`).forEach((node) => {
    const showLesson = location.hash.startsWith('#/search') || location.hash === '#/' || location.hash === '';
    const snip = node.querySelector('.snippet')?.outerHTML || '';
    node.outerHTML = itemHtml({ ...it, _snippet: snip }, showLesson);
  });
}
