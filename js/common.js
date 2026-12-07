// 全ページ共通：ヘッダー/フッターの挿入と便利関数
document.body.insertAdjacentHTML("afterbegin",
  '<header><a class="logo" href="index.html">ARCHIEVE</a><nav><a href="index.html">ホーム</a><a href="search.html">過去問検索</a><a href="scan.html">スキャン</a><a href="admin.html">管理</a></nav></header>');
document.body.insertAdjacentHTML("beforeend",
  "<footer>ARCHIEVE ｜ 全国の高専生の学びを支えるプラットフォーム</footer>");
const $ = (id) => document.getElementById(id);
function fillSelect(el, list, allLabel) {
  el.innerHTML = "";
  el.add(new Option(allLabel, ""));
  list.forEach((v) => el.add(new Option(v, v)));
}
