// חיבור ל-Firebase: התחברות Google, מסד נתונים (Firestore) ואחסון קבצים (Storage).
const V = '11.0.2';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
const S = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-storage.js`);

export function createFirebaseApi(config) {
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const storage = S.getStorage(app);
  const col = (n) => F.collection(db, n);
  const ref = (n, id) => F.doc(db, n, id);
  const all = async (n) => (await F.getDocs(col(n))).docs.map((d) => ({ id: d.id, ...d.data() }));

  return {
    mode: 'live',
    onAuth(cb) {
      A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: (u.email || '').toLowerCase(), name: u.displayName || '', photo: u.photoURL || '' } : null));
    },
    async signIn() {
      const p = new A.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      await A.signInWithPopup(auth, p);
    },
    signOut: () => A.signOut(auth),
    async getPerson(email) {
      try {
        const s = await F.getDoc(ref('people', email));
        return s.exists() ? { id: s.id, ...s.data() } : null;
      } catch (e) {
        if (e.code === 'permission-denied') return null;
        throw e;
      }
    },
    async loadAll() {
      const [lessons, items, slots, people] = await Promise.all(['lessons', 'items', 'slots', 'people'].map(all));
      return { lessons, items, slots, people };
    },
    async loadSearchText() {
      const out = {};
      (await all('searchText')).forEach((d) => (out[d.id] = d.text || ''));
      return out;
    },

    // ---------- חומרים ----------
    async addItem(data, file, onProgress) {
      const id = F.doc(col('items')).id;
      const item = { ...data, createdAt: Date.now() };
      if (file) Object.assign(item, await upload(`uploads/${auth.currentUser.uid}/${id}-${safe(file.name)}`, file, item, onProgress));
      await F.setDoc(ref('items', id), item);
      return { id, ...item };
    },
    updateItem: (id, patch) => F.updateDoc(ref('items', id), { ...patch, updatedAt: Date.now() }),
    async deleteItem(item) {
      if (item.storagePath) await S.deleteObject(S.ref(storage, item.storagePath)).catch((e) => { if (e.code !== 'storage/object-not-found') throw e; });
      await F.deleteDoc(ref('items', item.id));
    },
    async fileUrl(item) {
      return S.getDownloadURL(S.ref(storage, item.storagePath));
    },

    // ---------- שיבוצים ----------
    async signup(slotId, email, name) {
      await F.runTransaction(db, async (t) => {
        const s = await t.get(ref('slots', slotId));
        const d = s.data();
        const signups = { ...(d.signups || {}) };
        if (signups[email]) return;
        if ((d.fixed || []).length + Object.keys(signups).length >= d.capacity) throw new Error('full');
        signups[email] = name;
        t.update(ref('slots', slotId), { signups });
      });
    },
    // שינוי של כמה שיבוצים יחד (העברה / החלפה / ויתור). fn משנה fixed ו-signups בכל אחד מהם.
    async changeSlots(ids, fn) {
      await F.runTransaction(db, async (t) => {
        const docs = {};
        for (const id of ids) {
          const d = (await t.get(ref('slots', id))).data();
          docs[id] = { fixed: [...(d.fixed || [])], signups: { ...(d.signups || {}) }, capacity: d.capacity };
        }
        fn(docs);
        for (const id of ids) t.update(ref('slots', id), { fixed: docs[id].fixed, signups: docs[id].signups });
      });
    },
    async cancel(slotId, email) {
      await F.runTransaction(db, async (t) => {
        const s = await t.get(ref('slots', slotId));
        const signups = { ...(s.data().signups || {}) };
        delete signups[email];
        t.update(ref('slots', slotId), { signups });
      });
    },

    // ---------- ניהול ----------
    // ---------- יומן פעילות ----------
    log: (entry) => F.addDoc(col('log'), entry),
    async listLog(n = 1500) {
      const q = F.query(col('log'), F.orderBy('at', 'desc'), F.limit(n));
      return (await F.getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    // מה שכל המשתתפים רואים: רק רשומות שמסומנות pub (בלי כניסות). ממוין כאן כדי לא להצריך אינדקס.
    async listPublicLog() {
      const q = F.query(col('log'), F.where('pub', '==', true));
      return (await F.getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at);
    },
    async markLogPub(pairs) {
      for (let i = 0; i < pairs.length; i += 400) {
        const b = F.writeBatch(db);
        pairs.slice(i, i + 400).forEach(([id, pub]) => b.update(ref('log', id), { pub }));
        await b.commit();
      }
    },
    setDoc: (n, id, data) => F.setDoc(ref(n, id), data),
    deleteDoc: (n, id) => F.deleteDoc(ref(n, id)),
    async batchSet(n, rows) {
      for (let i = 0; i < rows.length; i += 400) {
        const b = F.writeBatch(db);
        rows.slice(i, i + 400).forEach(([id, data]) => b.set(ref(n, id), data));
        await b.commit();
      }
    },
    async uploadOfficial(key, file, meta, onProgress) {
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
      const info = await upload(`official/${key}.${ext}`, file, meta, onProgress);
      await F.setDoc(ref('items', key), { ...meta, ...info, createdAt: Date.now() });
    },
  };

  function upload(path, file, meta, onProgress) {
    return new Promise((resolve, reject) => {
      const task = S.uploadBytesResumable(S.ref(storage, path), file, {
        contentType: file.type || 'application/octet-stream',
        customMetadata: { uploader: meta.uploaderEmail || '' },
      });
      task.on('state_changed', (s) => onProgress && onProgress(s.bytesTransferred / s.totalBytes), reject, () =>
        resolve({ storagePath: path, fileName: file.name, fileSize: file.size, mime: file.type || '' }));
    });
  }
}

const safe = (n) => n.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-80);
