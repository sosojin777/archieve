// 保存先との接続：「公開前に保存 → 許可の記録 → 公開」を、どの保存先でも同じ呼び方でできるようにする。
// 接続先は js/config.js で切り替える（local＝この端末の中 / supabase＝クラウド）。別のサービスにしたいときは、
// makeLocalAdapter / makeCloudAdapter と同じ関数を持つ部品を足せばよい。
function checkPublishable(p) { // 公開できる条件がそろっているか。足りない項目の一覧を返す（空なら公開できる）
  const miss = [];
  if (!p || !String(p.who || "").trim()) miss.push("許可をもらった相手");
  if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(p.date || "")) miss.push("許可をもらった日");
  if (!p || !p.permitted) miss.push("「許可を得ている」のチェック");
  if (!p || !p.personalChecked) miss.push("「氏名・学籍番号などの個人情報が写っていない」のチェック");
  return miss;
}
function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); });
}
function draftName(d) { return d.name || (typeof examName === "function" ? examName(d.subject, d.year) : (d.subject || "") + "　" + (d.year || "") + "年度"); }
function needPublishable(p) { const m = checkPublishable(p); if (m.length) throw new Error("公開できません。足りない項目：" + m.join("、")); }
const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

// ---- この端末の中に保存する（練習用・登録不要）。kv = { get, set, del, all } ----
function makeLocalAdapter(kv) {
  const strip = (r) => { const { blob, ...rest } = r; return rest; };
  return {
    mode: "local",
    async init() { return { mode: "local", user: { email: "（この端末）", admin: true } }; },
    async user() { return { email: "（この端末）", admin: true }; },
    async signIn() {}, async signOut() {},
    async saveDraft(d) {
      const id = newId();
      await kv.set(id, { id, subject: d.subject || "", year: d.year || null, name: draftName(d), pages: d.pages || null, status: "draft", createdAt: new Date().toISOString(), blob: d.blob });
      return id;
    },
    async list(f) { return (await kv.all()).filter((r) => !f || !f.status || r.status === f.status).map(strip).sort(byNewest); },
    async listPublished() { return this.list({ status: "published" }); },
    async openUrl(row) { const r = await kv.get(row.id); if (!r) throw new Error("見つかりません"); return URL.createObjectURL(r.blob); },
    async publish(id, p) {
      needPublishable(p); const r = await kv.get(id); if (!r) throw new Error("見つかりません");
      Object.assign(r, { status: "published", permissionWho: p.who.trim(), permissionDate: p.date, permissionNote: p.note || "", personalInfoChecked: true, publishedAt: new Date().toISOString() });
      await kv.set(id, r); return strip(r);
    },
    async unpublish(id) { const r = await kv.get(id); Object.assign(r, { status: "draft", publishedAt: null }); await kv.set(id, r); return strip(r); },
    async remove(id) { await kv.del(id); },
  };
}
// ブラウザのIndexedDBを kv として使う
function idbKv(name = "kosen-archive", store = "exams") {
  const open = () => new Promise((ok, ng) => { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore(store, { keyPath: "id" }); q.onsuccess = () => ok(q.result); q.onerror = () => ng(q.error); });
  const run = async (mode, fn) => { const db = await open(); return new Promise((ok, ng) => { const t = db.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r && r.result); t.onerror = () => ng(t.error); }); };
  return { get: (k) => run("readonly", (s) => s.get(k)), set: (k, v) => run("readwrite", (s) => s.put(v)), del: (k) => run("readwrite", (s) => s.delete(k)), all: () => run("readonly", (s) => s.getAll()).then((x) => x || []) };
}

// ---- Supabase（クラウド）。sb = supabase.createClient(...) ----
// 公開前のPDFは非公開の入れ物 drafts、公開したPDFは誰でも読める入れ物 public-exams に置く。
function makeCloudAdapter(sb) {
  const D = "drafts", P = "public-exams";
  const must = (r) => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
  const fromRow = (r) => ({ id: r.id, subject: r.subject, year: r.year, name: r.name, pages: r.pages, status: r.status, draftPath: r.draft_path, publicPath: r.public_path, permissionWho: r.permission_who, permissionDate: r.permission_date, permissionNote: r.permission_note, personalInfoChecked: r.personal_info_checked, createdAt: r.created_at, publishedAt: r.published_at });
  return {
    mode: "cloud",
    async user() {
      const { data } = await sb.auth.getSession(); const s = data && data.session; if (!s) return null;
      const a = await sb.from("admins").select("user_id").eq("user_id", s.user.id).maybeSingle();
      return { email: s.user.email, admin: !!(a && a.data) };
    },
    async init() { return { mode: "cloud", user: await this.user() }; },
    async signIn(email, password) { must(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async saveDraft(d) {
      const id = newId(), path = id + ".pdf";
      must(await sb.storage.from(D).upload(path, d.blob, { contentType: "application/pdf", upsert: false }));
      const ins = await sb.from("exams").insert({ id, subject: d.subject || "", year: d.year || null, name: draftName(d), pages: d.pages || null, status: "draft", draft_path: path }).select().single();
      if (ins.error) { await sb.storage.from(D).remove([path]); throw new Error(ins.error.message); }
      return id;
    },
    async list(f) {
      let q = sb.from("exams").select("*"); if (f && f.status) q = q.eq("status", f.status);
      return must(await q.order("created_at", { ascending: false })).map(fromRow);
    },
    async listPublished() {
      const rows = must(await sb.from("exams").select("*").eq("status", "published").order("year", { ascending: false })).map(fromRow);
      return rows.map((r) => ({ ...r, url: sb.storage.from(P).getPublicUrl(r.publicPath).data.publicUrl }));
    },
    async openUrl(row) {
      if (row.status === "published") return sb.storage.from(P).getPublicUrl(row.publicPath).data.publicUrl;
      return must(await sb.storage.from(D).createSignedUrl(row.draftPath, 600)).signedUrl; // 10分だけ開けるリンク
    },
    async publish(id, p) {
      needPublishable(p);
      const row = must(await sb.from("exams").select("*").eq("id", id).single()), pub = id + ".pdf";
      const blob = must(await sb.storage.from(D).download(row.draft_path));
      must(await sb.storage.from(P).upload(pub, blob, { contentType: "application/pdf", upsert: true }));
      const up = await sb.from("exams").update({ status: "published", public_path: pub, permission_who: p.who.trim(), permission_date: p.date, permission_note: p.note || null, personal_info_checked: true, published_at: new Date().toISOString() }).eq("id", id).select().single();
      if (up.error) { await sb.storage.from(P).remove([pub]); throw new Error(up.error.message); } // 記録できなかったら、公開したPDFも取り下げる
      return fromRow(up.data);
    },
    async unpublish(id) {
      const up = must(await sb.from("exams").update({ status: "draft", public_path: null, published_at: null }).eq("id", id).select().single());
      await sb.storage.from(P).remove([id + ".pdf"]); return fromRow(up);
    },
    async remove(id) {
      await sb.storage.from(P).remove([id + ".pdf"]); await sb.storage.from(D).remove([id + ".pdf"]);
      must(await sb.from("exams").delete().eq("id", id));
    },
  };
}

// ---- 設定に合わせて、使う接続先を選ぶ ----
const Store = {
  adapter: null, mode: "local",
  async init() {
    if (this.adapter) return { mode: this.mode, user: await this.adapter.user() };
    const cfg = (typeof window !== "undefined" && window.KOSEN_CONFIG) || {};
    if (cfg.backend === "supabase" && cfg.supabase && cfg.supabase.url && cfg.supabase.anonKey) {
      if (!window.supabase) await new Promise((ok, ng) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js"; s.onload = ok; s.onerror = () => ng(new Error("Supabaseの部品を読み込めませんでした（ネット接続を確認してください）")); document.head.appendChild(s); });
      this.adapter = makeCloudAdapter(window.supabase.createClient(cfg.supabase.url, cfg.supabase.anonKey)); this.mode = "cloud";
    } else { this.adapter = makeLocalAdapter(idbKv()); this.mode = "local"; }
    return { mode: this.mode, user: await this.adapter.user() };
  },
};
["signIn", "signOut", "user", "saveDraft", "list", "listPublished", "openUrl", "publish", "unpublish", "remove"].forEach((m) => { Store[m] = (...a) => Store.adapter[m](...a); });
