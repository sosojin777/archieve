# 無料で公開する手順（GitHub Pages）

> まだ実行しないでOK。Supabaseの準備（SETUP.md ④）が終わってから進めます。

## 公開前に、先にやること
1. `SETUP.md` の④を完了し、`js/config.js` を `backend: "supabase"` にして、URLと anon キーを貼る。
2. ローカル（Live Server）で、管理ページにログイン → 1件公開 → 検索に出る、までを確認する。
3. 公開してよいという許可を、先生・学校にもらってから「公開する」を押す（公開サイトを作っただけでは、過去問は誰にも見えません）。

## GitHub Pages に出す
1. https://github.com でアカウントを作る（無料）。
2. 右上の「＋」→ **New repository**。名前は `kosen-archive`、**Public** を選んで作成。
3. このフォルダの中身を、リポジトリの一番上（ルート）に置く（`index.html` が一番上に来ること）。
   - かんたん：リポジトリ画面の **Add file → Upload files** に、フォルダの中身をドラッグ → **Commit changes**。
   - VS Codeから：左の「ソース管理」→ リポジトリを初期化 → コミット → 「ブランチの発行」。
4. **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**。
5. 1〜3分後、`https://（自分のユーザー名）.github.io/kosen-archive/` で開ける。
6. Supabaseの **Authentication → URL Configuration** の「Site URL」に、そのURLを入れる。
7. 公開サイトの管理ページで、ログインできることを確認する。

## もっと早く出したいとき（どちらも無料）
- **Netlify Drop**（https://app.netlify.com/drop）：フォルダをドラッグするだけで、URLがすぐできる。
- Cloudflare Pages：GitHubのリポジトリをつなぐ。

## 注意
- GitHub Pagesの無料プランで使うリポジトリは **公開（Public）** です。中身は誰でも見られます。入れてよいのは、このアプリのファイルだけ。**過去問のPDFや秘密のキーは入れない**（PDFはSupabaseに入ります）。
- `config.js` の anon キーは、公開されても構わない作りです。ただし `service_role` キーは、絶対にどこにも貼らない。
- 無料プランには、保存容量などの上限があります。使い始める前に、Supabaseの料金ページで最新の内容を確認してください（一定期間使わないと一時停止することがあります）。
- 管理ページとスキャンページは、検索エンジンに出ないようにしてあります。管理は、ログインした管理者だけが操作できます。
- 公開サイトを直したいときは、ファイルを入れ替えて、もう一度アップロード（コミット）するだけです。
