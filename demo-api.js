// מצב הדגמה: עובד בלי Firebase, הכול נשמר בזיכרון של הדפדפן עד רענון.
export function createDemoApi(seed) {
  const data = { lessons: [], items: [], slots: [], people: [] };
  const blobs = {};
  const logs = [];
  let user = null;
  let authCb = () => {};
  seed = seed || { lessons: [], slots: [], people: [], officialItems: [], text: {} };
  data.lessons = seed.lessons.map(([id, d]) => ({ id, ...d }));
  data.slots = seed.slots.map(([id, d]) => ({ id, ...d }));
  data.people = seed.people.map(([id, d]) => ({ id, ...d }));
  data.items = seed.officialItems.map(([id, d]) => ({ id, ...d, createdAt: Date.UTC(2026, 10, 15) }));
  const me = { email: 'michalidt@gmail.com', name: 'מיכל לוי' };
  data.items.push(
    { id: 'demo1', lessonId: 'L02', type: 'summary', kind: 'text', title: 'תקציר – קבוצה מהי', lang: 'he', tool: 'Claude', articleKey: 'a01', text: '## עיקרי המאמר\n- קבוצה היא יותר מאוסף של אנשים: יש בה **תלות הדדית** ומטרה משותפת.\n- המאמר מבחין בין תוכן לתהליך.\n\nזה טקסט לדוגמה במצב הדגמה.', uploaderEmail: me.email, uploaderName: me.name, createdAt: Date.UTC(2026, 10, 24) },
    { id: 'demo2', lessonId: 'L02', type: 'podcast', kind: 'link', title: 'פודקאסט – לעבוד עם הכאן ועכשיו', lang: 'en', tool: 'NotebookLM', articleKey: 'a03', url: 'https://notebooklm.google.com/', uploaderEmail: 'n.shavit.n@gmail.com', uploaderName: 'נגה שביט', createdAt: Date.UTC(2026, 10, 25) },
    { id: 'demo3', lessonId: 'L03', type: 'analysis', kind: 'text', title: 'ניתוח – הגורמים הטיפוליים', lang: 'he', tool: 'NotebookLM', articleKey: 'a02', text: 'ניתוח לדוגמה של 11 הגורמים הטיפוליים של יאלום: תקווה, אוניברסליות, מסירת מידע, אלטרואיזם ועוד.', uploaderEmail: 'talbensmany@gmail.com', uploaderName: 'טל בנסמן', createdAt: Date.UTC(2026, 11, 1) },
  );
  const later = (v) => new Promise((r) => setTimeout(() => r(v), 60));
  const find = (n, id) => data[n].find((x) => x.id === id);

  return {
    mode: 'demo',
    onAuth(cb) { authCb = cb; cb(user); },
    async signIn() { user = { uid: 'demo-uid', email: me.email, name: me.name, photo: '' }; authCb(user); },
    async signOut() { user = null; authCb(null); },
    getPerson: async (email) => later(find('people', email) || null),
    loadAll: async () => later(JSON.parse(JSON.stringify(data))),
    loadSearchText: async () => later(seed.text || {}),
    async addItem(d, file, onProgress) {
      const id = 'i' + Math.random().toString(36).slice(2, 9);
      const item = { id, ...d, createdAt: Date.now() };
      if (file) {
        for (let p = 0; p <= 1; p += 0.25) { onProgress && onProgress(p); await later(); }
        blobs[id] = URL.createObjectURL(file);
        Object.assign(item, { storagePath: 'demo/' + id, fileName: file.name, fileSize: file.size, mime: file.type });
      }
      data.items.push(item);
      return later(item);
    },
    async updateItem(id, patch) { Object.assign(find('items', id), patch, { updatedAt: Date.now() }); },
    async deleteItem(item) { data.items = data.items.filter((x) => x.id !== item.id); },
    async fileUrl(item) { return blobs[item.id] || null; },
    async signup(slotId, email, name) {
      const s = find('slots', slotId);
      s.signups = s.signups || {};
      if ((s.fixed || []).length + Object.keys(s.signups).length >= s.capacity) throw new Error('full');
      s.signups[email] = name;
    },
    async changeSlots(ids, fn) {
      const docs = {};
      for (const id of ids) { const s = find('slots', id); docs[id] = { fixed: [...(s.fixed || [])], signups: { ...(s.signups || {}) }, capacity: s.capacity }; }
      fn(docs);
      for (const id of ids) Object.assign(find('slots', id), { fixed: docs[id].fixed, signups: docs[id].signups });
    },
    async cancel(slotId, email) { delete find('slots', slotId).signups[email]; },
    async log(e) { logs.unshift({ id: 'g' + logs.length, ...e }); },
    async listLog() { return later([...logs]); },
    async listPublicLog() { return later(logs.filter((l) => l.pub === true)); },
    async markLogPub(pairs) { pairs.forEach(([id, pub]) => { const l = logs.find((x) => x.id === id); if (l) l.pub = pub; }); },
    async setDoc(n, id, d) { data[n] = data[n].filter((x) => x.id !== id).concat([{ id, ...d }]); },
    async deleteDoc(n, id) { data[n] = data[n].filter((x) => x.id !== id); },
    async batchSet(n, rows) { for (const [id, d] of rows) await this.setDoc(n, id, d); },
    async uploadOfficial(key, file, meta) {
      blobs[key] = URL.createObjectURL(file);
      await this.setDoc('items', key, { ...meta, storagePath: 'demo/' + key, fileName: file.name, fileSize: file.size, mime: file.type, createdAt: Date.now() });
    },
  };
}
