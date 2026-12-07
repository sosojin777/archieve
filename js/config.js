// 保存先の設定。今は backend: "local"（この端末の中だけで動く練習用）。
// Supabaseを登録したら、backend を "supabase" にして、url と anonKey を貼り付けるだけで切り替わります。
// ※ anonKey（公開用のキー）だけを貼ってください。service_role（秘密のキー）は絶対にここに書かないこと。
window.KOSEN_CONFIG = {
  backend: "local",          // "local" または "supabase"
  supabase: {
    url: "",                 // 例: https://xxxxxxxx.supabase.co
    anonKey: "",             // 例: eyJhbGciOi...（Project Settings → API の anon public）
  },
};
