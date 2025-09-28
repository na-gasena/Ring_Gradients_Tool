// p5.js で「自由配置できる放射グラデ（波紋）ツール」最適化版
// 操作:
//  - キャンバスをクリック: 新規リング追加
//  - ドラッグ: 楕円サイズ調整（Illustrator風）
//  - リングをクリック: 選択、ドラッグで移動
//  - Delete/Backspace: 選択リング削除
//  - [Export PNG] で保存
//  - [Preview Mode] でリアルタイム更新制御
//  - スライダーで各パラメータ調整

let rings = [];
let sel = -1;
let ui = {};
let isDraggingNew = false;
let dragStart = {x: 0, y: 0};
let previewMode = true;
let needsRedraw = true;
let previewScale = 0.5; // プレビュー時の内部解像度（0.3〜1.0）
let dragMode = 'none'; // 'none' | 'new' | 'move'
let cachedBuf = null;  // ドラッグ中の背景合成バッファ
let cnv;               // キャンバス要素
let pointerDownOnCanvas = false;
let showPoints = true; // すべてのポイント表示切替

function setup() {
  pixelDensity(1);
  cnv = createCanvas(10, 10); cnv.parent(document.body); // 一旦作成し、後でリサイズ
  noLoop();

  // UIルート（固定表示）
  ui.root = createDiv().style("position","fixed").style("top","0").style("left","0").style("right","0")
    .style("background","#ffffff").style("padding","6px 8px").style("z-index","10").style("line-height","1.2");

  // --- UI ---
  ui.title = createDiv("Ring Gradients Tool").style("font-weight","bold");
  ui.k = makeSlider("間隔 k", 0.005, 0.25, 0.08, 0.001);
  ui.phase = makeSlider("位相 phase", 0, TWO_PI, 0, 0.001);
  ui.decay = makeSlider("減衰 decay", 0, 0.01, 0.0006, 0.0001);
  ui.amp = makeSlider("振幅 amp", -1, 1, 0.8, 0.01);
  ui.contrast = makeSlider("コントラスト", 0, 2, 1.0, 0.01);
  ui.opacity = makeSlider("不透明度", 0, 1, 1, 0.01);
  ui.size = makeSlider("基本サイズ", 10, 300, 100, 1);
  ui.feather = makeSlider("サイズフェザー", 0, 1, 0.25, 0.01);
  ui.points = createCheckbox("Points", true).changed(()=>{
    showPoints = ui.points.checked();
    needsRedraw = true; redraw();
  });

  ui.blend = createSelect();
  ui.blend.option("add"); ui.blend.option("max"); ui.blend.option("mul");
  ui.blend.selected("add");
  createSpan("  ← Blend").style("margin","0 8px");
  ui.blend.changed(()=>{ applyUIToSelected(); redraw(); });

  ui.previewBtn = createButton("Preview: ON").mousePressed(()=>{
    previewMode = !previewMode;
    ui.previewBtn.html(previewMode ? "Preview: ON" : "Preview: OFF");
    needsRedraw = true;
    redraw();
  });

  ui.deleteSelBtn = createButton("Delete Selected").mousePressed(()=>{
    if (sel>=0){
      rings.splice(sel,1);
      sel = -1;
      dragMode = 'none';
      cachedBuf = null;
      updateSelectionUIState();
      needsRedraw = true; redraw();
    }
  });

  ui.exportBtn = createButton("Export PNG").mousePressed(exportImage);
  ui.clearBtn = createButton("Clear").mousePressed(()=>{
    rings = []; sel = -1; needsRedraw = true; redraw();
    updateSelectionUIState();
  });
  
  layoutUI();
  resizeCanvasToWindow();
  // キャンバスにのみマウスイベントをバインド
  cnv.mousePressed(()=>{ pointerDownOnCanvas = true; onCanvasPressed(); });
  cnv.mouseReleased(()=>{ onCanvasReleased(); pointerDownOnCanvas = false; });
  updateSelectionUIState();
}

function layoutUI(){
  // 簡易レイアウト（UIルートにまとめる）
  const els = [ui.title, ui.k.wrap, ui.phase.wrap, ui.decay.wrap,
               ui.amp.wrap, ui.contrast.wrap, ui.opacity.wrap, ui.size.wrap,
               ui.feather.wrap, ui.points, ui.blend, ui.previewBtn, ui.deleteSelBtn, ui.exportBtn, ui.clearBtn];
  for (let el of els){
    el.parent(ui.root);
    el.style("display","inline-block").style("margin","6px 10px");
  }
  // UI内のクリックはキャンバス処理へ伝播させない
  ui.root.mousePressed((e)=>{ if (e && e.stopPropagation) e.stopPropagation(); });
  ui.root.mouseReleased((e)=>{ if (e && e.stopPropagation) e.stopPropagation(); });
}

function updateSelectionUIState(){
  if (ui.deleteSelBtn){
    if (sel<0) ui.deleteSelBtn.attribute('disabled', true); else ui.deleteSelBtn.removeAttribute('disabled');
  }
}

function getUiHeight(){
  return ui.root?.elt?.offsetHeight || 0;
}

function resizeCanvasToWindow(){
  const uiH = getUiHeight();
  const w = windowWidth;
  const h = max(200, windowHeight - uiH);
  resizeCanvas(w, h);
  // クリック・ドラッグの座標は2D基準なので、描画モードを2Dに統一
  drawingContext.imageSmoothingEnabled = true;
  needsRedraw = true;
  redraw();
}

function windowResized(){
  resizeCanvasToWindow();
}

function makeSlider(label, min, max, val, step){
  const wrap = createDiv();
  const lab = createSpan(label+" ");
  const s = createSlider(min, max, val, step);
  const read = createSpan(val.toFixed(3));
  const onInput = ()=>{
    read.html((+s.value()).toFixed(3));
    if (sel>=0) applyUIToSelected();
    redraw();
  };
  s.input(onInput);
  wrap.child(lab); wrap.child(s); wrap.child(read);
  return { slider:s, wrap:wrap, read:read };
}

function onCanvasPressed(){
  if (mouseX<0||mouseX>=width||mouseY<0||mouseY>=height) return;
  const idx = findHit(mouseX, mouseY);
  if (idx>=0){ 
    sel = idx;
    isDraggingNew = false;
    dragMode = 'move';
    cachedBuf = null;
    updateSelectionUIState();
    // 選択したリングの値をUIへ反映
    syncSelectedToUI();
  } else {
    // Illustrator風の楕円ドラッグ開始
    isDraggingNew = true;
    dragStart.x = mouseX;
    dragStart.y = mouseY;
    // 仮のリング作成（サイズは後で調整）
    rings.push(new Ring(mouseX, mouseY, 10));
    sel = rings.length-1;
    applyUIToSelected(true);
    dragMode = 'new';
    cachedBuf = null;
  }
  needsRedraw = true;
  if(previewMode) redraw();
}

function mouseDragged(){
  if (!pointerDownOnCanvas) return;
  if (isDraggingNew && sel>=0){
    // 楕円サイズをドラッグ距離で決定
    const d = dist(dragStart.x, dragStart.y, mouseX, mouseY);
    rings[sel].baseSize = max(10, d);
    if(previewMode) redraw();
  } else if (sel>=0){
    // 既存リングの移動
    rings[sel].x = constrain(mouseX,0,width-1);
    rings[sel].y = constrain(mouseY,0,height-1);
    if(previewMode) redraw();
  }
}

function onCanvasReleased(){
  if (isDraggingNew && sel>=0){
    // 楕円ドラッグ完了
    const d = dist(dragStart.x, dragStart.y, mouseX, mouseY);
    rings[sel].baseSize = max(10, d);
    isDraggingNew = false;
  }
  dragMode = 'none';
  cachedBuf = null;
  needsRedraw = true;
  redraw();
  updateSelectionUIState();
}

function keyPressed(){
  if ((keyCode===DELETE || keyCode===BACKSPACE) && sel>=0){
    rings.splice(sel,1); sel=-1; 
    needsRedraw = true;
    redraw();
    updateSelectionUIState();
  }
}

// 選択中リング → UIへ反映
function syncSelectedToUI(){
  if (sel<0) return;
  const r = rings[sel];
  ui.k.slider.value(r.k); ui.k.read.html(r.k.toFixed(3));
  ui.phase.slider.value(r.phase); ui.phase.read.html(r.phase.toFixed(3));
  ui.decay.slider.value(r.decay); ui.decay.read.html(r.decay.toFixed(4));
  ui.amp.slider.value(r.amp); ui.amp.read.html(r.amp.toFixed(2));
  ui.contrast.slider.value(r.contrast); ui.contrast.read.html(r.contrast.toFixed(2));
  ui.opacity.slider.value(r.opacity); ui.opacity.read.html(r.opacity.toFixed(2));
  ui.size.slider.value(r.baseSize); ui.size.read.html(r.baseSize.toFixed(0));
  ui.feather.slider.value(r.feather); ui.feather.read.html(r.feather.toFixed(2));
  ui.blend.value(r.blend);
}

function applyUIToSelected(init=false){
  if (sel<0) return;
  const r = rings[sel];
  console.log("applyUIToSelected called, sel=", sel, "init=", init);
  // UI変更時はキャッシュをクリアして強制再合成
  cachedBuf = null;
  if (init){
    // 新規にUI値を流し込む
    r.k = +ui.k.slider.value();
    r.phase = +ui.phase.slider.value();
    r.decay = +ui.decay.slider.value();
    r.amp = +ui.amp.slider.value();
    r.contrast = +ui.contrast.slider.value();
    r.opacity = +ui.opacity.slider.value();
    r.baseSize = +ui.size.slider.value();
    r.feather = +ui.feather.slider.value();
    r.blend = ui.blend.value();
  } else {
    // 選択リングをUIから更新
    r.k = +ui.k.slider.value();
    r.phase = +ui.phase.slider.value();
    r.decay = +ui.decay.slider.value();
    r.amp = +ui.amp.slider.value();
    r.contrast = +ui.contrast.slider.value();
    r.opacity = +ui.opacity.slider.value();
    r.baseSize = +ui.size.slider.value();
    r.feather = +ui.feather.slider.value();
    r.blend = ui.blend.value();
  }
  needsRedraw = true;
  console.log("applyUIToSelected finished, forcing redraw");
  redraw();
}

function draw(){
  console.log("draw() called, needsRedraw=", needsRedraw, "previewMode=", previewMode, "dragMode=", dragMode);
  // ドラッグ中は高速プレビュー経路（背景はキャッシュ + 対象リングは簡易描画）
  if (dragMode !== 'none' && sel>=0){
    const scale = previewMode ? previewScale : 1.0;
    if (!cachedBuf){
      const others = rings.filter((_,i)=> i!==sel);
      cachedBuf = compose(width, height, others, scale);
    }
    image(cachedBuf, 0, 0, width, height);
    // 対象リングのプレビュー描画
    rings[sel].drawOptimized();
    // ポイント表示（全体）
    if (showPoints){
      stroke(0); fill(255); strokeWeight(1);
      for (let i=0;i<rings.length;i++){
        const r = rings[i];
        circle(r.x, r.y, 6);
      }
    }
    // 選択マーク
    stroke(255,255,0); strokeWeight(1); noFill();
    const d = dist(dragStart.x, dragStart.y, mouseX, mouseY);
    circle(rings[sel].x, rings[sel].y, max(2,d*2));
    return;
  }

  // UI操作時は強制的に描画更新
  if (!needsRedraw && previewMode && dragMode === 'none') return;

  // 合成描画（プレビューは縮小解像度）
  const scale = previewMode ? previewScale : 1.0;
  const buf = compose(width, height, rings, scale);
  image(buf, 0, 0, width, height);

  // ポイント表示（全体）
  if (showPoints){
    stroke(0); fill(255); strokeWeight(1);
    for (let i=0;i<rings.length;i++){
      const r = rings[i];
      circle(r.x, r.y, 6);
    }
  }
  // 選択表示
  if (sel>=0){
    stroke(255,0,0); strokeWeight(2); noFill();
    circle(rings[sel].x, rings[sel].y, 18);
    circle(rings[sel].x, rings[sel].y, 4);
  }
  
  console.log("draw() finished");
  needsRedraw = false;
}

class Ring{
  constructor(x, y, size=100){
    this.x=x; this.y=y;
    this.k=0.08;        // 間隔（大きいほど密）
    this.phase=0.0;     // 位相
    this.decay=0.0006;  // 距離に対する指数減衰
    this.amp=0.8;       // 振幅（-1..1）
    this.contrast=1.0;  // コントラスト倍率
    this.opacity=1.0;   // 0..1
    this.blend="add";   // add / max / mul
    this.baseSize=size; // 基本サイズ（楕円ツール用）
    this.feather=0.25;  // どの程度外側へフェードさせるか（0..1）
  }
  
  // 最適化された描画（p5.js組み込み関数活用）
  drawOptimized(){
    push();
    blendMode(this.getBlendMode());
    
    // 複数の同心円を描画してリング効果を作成
    const maxRings = Math.floor(this.baseSize / (1/this.k));
    const alpha = this.opacity * 255;
    
    for(let i = 0; i < maxRings; i++){
      const r = i / this.k;
      if(r > this.baseSize * 2) break;
      
      // 距離による減衰
      const falloff = Math.exp(-this.decay * r);
      if(falloff < 0.01) break;
      
      // サイン波による明度計算
      let brightness = 0.5 + 0.5 * Math.sin(this.k * r + this.phase);
      brightness = (brightness - 0.5) * this.contrast + 0.5;
      brightness = constrain(brightness * this.amp * falloff, 0, 1);
      
      const gray = brightness * 255;
      fill(gray, gray, gray, alpha * falloff);
      noStroke();
      circle(this.x, this.y, r * 2);
    }
    pop();
  }
  
  getBlendMode(){
    switch(this.blend){
      case "add": return ADD;
      case "mul": return MULTIPLY;
      case "max": return LIGHTEST;
      default: return BLEND;
    }
  }
  
  // レガシー関数（エクスポート時のフォールバック用）
  sample(px, py){
    const r = dist(px, py, this.x, this.y);
    let s = 0.5 + 0.5 * Math.sin(this.k * r + this.phase);
    s = (s - 0.5) * this.contrast + 0.5;
    // サイズ境界で引き締め（baseSizeを超えたら急減）
    const featherPx = max(1, this.baseSize * this.feather);
    const edge = this.baseSize;
    const over = max(0, r - edge);
    const sizeMask = Math.exp(-(over*over) / (2 * featherPx * featherPx));
    const fall = Math.exp(-this.decay * r) * sizeMask;
    return ((s - 0.5) * 2) * this.amp * fall * this.opacity;
  }
}

// 高品質な波紋合成（scale<1で高速プレビュー）
function compose(w, h, rings, scale=1){
  console.log("compose() called with", rings.length, "rings, scale=", scale);
  if (rings.length > 0 && sel >= 0 && sel < rings.length) {
    console.log("Selected ring params:", rings[sel].k, rings[sel].phase, rings[sel].amp);
  }
  const sw = max(1, Math.floor(w * scale));
  const sh = max(1, Math.floor(h * scale));
  const g = createGraphics(sw, sh);
  g.pixelDensity(1);
  g.loadPixels();
  for (let y=0; y<sh; y++){
    for (let x=0; x<sw; x++){
      // 実座標に変換
      const wx = x * (w / sw);
      const wy = y * (h / sh);
      let v = 0.5;
      let add = 0, mul = 1, mx = 0.5;
      for (const r of rings){
        const s = r.sample(wx, wy);
        add += s*0.5;
        mul *= (0.5 + s*0.5);
        mx  = max(mx, 0.5 + s*0.5);
      }
      const mode = ui.blend?.value?.() ?? "add";
      if (mode==="add") v = constrain(0.5 + add, 0, 1);
      else if (mode==="mul") v = constrain(mul, 0, 1);
      else if (mode==="max") v = constrain(mx, 0, 1);

      const g8 = (v*255)|0;
      const i = (y*sw + x)*4;
      g.pixels[i]=g8; g.pixels[i+1]=g8; g.pixels[i+2]=g8; g.pixels[i+3]=255;
    }
  }
  g.updatePixels();
  return g;
}

// 高速描画関数（リアルタイム用）
function drawRings(){
  for (const ring of rings){
    ring.drawOptimized();
  }
}

// エクスポート用の高品質レンダリング
function exportImage(){
  console.log("高品質エクスポートを開始...");
  const exportCanvas = createGraphics(width, height);
  exportCanvas.pixelDensity(1);
  exportCanvas.loadPixels();
  
  // ピクセル単位の精密計算（エクスポート時のみ）
  for (let y = 0; y < height; y++){
    for (let x = 0; x < width; x++){
      let v = 0.5; // ベース
      let add = 0, mul = 1, mx = 0.5;
      
      for (const r of rings){
        const s = r.sample(x, y);
        add += s * 0.5;
        mul *= (0.5 + s * 0.5);
        mx = max(mx, 0.5 + s * 0.5);
      }
      
      const mode = ui.blend?.value?.() ?? "add";
      if (mode === "add") v = constrain(0.5 + add, 0, 1);
      else if (mode === "mul") v = constrain(mul, 0, 1);
      else if (mode === "max") v = constrain(mx, 0, 1);
      
      const g8 = (v * 255) | 0;
      const i = (y * width + x) * 4;
      exportCanvas.pixels[i] = g8;
      exportCanvas.pixels[i + 1] = g8;
      exportCanvas.pixels[i + 2] = g8;
      exportCanvas.pixels[i + 3] = 255;
    }
    
    // 進捗表示
    if (y % 100 === 0) {
      console.log(`エクスポート進捗: ${((y/height)*100).toFixed(1)}%`);
    }
  }
  
  exportCanvas.updatePixels();
  saveCanvas(exportCanvas, "rings_optimized", "png");
  console.log("エクスポート完了！");
}

function findHit(x,y){
  let best=-1, bd=20; // 20px以内
  for (let i=rings.length-1;i>=0;i--){
    const d = dist(x,y,rings[i].x, rings[i].y);
    if (d<bd){ best=i; bd=d; }
  }
  return best;
}
