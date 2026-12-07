// 過去問スキャン：四隅検出 → 透視変換 → 手動黒塗り → 全ページ確認 → PDF保存
const items = []; // { canvas, masks:[{x,y,w,h}(0-1)], ok, warn }

function loadImg(file) {
  return new Promise((ok, ng) => {
    const i = new Image(); i.onload = () => ok(i); i.onerror = ng; i.src = URL.createObjectURL(file);
  });
}
function toCanvas(img, max) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
// ---- 画像処理（OpenCV不要・軽量の自前実装）----
function otsu(g) { // 大津の二値化：明るい紙と暗い背景を分けるしきい値
  const hist = new Array(256).fill(0); for (const v of g) hist[v]++;
  const n = g.length; let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }
  return th;
}
// ---- 用紙の四隅を探す（影や手の影で暗くなった部分も、紙の一部として扱う）----
function grayOfRGBA(d, n) { const g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8; return g; }
function bigComp(g, w, h, th) { // th より明るい最大のかたまり（画素の番号の配列）
  const n = w * h, lab = new Uint8Array(n), stack = new Int32Array(n); let best = null;
  for (let s = 0; s < n; s++) {
    if (lab[s] || g[s] <= th) continue;
    const list = []; let sp = 0; stack[sp++] = s; lab[s] = 1;
    while (sp) {
      const p = stack[--sp]; list.push(p); const x = p % w;
      if (x > 0 && !lab[p - 1] && g[p - 1] > th) { lab[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && !lab[p + 1] && g[p + 1] > th) { lab[p + 1] = 1; stack[sp++] = p + 1; }
      if (p >= w && !lab[p - w] && g[p - w] > th) { lab[p - w] = 1; stack[sp++] = p - w; }
      if (p < n - w && !lab[p + w] && g[p + w] > th) { lab[p + w] = 1; stack[sp++] = p + w; }
    }
    if (!best || list.length > best.length) best = list;
  }
  return best;
}
function growMask(core, g, w, h, t) { // 核から、明るさが t より上の所へ広げた領域
  const n = w * h, m = new Uint8Array(n), stack = new Int32Array(n); let sp = 0, cnt = 0;
  for (const p of core) { m[p] = 1; stack[sp++] = p; cnt++; }
  while (sp) {
    const p = stack[--sp], x = p % w;
    if (x > 0 && !m[p - 1] && g[p - 1] > t) { m[p - 1] = 1; stack[sp++] = p - 1; cnt++; }
    if (x < w - 1 && !m[p + 1] && g[p + 1] > t) { m[p + 1] = 1; stack[sp++] = p + 1; cnt++; }
    if (p >= w && !m[p - w] && g[p - w] > t) { m[p - w] = 1; stack[sp++] = p - w; cnt++; }
    if (p < n - w && !m[p + w] && g[p + w] > t) { m[p + w] = 1; stack[sp++] = p + w; cnt++; }
  }
  return { m, cnt };
}
function fitSide(P) { // 点の集まりから、外れ値に強く直線を当てはめる（RANSAC＋最小二乗）。戻り値 {nx,ny,c}: nx*x+ny*y+c=0
  if (P.length < 12) return null;
  let seed = 12345; const rnd = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  let bestIn = null;
  for (let it = 0; it < 120; it++) {
    const a = P[rnd(P.length)], b = P[rnd(P.length)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 15) continue;
    const nx = -dy / L, ny = dx / L, c = -(nx * a[0] + ny * a[1]);
    const inl = P.filter((p) => Math.abs(nx * p[0] + ny * p[1] + c) < 1.5);
    if (!bestIn || inl.length > bestIn.length) bestIn = inl;
  }
  if (!bestIn || bestIn.length < 12) return null;
  const mx = bestIn.reduce((s, p) => s + p[0], 0) / bestIn.length, my = bestIn.reduce((s, p) => s + p[1], 0) / bestIn.length;
  let sxx = 0, sxy = 0, syy = 0; for (const p of bestIn) { const x = p[0] - mx, y = p[1] - my; sxx += x * x; sxy += x * y; syy += y * y; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), nx = -Math.sin(th), ny = Math.cos(th);
  return { nx, ny, c: -(nx * mx + ny * my) };
}
function lineCross(l1, l2) { const det = l1.nx * l2.ny - l1.ny * l2.nx; return Math.abs(det) < 1e-6 ? null : [(-l1.c * l2.ny + l2.c * l1.ny) / det, (-l2.c * l1.nx + l1.c * l2.nx) / det]; }
// 用紙の四隅を探す。d=RGBA, 戻り値は [左上,右上,右下,左下]（見つからなければ null）
function findCorners(d, w, h) {
  const n = w * h, g = grayOfRGBA(d, n), th = otsu(g), core = bigComp(g, w, h, th);
  if (!core || core.length < n * 0.06) return null; // 写真の6%以上を占める紙があること
  const sorted = core.map((p) => g[p]).sort((a, b) => a - b), med = sorted[sorted.length >> 1];
  let M = null; // 暗めの所（影）も含めて広げる。広がりすぎたら（机まで広がったら）しきい値を上げて戻す
  for (const f of [0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
    const t = Math.min(th, med * f), r = growMask(core, g, w, h, t);
    if (r.cnt <= core.length * 1.8) { M = r.m; break; }
  }
  if (!M) { M = new Uint8Array(n); for (const p of core) M[p] = 1; }
  const out = new Uint8Array(n), stk = new Int32Array(n); let sp = 0; // 外側の背景＝画像のふちとつながった「紙でない所」（紙の中の暗い穴は外側にしない）
  const push = (p) => { if (!M[p] && !out[p]) { out[p] = 1; stk[sp++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (sp) { const p = stk[--sp], x = p % w; if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (p >= w) push(p - w); if (p < n - w) push(p + w); }
  const E = []; // 紙のふち：外側の背景に接する紙の画素、または写真のふちに接した紙の画素（手の影のように色の濃い画素は除く）
  for (let p = 0; p < n; p++) {
    if (!M[p]) continue; { const i = 4 * p, mx = Math.max(d[i], d[i + 1], d[i + 2]); if (mx && (mx - Math.min(d[i], d[i + 1], d[i + 2])) / mx > 0.3) continue; }
    const x = p % w, y = (p / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || out[p - 1] || out[p + 1] || out[p - w] || out[p + w]) E.push([x, y]);
  }
  if (E.length < 40) return null;
  const K = Math.max(3, Math.floor(E.length * 0.01)), avg = (a) => [a.reduce((s, p) => s + p[0], 0) / a.length, a.reduce((s, p) => s + p[1], 0) / a.length];
  const bySum = E.slice().sort((a, b) => a[0] + a[1] - b[0] - b[1]), byDif = E.slice().sort((a, b) => (a[0] - a[1]) - (b[0] - b[1]));
  const c0 = [avg(bySum.slice(0, K)), avg(byDif.slice(-K)), avg(bySum.slice(-K)), avg(byDif.slice(0, K))]; // 左上,右上,右下,左下（仮）
  const tol = 0.1 * Math.min(w, h), sides = [[], [], [], []]; // 上,右,下,左
  for (const p of E) {
    let bi = -1, bd = tol;
    for (let i = 0; i < 4; i++) {
      const a = c0[i], b = c0[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L), dist = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L;
      if (t >= -0.02 && t <= 1.02 && dist < bd) { bd = dist; bi = i; }
    }
    if (bi >= 0) sides[bi].push(p);
  }
  const lines = sides.map((P, i) => {
    const f = fitSide(P); if (f) return f;
    const a = c0[i], b = c0[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    return { nx, ny, c: -(nx * a[0] + ny * a[1]) };
  });
  const q = [lineCross(lines[3], lines[0]), lineCross(lines[0], lines[1]), lineCross(lines[1], lines[2]), lineCross(lines[2], lines[3])];
  const ok = q.every((p) => p && p[0] > -0.15 * w && p[0] < 1.15 * w && p[1] > -0.15 * h && p[1] < 1.15 * h);
  let area = 0; if (ok) for (let i = 0; i < 4; i++) area += q[i][0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * q[i][1];
  return ok && Math.abs(area) / 2 > n * 0.06 ? q : c0;
}
function solve8(A, b) { // 8元連立一次方程式（ガウスの消去法）
  const n = 8;
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
function homography(dst, src) { // 出力座標(u,v) → 元画像座標(x,y)
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], [x, y] = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  return solve8(A, b);
}
// 透視変換：四角形 pts を W×H の長方形に引き伸ばす
function warpPixels(sd, sw, sh, pts, W, H) {
  const m = homography([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], pts), out = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const z = m[6] * u + m[7] * v + 1, x = (m[0] * u + m[1] * v + m[2]) / z, y = (m[3] * u + m[4] * v + m[5]) / z, o = (v * W + u) * 4;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255; continue; }
    const fx = x - x0, fy = y - y0, i = (y0 * sw + x0) * 4, j = i + sw * 4;
    for (let c = 0; c < 3; c++) out[o + c] = (sd[i + c] * (1 - fx) + sd[i + 4 + c] * fx) * (1 - fy) + (sd[j + c] * (1 - fx) + sd[j + 4 + c] * fx) * fy;
    out[o + 3] = 255;
  }
  return out;
}
function orderCorners(p) { // 4点を 左上・右上・右下・左下 の順に並べる
  const by = (f) => p.reduce((m, q) => (f(q) < f(m) ? q : m));
  return [by((q) => q[0] + q[1]), by((q) => q[1] - q[0]), by((q) => -(q[0] + q[1])), by((q) => q[0] - q[1])];
}
const A4 = 1.4142; // A4の縦横比（A3の見開きも同じ比）
function quadSize(pts, snap) { // 四隅から出力の大きさを決める。snap=A4の比率に合わせる（横から見て縦が縮んだ分を戻す）
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = Math.max(d(pts[0], pts[1]), d(pts[3], pts[2])), H = Math.max(d(pts[0], pts[3]), d(pts[1], pts[2]));
  const ratio = Math.max(W, H) / Math.min(W, H), ratioOk = Math.abs(ratio / A4 - 1) < 0.18;
  if (snap && ratioOk) H = H >= W ? W * A4 : W / A4; // 横幅は正確で、奥行き(縦)が縮みやすいので、縦をA4の比率に合わせる
  const k = Math.min(1, 2200 / Math.max(W, H));
  return { W: Math.round(W * k), H: Math.round(H * k), ratioOk };
}
// 写真(canvas)から用紙の四隅を探す（見つからなければ null）。座標は写真(canvas)の大きさ
function detectQuad(base) {
  const sc = Math.min(1, 400 / Math.max(base.width, base.height));
  const sm = document.createElement("canvas"); sm.width = Math.round(base.width * sc); sm.height = Math.round(base.height * sc);
  const sx = sm.getContext("2d"); sx.drawImage(base, 0, 0, sm.width, sm.height);
  let pts = findCorners(sx.getImageData(0, 0, sm.width, sm.height).data, sm.width, sm.height);
  if (!pts) return null;
  pts = pts.map((p) => [(p[0] + 0.5) * base.width / sm.width, (p[1] + 0.5) * base.height / sm.height]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  return pts.map((p) => [p[0] + (cx - p[0]) * 0.004, p[1] + (cy - p[1]) * 0.004]); // 背景が写らないよう少し内側へ
}
// 四隅 pts を、真上から見たような長方形に直したcanvasを返す
function warpQuad(base, pts, snap) {
  const z = quadSize(pts, snap), bd = base.getContext("2d").getImageData(0, 0, base.width, base.height);
  const c = document.createElement("canvas"); c.width = z.W; c.height = z.H;
  c.getContext("2d").putImageData(new ImageData(warpPixels(bd.data, base.width, base.height, pts, z.W, z.H), z.W, z.H), 0, 0);
  return { canvas: c, ratioOk: z.ratioOk };
}
function detectAndWarp(base) { const pts = detectQuad(base); return pts ? { pts, ...warpQuad(base, pts, true) } : null; }
function blobToCanvas(blob) {
  return new Promise((ok, ng) => {
    const i = new Image();
    i.onload = () => { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); URL.revokeObjectURL(i.src); ok(c); };
    i.onerror = ng; i.src = URL.createObjectURL(blob);
  });
}
// ---- 手動で「真上から見た形」に直す：四隅をドラッグして合わせる ----
async function openQuadEditor(it) {
  const S = await blobToCanvas(it.srcBlob), ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.9);z-index:1000;overflow:auto;padding:12px;color:#fff";
  const msg = document.createElement("p"); msg.style.cssText = "margin:4px 0 10px;font-size:14px;line-height:1.6;max-width:900px;margin-left:auto;margin-right:auto";
  msg.textContent = "青い丸①〜④をドラッグして、紙の四隅にぴったり合わせてください（手や影で隠れた角は、紙の縁を延長した先に）。合わせたら「真上から見た形に直す」を押します。";
  const stage = document.createElement("div"); stage.style.cssText = "position:relative;touch-action:none;max-width:900px;margin:0 auto;line-height:0";
  const cv = document.createElement("canvas"); cv.width = S.width; cv.height = S.height; cv.style.cssText = "width:100%;height:auto;display:block"; cv.getContext("2d").drawImage(S, 0, 0);
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), poly = document.createElementNS(NS, "polygon");
  svg.setAttribute("viewBox", `0 0 ${S.width} ${S.height}`); svg.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none";
  poly.setAttribute("fill", "rgba(77,163,255,.12)"); poly.setAttribute("stroke", "#4da3ff"); poly.setAttribute("stroke-width", Math.max(2, S.width / 300)); svg.appendChild(poly);
  stage.append(cv, svg);
  let pts = it.quad.map((p) => p.slice()), drag = -1;
  const handles = [0, 1, 2, 3].map((i) => {
    const h = document.createElement("div");
    h.style.cssText = "position:absolute;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:radial-gradient(circle,#fff 0 2px,rgba(77,163,255,.45) 3px);border:3px solid #fff;touch-action:none;cursor:grab;line-height:34px;text-align:center;font-size:12px;font-weight:700;color:#fff;text-shadow:0 0 3px #000";
    h.textContent = "①②③④"[i];
    h.addEventListener("pointerdown", (ev) => { drag = i; h.setPointerCapture(ev.pointerId); ev.preventDefault(); });
    h.addEventListener("pointermove", (ev) => {
      if (drag !== i) return; const r = stage.getBoundingClientRect();
      pts[i] = [Math.min(S.width, Math.max(0, (ev.clientX - r.left) / r.width * S.width)), Math.min(S.height, Math.max(0, (ev.clientY - r.top) / r.height * S.height))]; place();
    });
    h.addEventListener("pointerup", () => { drag = -1; });
    stage.appendChild(h); return h;
  });
  function place() {
    handles.forEach((h, i) => { h.style.left = pts[i][0] / S.width * 100 + "%"; h.style.top = pts[i][1] / S.height * 100 + "%"; });
    const o = orderCorners(pts); poly.setAttribute("points", o.map((p) => p.join(",")).join(" "));
  }
  place();
  const bar = document.createElement("div"); bar.style.cssText = "max-width:900px;margin:12px auto;display:flex;gap:8px;flex-wrap:wrap;align-items:center;line-height:1.4";
  const snapLab = document.createElement("label"), snapChk = document.createElement("input"); snapChk.type = "checkbox"; snapChk.checked = true; snapLab.style.cssText = "font-weight:400;margin:0;color:#fff";
  snapLab.append(snapChk, " A4の比率に合わせる（紙がA4/A3のとき、縮んだ縦を戻します）");
  const mk = (label, cls, fn) => { const b = document.createElement("button"); b.className = "btn " + cls; b.textContent = label; b.onclick = fn; return b; };
  bar.append(
    mk("真上から見た形に直す", "gold", () => {
      const q = orderCorners(pts), r = warpQuad(S, q, snapChk.checked), o = autoOrient(r.canvas);
      it.quad = q; it.base = o.base; it.tilt = o.tilt; it.canvas = o.tilt ? rotateBy(o.base, o.tilt) : o.base; it.masks = []; it.warn = "手動で四隅を合わせました（向きが違えば回転ボタンで直せます）";
      ov.remove(); render();
    }),
    mk("自動で四隅を探し直す", "sub", () => { const q = detectQuad(S); if (q) { pts = q; place(); } else alert("四隅を見つけられませんでした。手でドラッグして合わせてください。"); }),
    mk("やめる", "sub", () => ov.remove()), snapLab);
  ov.append(msg, stage, bar); document.body.appendChild(ov);
}
function rotate(c) {
  const r = document.createElement("canvas"); r.width = c.height; r.height = c.width;
  const x = r.getContext("2d"); x.translate(r.width / 2, r.height / 2); x.rotate(Math.PI / 2);
  x.drawImage(c, -c.width / 2, -c.height / 2);
  return r;
}
// ---- 向きの自動補正（文字を読まずに、用紙の縦横と「行の左端がそろっているか」で判定）----
function rot90g(g, w, h) { // グレー画像を時計回りに90°回す
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + (h - 1 - y)] = g[y * w + x];
  return { g: o, w: h, h: w };
}
function transposeg(g, w, h) { // x と y を入れ替える
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = g[y * w + x];
  return { g: o, w: h, h: w };
}
function colorMask(d, w, h) { // 色の濃い所（手の影・赤ペンなど）を 1 にする。向きや傾きの判定では文字として数えない
  const W1 = w + 1, I = new Float64Array(W1 * (h + 1)), out = new Uint8Array(w * h), R = 4;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x), mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      row += mx ? (mx - mn) / mx : 0; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      if ((I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / ((x1 - x0) * (y1 - y0)) >= 0.28) out[y * w + x] = 1;
    }
  }
  return out;
}
function inkMask(g, w, h, colorful) { // 影に強い「文字・線」の判定：まわりより暗い画素を 1 にする（colorful の所は除く）
  const R = 12, W1 = w + 1, I = new Float64Array(W1 * (h + 1)), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      const m = (I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / ((x1 - x0) * (y1 - y0)), v = g[y * w + x];
      if (v < m * 0.9 && v < m - 10 && !(colorful && colorful[y * w + x])) out[y * w + x] = 1;
    }
  }
  return out;
}
function profiles(ink, w, h) { // 行ごと・列ごとの文字量
  const r = new Float64Array(h), c = new Float64Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) { r[y]++; c[x]++; }
  return { r, c };
}
function hfOf(p) { // 文字が並んでいる強さ：ゆっくりした変化を除いた、細かい波の大きさ
  const n = p.length, k = 15, pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + p[i];
  const m = pre[n] / n || 1; let s = 0;
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - k), b = Math.min(n, i + k + 1), d = p[i] - (pre[b] - pre[a]) / (2 * k + 1); s += d * d; }
  return Math.sqrt(s / n) / m;
}
function edgeBias(ink, w, h, xa, xb) { // 正の値＝行の左端がそろっている（正位置らしい）／負＝右端がそろっている（逆さらしい）
  const cnt = new Int32Array(h), L = [], Rr = [], xw = xb - xa;
  for (let y = 0; y < h; y++) for (let x = xa; x < xb; x++) if (ink[y * w + x]) cnt[y]++;
  let y = 0;
  while (y < h) {
    if (cnt[y] <= xw * 0.01) { y++; continue; }
    let y2 = y, l = xb, r = xa;
    while (y2 < h && cnt[y2] > xw * 0.01) {
      for (let x = xa; x < xb; x++) if (ink[y2 * w + x]) { if (x < l) l = x; break; }
      for (let x = xb - 1; x >= xa; x--) if (ink[y2 * w + x]) { if (x > r) r = x; break; }
      y2++;
    }
    if (y2 - y >= 3 && r - l > xw * 0.15) { L.push(l / w); Rr.push(r / w); }
    y = y2;
  }
  if (L.length < 4) return 0;
  const sd = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
  return sd(Rr) - sd(L);
}
function orientScore(ink, w, h) { // 大きいほど「正位置らしい」＝上に文字(題名など)が多い ＋ 行の左端がそろっている（見開き(横長)は左ページだけで見る）
  const half = w > h * 1.05, { r } = profiles(ink, w, h), k = Math.floor(h / 3); let t = 0, b = 0, all = 0;
  for (let y = 0; y < h; y++) { all += r[y]; if (y < k) t += r[y]; else if (y >= h - k) b += r[y]; }
  return (all ? (t - b) / all : 0) + 2 * edgeBias(ink, w, h, Math.floor(w * 0.03), half ? Math.floor(w / 2) : Math.ceil(w * 0.97));
}
// 逆さまだと「はっきり」判断できるときだけ回す（正しいページを誤って逆さにしないことを優先）
function flipNeeded(ink, w, h) { return orientScore(Uint8Array.from(ink).reverse(), w, h) - orientScore(ink, w, h) > 0.2; }
function hasGutter(r, h) { // 長辺の中央に「文字のない帯」（見開きの綴じ目）があるか
  let m = 0; for (const v of r) m += v; m /= h; if (!m) return false;
  let low = 0, n = 0;
  for (let y = Math.floor(h * 0.42); y < Math.ceil(h * 0.58); y++) { n++; if (r[y] < m * 0.25) low++; }
  return low / n > 0.6;
}
let VERT_RATIO = 1.3, AXIS_RATIO = 1.1; // 文字の行が縦と判断する強さ／傾きの向きの判断の強さ
function suggestRotation(g, w, h, tategaki) { return suggestRotationInk(inkMask(g, w, h), w, h, tategaki); }
function suggestRotationInk(ink, w, h, tategaki) { // 時計回りに何度回せばよいか（0/90/180/270）。tategaki=縦書きの資料を含むとき true
  const { r, c } = profiles(ink, w, h);
  if (hfOf(r) * VERT_RATIO >= hfOf(c)) return flipNeeded(ink, w, h) ? 180 : 0; // 文字の行が横：0° か 180°
  if (w > h * 1.05 || (!tategaki && hasGutter(r, h)) || !tategaki) { // 行が縦：縦書き指定がなければ、横書きの紙が横向きと見なす：90° か 270°
    const q = rot90g(ink, w, h); return flipNeeded(q.g, q.w, q.h) ? 270 : 90;
  }
  const t = transposeg(ink, w, h); // それ以外＝縦書き：列の上端がそろっているかで 0° か 180°
  return edgeBias(t.g, t.w, t.h, Math.floor(t.w * 0.03), Math.ceil(t.w * 0.97)) < -0.25 ? 180 : 0; // 縦書きの上下は判断が難しいので、はっきりしたときだけ逆さにする
}
function rotateArr(g, w, h, deg, fill) { // 配列画像を反時計回りに deg 度回す（大きさは広げ、空いた所は fill で埋める）
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  const W = Math.ceil(Math.abs(w * c) + Math.abs(h * s)), H = Math.ceil(Math.abs(w * s) + Math.abs(h * c));
  const o = new Uint8Array(W * H).fill(fill);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = x - W / 2, dy = y - H / 2, sx = Math.round(dx * c - dy * s + w / 2 - 0.5), sy = Math.round(dx * s + dy * c + h / 2 - 0.5);
    if (sx >= 0 && sx < w && sy >= 0 && sy < h) o[y * W + x] = g[sy * w + sx];
  }
  return { g: o, w: W, h: H };
}
function tiltScan(ink, w, h) { // 文字の行が水平になる角度を探す（-20°〜+20°）。angle=反時計回りに回す角度、sharp=ピークの鋭さ
  const xs = [], ys = [], cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) { xs.push(x - cx); ys.push(y - cy); }
  const n = xs.length; if (n < 50) return { angle: 0, sharp: 0 };
  const R = Math.ceil(Math.hypot(w, h) / 2) + 2, bins = new Float64Array(2 * R + 1);
  const score = (deg) => {
    bins.fill(0); const t = deg * Math.PI / 180, s = Math.sin(t), c = Math.cos(t);
    for (let i = 0; i < n; i++) bins[Math.round(-xs[i] * s + ys[i] * c) + R]++;
    let q = 0; for (const v of bins) q += v * v; return q;
  };
  let best = -1, ba = 0, sum = 0, cnt = 0;
  for (let a = -20; a <= 20; a += 0.5) { const q = score(a); sum += q; cnt++; if (q > best) { best = q; ba = a; } }
  let b2 = best, a2 = ba; for (let a = ba - 0.5; a <= ba + 0.5; a += 0.1) { const q = score(a); if (q > b2) { b2 = q; a2 = a; } }
  return { angle: Math.round(a2 * 10) / 10, sharp: b2 / (sum / cnt) };
}
function analyzePage(g, w, h, tategaki, colorful) { // { tilt: 反時計回りに直す角度, deg: 時計回りに回す角度(0/90/180/270) }
  const ink = inkMask(g, w, h, colorful), H = tiltScan(ink, w, h), q = rot90g(ink, w, h), V = tiltScan(q.g, q.w, q.h);
  let tilt = V.sharp > H.sharp * AXIS_RATIO ? V.angle : H.angle; // 行が縦に並ぶ紙(横倒し)にも対応
  if (Math.abs(tilt) < 0.7) tilt = 0; // 小さな傾きは直さない
  const d = tilt ? rotateArr(ink, w, h, tilt, 0) : { g: ink, w, h }; // 傾きを直した文字の位置で向きを判定
  return { tilt, deg: suggestRotationInk(d.g, d.w, d.h, tategaki) };
}
function rotateBy(c, deg) { // 反時計回りに deg 度回す（canvasを広げ、余白は白）
  const t = deg * Math.PI / 180, cs = Math.abs(Math.cos(t)), sn = Math.abs(Math.sin(t));
  const W = Math.ceil(c.width * cs + c.height * sn), H = Math.ceil(c.width * sn + c.height * cs);
  const r = document.createElement("canvas"); r.width = W; r.height = H;
  const x = r.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
  x.translate(W / 2, H / 2); x.rotate(-t); x.drawImage(c, -c.width / 2, -c.height / 2);
  return r;
}
function autoOrient(c) {
  const sc = Math.min(1, 400 / Math.max(c.width, c.height)), s = document.createElement("canvas");
  s.width = Math.max(1, Math.round(c.width * sc)); s.height = Math.max(1, Math.round(c.height * sc));
  const x = s.getContext("2d"); x.drawImage(c, 0, 0, s.width, s.height);
  const d = x.getImageData(0, 0, s.width, s.height).data, g = new Uint8Array(s.width * s.height);
  for (let i = 0; i < g.length; i++) g[i] = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8;
  const a = analyzePage(g, s.width, s.height, tateChk.checked, colorMask(d, s.width, s.height)); let base = c;
  for (let k = 0; k < a.deg / 90; k++) base = rotate(base);
  return { base, tilt: a.tilt, deg: a.deg };
}
function applyTilt(it) { it.canvas = it.tilt ? rotateBy(it.base, it.tilt) : it.base; it.masks = []; it.warn = ""; }
function updateExport() {
  $("export").disabled = !items.length;
  $("exportZip").disabled = !items.some((it, i) => i > 0 && it.split);
  const ab = document.getElementById("autoSplit"); if (ab) ab.disabled = !items.length;
  const sb = document.getElementById("sendArchive"); if (sb) sb.disabled = !items.length;
}

function render() {
  const box = $("pages"); box.textContent = ""; let g = 0;
  items.forEach((it, idx) => {
    if (idx === 0 || it.split) g++;
    const card = document.createElement("div"); card.className = "card";
    if (it.split) card.style.borderLeftColor = "#d97706";
    const title = document.createElement("div"); title.className = "muted";
    title.textContent = "P." + (idx + 1) + "（資料" + g + "）" + (it.label ? "　判定：" + it.label : it.ocrText ? "　（読めた文字：" + it.ocrText.slice(0, 24) + "…）" : "") + (it.warn ? "　⚠ " + it.warn : "");
    let nameBox = null;
    if (idx === 0 || it.split) { // 資料の先頭ページには名前欄
      nameBox = document.createElement("input"); nameBox.type = "text"; nameBox.value = it.name || "";
      nameBox.placeholder = `資料${g}の名前（例：数学AⅠ　2025年度）`; nameBox.oninput = () => { it.name = nameBox.value; it.auto = false; };
    }
    const stage = document.createElement("div"); stage.className = "stage"; stage.appendChild(it.canvas);
    it.masks.forEach((m, mi) => {
      const d = document.createElement("div"); d.className = "mask";
      d.style.cssText = `left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%`;
      d.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); it.masks.splice(mi, 1); render(); });
      stage.appendChild(d);
    });
    let start = null, draft = null;
    const pt = (ev) => { const r = stage.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }; };
    stage.addEventListener("pointerdown", (ev) => {
      stage.setPointerCapture(ev.pointerId); start = pt(ev);
      draft = document.createElement("div"); draft.className = "draft"; stage.appendChild(draft);
    });
    stage.addEventListener("pointermove", (ev) => {
      if (!start) return; const c = pt(ev);
      draft.style.cssText = `left:${Math.min(start.x, c.x) * 100}%;top:${Math.min(start.y, c.y) * 100}%;width:${Math.abs(c.x - start.x) * 100}%;height:${Math.abs(c.y - start.y) * 100}%`;
    });
    stage.addEventListener("pointerup", (ev) => {
      if (!start) return; const c = pt(ev);
      const m = { x: Math.min(start.x, c.x), y: Math.min(start.y, c.y), w: Math.abs(c.x - start.x), h: Math.abs(c.y - start.y) };
      start = null; draft.remove();
      if (m.w > 0.02 && m.h > 0.01) { it.masks.push(m); render(); }
    });
    const row = document.createElement("div"); row.className = "row";
    const btn = (label, fn, disabled) => {
      const b = document.createElement("button"); b.className = "btn sub"; b.textContent = label; b.disabled = !!disabled; b.onclick = fn; return b;
    };
    const mkRot = (label, k) => btn(label, () => { for (let i = 0; i < k; i++) it.base = rotate(it.base); applyTilt(it); render(); });
    const tiltRow = document.createElement("div"); tiltRow.style.cssText = "margin:6px 0;line-height:2";
    const tv = document.createElement("span"), sl = document.createElement("input");
    sl.type = "range"; sl.min = -20; sl.max = 20; sl.step = 0.5; sl.value = it.tilt; sl.style.width = "55%"; tv.textContent = Number(it.tilt).toFixed(1) + "°";
    sl.oninput = () => { tv.textContent = Number(sl.value).toFixed(1) + "°"; };
    sl.onchange = () => { it.tilt = Number(sl.value); applyTilt(it); render(); };
    const rst = document.createElement("button"); rst.className = "btn sub"; rst.textContent = "傾きを0に戻す"; rst.style.cssText = "padding:4px 10px;font-size:13px;margin-left:6px";
    rst.disabled = !it.tilt; rst.onclick = () => { it.tilt = 0; applyTilt(it); render(); };
    tiltRow.append("傾き調整 ", sl, " ", tv, rst);
    if (it.srcBlob) row.append(btn("📐 真上から見た形に直す（手動）", () => openQuadEditor(it)));
    row.append(mkRot("↺ 90°", 3), mkRot("↻ 90°", 1), mkRot("180°", 2));
    row.append(btn("黒塗りを全ページにコピー", () => { items.forEach((o) => { if (o !== it) o.masks = it.masks.map((m) => ({ ...m })); }); render(); }, !it.masks.length || items.length < 2));
    if (idx > 0) row.append(btn(it.split ? "✂ 分割中（タップで結合）" : "✂ ここから別の資料", () => { it.split = !it.split; render(); }));
    row.append(btn("削除", () => { items.splice(idx, 1); render(); }));
    card.append(title); if (nameBox) card.append(nameBox); card.append(stage, tiltRow, row); box.appendChild(card);
  });
  updateExport();
}

const tateLabel = document.createElement("label"); tateLabel.style.cssText = "display:block;font-weight:400;margin:8px 0";
const tateChk = document.createElement("input"); tateChk.type = "checkbox";
tateLabel.append(tateChk, " 縦書きの資料（国語など）を含む（向きの自動判定が縦書きにも対応します）");
$("files").before(tateLabel);
$("files").onchange = async (e) => {
  const list = [...e.target.files], t0 = performance.now();
  for (let i = 0; i < list.length; i++) {
    const f = list[i], avg = i ? (performance.now() - t0) / 1000 / i : 0;
    $("status").textContent = `処理中 ${i + 1}/${list.length}枚目` + (avg ? `（あと約${Math.ceil(avg * (list.length - i))}秒）` : "");
    await new Promise((r) => setTimeout(r));
    const base = toCanvas(await loadImg(f), 2400);
    const found = detectAndWarp(base), wc = found && found.canvas, o = autoOrient(wc || base), notes = [];
    if (!wc) notes.push("四隅を検出できませんでした（元画像のまま。📐手動で直せます）");
    else if (!found.ratioOk) notes.push("用紙の形が少し変です。遠近の補正が不十分かもしれません（📐手動で直せます）");
    if (o.deg) notes.push(`向きを自動で${o.deg}°回しました（違えば回転ボタンで直してください）`);
    if (o.tilt) notes.push(`傾きを自動で${Math.abs(o.tilt).toFixed(1)}°直しました（違えば傾き調整で直せます）`);
    const srcBlob = await new Promise((r) => base.toBlob(r, "image/jpeg", 0.92)); // 手動で直すときのために元の写真を残す
    const quad = found ? found.pts : [[0, 0], [base.width, 0], [base.width, base.height], [0, base.height]];
    items.push({ base: o.base, tilt: o.tilt, canvas: o.tilt ? rotateBy(o.base, o.tilt) : o.base, masks: [], split: false, name: "", label: "", srcBlob, quad, warn: notes.join(" / ") });
    render();
  }
  $("status").textContent = items.length + "枚 読み込み完了。必要なら氏名欄などを黒塗り（任意）、別の資料の先頭ページで「✂ ここから別の資料」を押してください。";
  e.target.value = "";
};

async function buildPdf(list) {
  const doc = await PDFLib.PDFDocument.create();
  for (const it of list) {
    const c = document.createElement("canvas"); c.width = it.canvas.width; c.height = it.canvas.height;
    const x = c.getContext("2d"); x.drawImage(it.canvas, 0, 0); x.fillStyle = "#000";
    it.masks.forEach((m) => x.fillRect(m.x * c.width, m.y * c.height, m.w * c.width, m.h * c.height)); // 黒塗りを画像に焼き込む
    const img = await doc.embedJpg(await (await fetch(c.toDataURL("image/jpeg", 0.92))).arrayBuffer());
    const land = c.width > c.height, W = land ? 841.89 : 595.28, H = land ? 595.28 : 841.89; // 横長(見開き)は横向きのページに
    const s = Math.min(W / c.width, H / c.height), p = doc.addPage([W, H]);
    p.drawImage(img, { x: (W - c.width * s) / 2, y: (H - c.height * s) / 2, width: c.width * s, height: c.height * s });
  }
  return doc.save();
}
function download(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
}
$("export").onclick = async () => download(new Blob([await buildPdf(items)], { type: "application/pdf" }), "過去問_スキャン.pdf");
$("exportZip").onclick = async () => {
  const groups = []; items.forEach((it, i) => { if (i === 0 || it.split) groups.push([]); groups[groups.length - 1].push(it); });
  const zip = new JSZip();
  for (let i = 0; i < groups.length; i++) {
    const nm = (groups[i][0].name || "").trim().replace(/[\\/:*?"<>|]/g, "_") || "資料";
    zip.file(String(i + 1).padStart(2, "0") + "_" + nm + ".pdf", await buildPdf(groups[i]));
  }
  download(await zip.generateAsync({ type: "blob" }), "過去問_分割.zip");
};

// ---- 科目の自動判定と分割（OCR：Tesseract.js）----
// 各ページの上の部分（題名や科目名の欄）を文字として読み、「科目名」を取り出す。科目名が変わるところで資料を分ける。
// 題名のないページ（続きのページ）は、前のページの科目を引き継ぐ。
function applySplit(infos) { // infos[i] = { subject, year }（読めなければ空）。科目か年度が変わるところで資料を分け、名前を「科目　年度」にする
  const groups = groupPages(infos, null); let found = 0;
  items.forEach((it, i) => { it.split = false; it.label = infos[i].subject || ""; it.year = infos[i].year || null; if (it.label) found++; });
  groups.forEach((g, gi) => {
    const first = items[g.from]; if (gi > 0) first.split = true;
    if (!first.name || first.auto) { first.name = examName(g.subject, g.year); first.auto = true; } // 自分で入力した名前は残す
  });
  return found;
}
function loadScript(src) {
  return new Promise((ok, ng) => { const t = document.createElement("script"); t.src = src; t.onload = ok; t.onerror = () => ng(new Error("読み込めませんでした：" + src)); document.head.appendChild(t); });
}
function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, ng) => setTimeout(() => ng(new Error(msg)), ms))]); }
async function getTesseract() { // OCRの部品（Tesseract.js）を読み込む。1つ目が失敗したら別の場所から
  if (window.Tesseract) return window.Tesseract;
  let err;
  for (const u of ["https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js", "https://unpkg.com/tesseract.js@5.1.1/dist/tesseract.min.js"]) {
    try { await loadScript(u); if (window.Tesseract) return window.Tesseract; } catch (e) { err = e; }
  }
  throw err || new Error("Tesseract.jsを読み込めませんでした");
}
async function makeWorker(st) { // 日本語の読み取りエンジンを用意する（言語データは別の場所でも試す）
  const T = await getTesseract(); let err;
  for (const opt of [{}, { langPath: "https://tessdata.projectnaptha.com/4.0.0_fast" }]) {
    try {
      return await T.createWorker("jpn", 1, { ...opt, logger: (m) => { if (m && m.status) st.textContent = "OCRを準備中：" + m.status + (m.progress != null ? " " + Math.round(m.progress * 100) + "%" : ""); } });
    } catch (e) { err = e; }
  }
  throw err;
}
function prepHeader(c) { // ページの上の30%を、文字が読み取りやすい白と黒のはっきりした画像にする
  const hh = Math.max(1, Math.round(c.height * 0.3)), sc = Math.min(2, 2000 / c.width), W = Math.max(1, Math.round(c.width * sc)), H = Math.max(1, Math.round(hh * sc));
  const s = document.createElement("canvas"); s.width = W; s.height = H;
  const x = s.getContext("2d"); x.drawImage(c, 0, 0, c.width, hh, 0, 0, W, H);
  const im = x.getImageData(0, 0, W, H), d = im.data, hist = new Array(256).fill(0);
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; d[i] = g; hist[g]++; }
  const tot = W * H; let lo = 0, hi = 0, a = 0;
  while (lo < 255 && (a += hist[lo]) < tot * 0.02) lo++; a = 0; while (hi < 255 && (a += hist[hi]) < tot * 0.5) hi++; // 暗い2%〜中央値（紙の明るさ）を0〜255に伸ばす
  const k = 255 / Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * k)); d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  x.putImageData(im, 0, 0); return s;
}
async function autoSplit() {
  if (!items.length) return;
  const st = $("status"); let worker = null, stage = "OCRの準備（部品と日本語データの読み込み）";
  try {
    st.textContent = "OCR（文字読み取り）を準備中…初回は日本語データの読み込みで時間がかかります";
    worker = await withTimeout(makeWorker(st), 180000, "OCRの準備に時間がかかりすぎました（ネット接続を確認してください）");
    stage = "文字の読み取り";
    const labels = [], t0 = performance.now();
    for (let i = 0; i < items.length; i++) {
      const avg = i ? (performance.now() - t0) / 1000 / i : 0;
      st.textContent = `科目を判定中 ${i + 1}/${items.length}枚目` + (avg ? `（あと約${Math.ceil(avg * (items.length - i))}秒）` : "");
      const text = (await worker.recognize(prepHeader(items[i].canvas))).data.text || "";
      items[i].ocrText = text.replace(/[\s\u3000]+/g, "").slice(0, 60); // 何を読み取ったか（確認用）
      labels.push(headerInfo(text));
    }
    const found = applySplit(labels), n = items.filter((it, i) => i === 0 || it.split).length;
    st.textContent = found
      ? `${found}ページで科目名を読み取り、${n}個の資料に分けました。違うところは「✂」で直してください（題名のないページは前のページと同じ資料にしています）。`
      : `文字は読めましたが、科目名を見つけられませんでした。1ページ目で読めた文字：「${items[0].ocrText || "（なし）"}」。この文字を教えてもらえれば直せます。「✂」で手動で分けることもできます。`;
    render();
  } catch (e) {
    st.textContent = `科目の自動判定に失敗しました（${stage}で止まりました）：${e && e.message ? e.message : e}　このメッセージを教えてもらえれば原因を直せます。`;
  } finally { if (worker) { try { await worker.terminate(); } catch (e) {} } }
}
const autoBtn = document.createElement("button"); autoBtn.className = "btn"; autoBtn.id = "autoSplit";
autoBtn.textContent = "🔍 科目を自動判定して分割（OCR）"; autoBtn.disabled = true; autoBtn.onclick = autoSplit;
$("exportZip").after(autoBtn);
// 各資料を「公開前」に保存する。名前は「科目　年度」の形（例：数学AⅠ　2025年度）。公開は管理ページで、許可を記録してから行う。
async function sendToArchive() {
  if (!items.length) return; const st = $("status");
  try {
    const info = await Store.init();
    if (Store.mode === "cloud" && !(info.user && info.user.admin)) { st.textContent = "先に「管理」ページでログインしてください（管理者だけが送れます）。"; return; }
    const groups = []; items.forEach((it, i) => { if (i === 0 || it.split) groups.push([]); groups[groups.length - 1].push(it); });
    let n = 0; const skipped = [];
    for (const g of groups) {
      const name = (g[0].name || "").trim(), m = name.match(/^(.+?)[\s\u3000]+(\d{4})年度$/);
      const subject = m ? (matchSubject(m[1]) || m[1]) : (g[0].label || ""), year = m ? +m[2] : (g[0].year || null);
      if (!subject || !year) { skipped.push(name || "（名前なし）"); continue; }
      st.textContent = `公開前に保存中 ${n + 1}/${groups.length}…`;
      await Store.saveDraft({ subject, year, pages: g.length, blob: new Blob([await buildPdf(g)], { type: "application/pdf" }) });
      n++;
    }
    st.innerHTML = ""; st.append(`${n}件を公開前に保存しました。許可を記録して公開するには `); const a = document.createElement("a"); a.href = "admin.html"; a.textContent = "管理ページ"; st.append(a, " を開いてください。");
    if (skipped.length) st.append(`（科目と年度が決まらず送れなかった資料：${skipped.join("、")}。名前欄を「科目　2025年度」の形にして、もう一度押してください）`);
  } catch (e) { st.textContent = "送信に失敗しました：" + (e && e.message ? e.message : e); }
}
const sendBtn = document.createElement("button"); sendBtn.className = "btn gold"; sendBtn.id = "sendArchive";
sendBtn.textContent = "📤 ARCHIEVEへ送る（公開前に保存）"; sendBtn.disabled = true; sendBtn.onclick = sendToArchive;
autoBtn.after(sendBtn);
