// 公開の管理：公開前のPDFを確認し、許可を記録して、公開する／止める。
const app = $("app");
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) { if (k === "class") e.className = v; else if (k === "style") e.style.cssText = v; else if (v !== undefined && v !== null) e[k] = v; }
  kids.flat().forEach((c) => e.append(c === null || c === undefined ? "" : c));
  return e;
}
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const msg = (text, bad) => h("p", { class: bad ? "err" : "ok" }, text);

function banner(info) {
  const cloud = Store.mode === "cloud", c = h("div", { class: "card" }, h("h2", null, "公開の管理"));
  if (!cloud) {
    c.append(h("p", { class: "muted" }, "いまは練習用の「ローカルモード」です。保存はこの端末の中だけで、他の人には見えません。クラウド（Supabase）に切り替える手順は SETUP.md にあります。"));
    if (!["localhost", "127.0.0.1", ""].includes(location.hostname)) c.append(msg("このサイトは公開されていますが、まだローカルモードです。js/config.js をSupabaseに切り替えてください（公開した過去問は、ほかの人には見えません）。", true));
  }
  else {
    c.append(h("p", { class: "muted" }, "クラウドに接続中。" + (info.user ? "ログイン中：" + info.user.email + (info.user.admin ? "（管理者）" : "（管理者として登録されていません）") : "ログインしていません。")));
    if (info.user) c.append(h("button", { class: "btn sub", textContent: "ログアウト", onclick: async () => { await Store.signOut(); main(); } }));
  }
  return c;
}
function loginCard() {
  const email = h("input", { type: "text", placeholder: "メールアドレス", autocomplete: "username" }), pw = h("input", { type: "password", placeholder: "パスワード", autocomplete: "current-password", style: "width:100%;padding:11px;border:1px solid #ccd3dc;border-radius:5px;font-size:15px" });
  const out = h("div");
  const go = h("button", { class: "btn", textContent: "ログイン", onclick: async () => {
    try { await Store.signIn(email.value.trim(), pw.value); main(); } catch (e) { out.replaceChildren(msg("ログインできませんでした：" + e.message, true)); }
  } });
  return h("div", { class: "card" }, h("h3", null, "管理者ログイン"), h("p", { class: "muted" }, "管理者として登録されたアカウントだけが、保存・公開・削除できます。"), h("div", { class: "row2" }, email), h("div", { class: "row2" }, pw), go, out);
}
function addCard() {
  const file = h("input", { type: "file", accept: "application/pdf" });
  const subject = h("input", { type: "text", placeholder: "科目（例：数学AⅠ）" });
  subject.setAttribute("list", "subjects");
  const dl = h("datalist", { id: "subjects" }, SUBJECT_LIST.map((s) => h("option", { value: s })));
  const year = h("input", { type: "text", placeholder: "年度（西暦 例：2025）", inputMode: "numeric" });
  const preview = h("p", { class: "muted" }), out = h("div");
  const upd = () => { const s = matchSubject(subject.value) || subject.value.trim(); preview.textContent = "名前：" + examName(s, /^\d{4}$/.test(year.value.trim()) ? +year.value.trim() : null); };
  subject.oninput = year.oninput = upd; upd();
  const save = h("button", { class: "btn gold", textContent: "公開前に保存", onclick: async () => {
    try {
      const s = matchSubject(subject.value) || subject.value.trim(), y = year.value.trim();
      if (!file.files[0]) throw new Error("PDFを選んでください");
      if (!s) throw new Error("科目を入力してください"); if (!/^\d{4}$/.test(y)) throw new Error("年度を西暦4桁で入力してください");
      await Store.saveDraft({ subject: s, year: +y, blob: file.files[0] });
      main();
    } catch (e) { out.replaceChildren(msg(e.message, true)); }
  } });
  return h("div", { class: "card" }, h("h3", null, "PDFを公開前に追加"), h("p", { class: "muted" }, "スキャンページの「📤 ARCHIEVEへ送る」からも追加できます。公開前のPDFは、許可を記録するまで一般には見えません。"),
    h("div", { class: "row2" }, file), h("div", { class: "row2" }, subject, dl), h("div", { class: "row2" }, year), preview, save, out);
}
function listCard(title, rows, published) {
  const c = h("div", { class: "card" }, h("h3", null, title + "（" + rows.length + "件）"));
  if (!rows.length) c.append(h("p", { class: "muted" }, "ありません。"));
  rows.forEach((r) => {
    const out = h("div"), box = h("div", { style: "border-top:1px solid #e3e8ef;padding-top:10px;margin-top:10px" });
    box.append(h("div", null, h("span", { class: "tag" + (published ? " pub" : "") }, published ? "公開中" : "公開前"), h("b", null, r.name)),
      h("p", { class: "muted" }, [r.pages ? r.pages + "ページ" : "", "追加：" + String(r.createdAt || "").slice(0, 10)].filter(Boolean).join(" ／ ")));
    const open = h("button", { class: "btn sub", textContent: "PDFを開く", onclick: async () => { try { window.open(await Store.openUrl(r), "_blank"); } catch (e) { out.replaceChildren(msg(e.message, true)); } } });
    if (published) {
      box.append(h("p", { class: "muted" }, "許可：" + (r.permissionWho || "") + "（" + (r.permissionDate || "") + "）" + (r.permissionNote ? " ／ " + r.permissionNote : "")),
        h("div", { class: "row2" }, open, h("button", { class: "btn sub", textContent: "公開を止める", onclick: async () => { if (confirm("「" + r.name + "」の公開を止めます。公開前に戻ります。")) { try { await Store.unpublish(r.id); main(); } catch (e) { out.replaceChildren(msg(e.message, true)); } } } })), out);
    } else {
      const who = h("input", { type: "text", placeholder: "許可をもらった相手（例：熊谷先生）" }), date = h("input", { type: "date", value: today() }), note = h("input", { type: "text", placeholder: "メモ（任意：口頭で了承、など）" });
      const ck1 = h("input", { type: "checkbox" }), ck2 = h("input", { type: "checkbox" }), miss = h("p", { class: "muted" });
      const pubBtn = h("button", { class: "btn gold", textContent: "公開する" });
      const state = () => ({ who: who.value, date: date.value, note: note.value, permitted: ck1.checked, personalChecked: ck2.checked });
      const upd = () => { const m = checkPublishable(state()); pubBtn.disabled = m.length > 0; miss.textContent = m.length ? "公開するには：" + m.join("、") : "公開できます。"; };
      [who, date, note, ck1, ck2].forEach((e) => { e.oninput = e.onchange = upd; }); upd();
      pubBtn.onclick = async () => {
        if (!confirm("「" + r.name + "」を一般公開します。よろしいですか？")) return;
        try { await Store.publish(r.id, state()); main(); } catch (e) { out.replaceChildren(msg("公開できませんでした：" + e.message, true)); }
      };
      box.append(h("div", { class: "row2" }, who), h("div", { class: "row2" }, h("label", { style: "margin:0;font-weight:400" }, "許可をもらった日 "), date), h("div", { class: "row2" }, note),
        h("label", { style: "display:block;font-weight:400" }, ck1, " この過去問を公開してよいと、許可をもらっている"),
        h("label", { style: "display:block;font-weight:400" }, ck2, " 氏名・学籍番号など、個人が分かる情報が写っていないことを確認した（写っている場合は、スキャンで黒塗りしてから送る）"),
        miss, h("div", { class: "row2" }, open, pubBtn, h("button", { class: "btn sub", textContent: "削除", onclick: async () => { if (confirm("「" + r.name + "」を削除します。元に戻せません。")) { try { await Store.remove(r.id); main(); } catch (e) { out.replaceChildren(msg(e.message, true)); } } } })), out);
    }
    c.append(box);
  });
  return c;
}
async function main() {
  let info;
  try { info = await Store.init(); } catch (e) { app.replaceChildren(h("div", { class: "card" }, msg("保存先に接続できませんでした：" + e.message, true))); return; }
  const parts = [banner(info)];
  try {
    if (Store.mode === "cloud" && !(info.user && info.user.admin)) parts.push(loginCard());
    else parts.push(addCard(), listCard("公開前（許可の確認待ち）", await Store.list({ status: "draft" }), false), listCard("公開中", await Store.list({ status: "published" }), true));
  } catch (e) { parts.push(h("div", { class: "card" }, msg("読み込めませんでした：" + e.message, true))); }
  app.replaceChildren(...parts);
}
main();
