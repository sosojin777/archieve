// 学校・学科・科目などの「正式な一覧」。サイトとスキャンで共通利用。学科名などはここだけ直せばOK
const KOSEN = {
  schools: ["群馬高専", "長岡高専", "東京高専"],
  departments: ["共通", "機械工学科", "電子メディア工学科", "電子情報工学科", "物質工学科", "環境都市工学科"],
  grades: ["1年", "2年", "3年", "4年", "5年"],
  subjects: {
    "一般科目": ["数学", "物理", "英語", "国語"],
    "専門科目": ["電気回路", "電子回路", "機械設計", "材料力学", "プログラミング"],
  },
  terms: ["前期中間", "前期期末", "後期中間", "後期期末"],
  years: ["2026", "2025", "2024", "2023"],
};
// サンプルデータ。file は公開許可を得たPDFのパス（空なら「資料準備中」）
const EXAMS = [
  { id: 1, school: "群馬高専", department: "共通", grade: "3年", category: "一般科目", subject: "数学", year: "2025", term: "前期期末", hasAnswer: true, name: "数学 III 前期試験", file: "" },
  { id: 2, school: "群馬高専", department: "共通", grade: "3年", category: "一般科目", subject: "物理", year: "2025", term: "前期期末", hasAnswer: false, name: "物理学 前期試験", file: "" },
  { id: 3, school: "群馬高専", department: "電子情報工学科", grade: "3年", category: "専門科目", subject: "電気回路", year: "2025", term: "後期期末", hasAnswer: true, name: "電気回路 I 期末試験", file: "" },
  { id: 4, school: "長岡高専", department: "機械工学科", grade: "2年", category: "専門科目", subject: "機械設計", year: "2024", term: "後期期末", hasAnswer: true, name: "機械設計 期末試験", file: "" },
  { id: 5, school: "東京高専", department: "共通", grade: "1年", category: "一般科目", subject: "英語", year: "2026", term: "前期中間", hasAnswer: true, name: "英語 中間試験", file: "" },
];
