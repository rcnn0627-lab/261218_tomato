(function () {
  const { prepareWorkingImage, analyzeFull, sampleFruitCircle } = window.TomatoAnalyzer;

  const DEFAULT_PARAMS = {
    strength: 70,
    fruitA: 142,
    fruitS: 65,
    fruitMinArea: 80,
    leafA: 118,
    leafB: 135,
  };

  const state = {
    items: [], // { id, file, filename, label, dateStr, working, analysis, params, selectedFruitId }
    activeId: null,
    mode: "select", // 'select' | 'add' | 'delete'
    dragState: null, // { type: 'move' | 'resize' | 'create', fruitId, startX, startY, origCx, origCy, origR }
  };

  // DOM
  const fileInput = document.getElementById("fileInput");
  const dropZone = document.getElementById("dropZone");
  const photoList = document.getElementById("photoList");
  const photoCount = document.getElementById("photoCount");
  const btnAnalyzeAll = document.getElementById("btnAnalyzeAll");
  const btnExportCsv = document.getElementById("btnExportCsv");
  const btnExportImg = document.getElementById("btnExportImg");
  const btnReanalyze = document.getElementById("btnReanalyze");
  const btnResetParams = document.getElementById("btnResetParams");

  const labelPanel = document.getElementById("labelPanel");
  const labelCanvas = document.getElementById("labelCanvas");
  const caseCanvas = document.getElementById("caseCanvas");
  const inputLabel = document.getElementById("inputLabel");
  const inputDate = document.getElementById("inputDate");
  const computedSaveName = document.getElementById("computedSaveName");

  const mainCanvas = document.getElementById("mainCanvas");
  const emptyState = document.getElementById("emptyState");
  const statusText = document.getElementById("statusText");
  const selectedFruitInfo = document.getElementById("selectedFruitInfo");

  const chkCorrected = document.getElementById("chkCorrected");
  const chkLeafMask = document.getElementById("chkLeafMask");
  const chkFruits = document.getElementById("chkFruits");
  const chkBoxes = document.getElementById("chkBoxes");

  const paramInputs = {
    strength: document.getElementById("paramStrength"),
    fruitA: document.getElementById("paramFruitA"),
    fruitS: document.getElementById("paramFruitS"),
    fruitMinArea: document.getElementById("paramFruitMinArea"),
    leafA: document.getElementById("paramLeafA"),
    leafB: document.getElementById("paramLeafB"),
  };

  const paramVals = {
    strength: document.getElementById("valStrength"),
    fruitA: document.getElementById("valFruitA"),
    fruitS: document.getElementById("valFruitS"),
    fruitMinArea: document.getElementById("valFruitMinArea"),
    leafA: document.getElementById("valLeafA"),
    leafB: document.getElementById("valLeafB"),
  };

  function getActiveItem() {
    return state.items.find((it) => it.id === state.activeId) || null;
  }

  function extractDateFromFilename(name) {
    const prefix = name.slice(0, 8);
    if (/^\d{8}$/.test(prefix)) return prefix;
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}${m}${d}`;
  }

  function computeSaveNames() {
    const used = {};
    for (const it of state.items) {
      const safe = (it.label || "라벨없음").replace(/[\\/*?:"<>|]/g, "").trim().replace(/\s+/g, "_") || "라벨없음";
      const key = `${safe}_${it.dateStr}`;
      used[key] = (used[key] || 0) + 1;
      it.saveName = `${safe}#${used[key]}_${it.dateStr}`;
    }
  }

  function readFileAsImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (e) => {
        URL.revokeObjectURL(url);
        reject(e);
      };
      img.src = url;
    });
  }

  async function handleFiles(files) {
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!imageFiles.length) return;

    statusText.textContent = `${imageFiles.length}장 불러오는 중...`;
    for (const file of imageFiles) {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const imgEl = await readFileAsImage(file);
      const working = prepareWorkingImage(imgEl);
      const item = {
        id,
        file,
        filename: file.name,
        label: "토마토",
        dateStr: extractDateFromFilename(file.name),
        saveName: "",
        working,
        analysis: null,
        params: { ...DEFAULT_PARAMS },
        selectedFruitId: null,
      };
      state.items.push(item);
      if (!state.activeId) state.activeId = id;
    }

    computeSaveNames();
    renderPhotoList();
    await analyzeItem(getActiveItem());
    updateButtonsState();
  }

  async function analyzeItem(item) {
    if (!item) return;
    statusText.textContent = `${item.filename} 분석 중...`;
    await new Promise((r) => setTimeout(r, 10));
    item.analysis = analyzeFull(item.working, item.params);
    item.selectedFruitId = null;
    computeSaveNames();
    renderAll();
    statusText.textContent = `분석 완료: ${item.filename} (열매 ${item.analysis.fruits.length}개 검출)`;
  }

  function updateButtonsState() {
    const hasItems = state.items.length > 0;
    const active = getActiveItem();
    btnAnalyzeAll.disabled = !hasItems;
    btnReanalyze.disabled = !active;
    btnExportCsv.disabled = !state.items.some((it) => it.analysis);
    btnExportImg.disabled = !(active && active.analysis);
  }

  function renderPhotoList() {
    photoCount.textContent = state.items.length;
    photoList.innerHTML = "";
    for (const it of state.items) {
      const li = document.createElement("li");
      li.className = "photo-item" + (it.id === state.activeId ? " active" : "");
      const nameSpan = document.createElement("span");
      nameSpan.className = "photo-item-name";
      nameSpan.textContent = it.saveName || it.filename;
      nameSpan.title = it.filename;

      const statusSpan = document.createElement("span");
      statusSpan.className = "photo-status" + (it.analysis ? " done" : "");
      statusSpan.textContent = it.analysis ? `🍅 ${it.analysis.fruits.length}` : "대기";

      li.appendChild(nameSpan);
      li.appendChild(statusSpan);
      li.addEventListener("click", async () => {
        state.activeId = it.id;
        if (!it.analysis) await analyzeItem(it);
        else renderAll();
      });
      photoList.appendChild(li);
    }
  }

  function syncParamUI(params) {
    paramInputs.strength.value = params.strength;
    paramVals.strength.textContent = `${params.strength}%`;
    paramInputs.fruitA.value = params.fruitA;
    paramVals.fruitA.textContent = params.fruitA;
    paramInputs.fruitS.value = params.fruitS;
    paramVals.fruitS.textContent = params.fruitS;
    paramInputs.fruitMinArea.value = params.fruitMinArea;
    paramVals.fruitMinArea.textContent = params.fruitMinArea;
    paramInputs.leafA.value = params.leafA;
    paramVals.leafA.textContent = params.leafA;
    paramInputs.leafB.value = params.leafB;
    paramVals.leafB.textContent = params.leafB;
  }

  function renderSubPreviews(item) {
    if (!item || !item.analysis) {
      labelPanel.style.display = "none";
      return;
    }
    labelPanel.style.display = "block";
    inputLabel.value = item.label;
    inputDate.value = item.dateStr;
    computedSaveName.textContent = item.saveName;

    const { W, H, correctedData, labelBox, caseBox, wbPatchRect } = item.analysis;

    // Label crop preview
    const lctx = labelCanvas.getContext("2d");
    if (labelBox) {
      labelCanvas.width = labelBox.w;
      labelCanvas.height = labelBox.h;
      const tmp = new ImageData(new Uint8ClampedArray(correctedData), W, H);
      const off = document.createElement("canvas");
      off.width = W; off.height = H;
      off.getContext("2d").putImageData(tmp, 0, 0);
      lctx.drawImage(off, labelBox.x, labelBox.y, labelBox.w, labelBox.h, 0, 0, labelBox.w, labelBox.h);
    } else {
      labelCanvas.width = 160; labelCanvas.height = 80;
      lctx.fillStyle = "#222"; lctx.fillRect(0, 0, 160, 80);
      lctx.fillStyle = "#aaa"; lctx.font = "12px sans-serif";
      lctx.fillText("라벨 영역 미검출", 28, 44);
    }

    // Case + WB preview
    const cctx = caseCanvas.getContext("2d");
    if (caseBox) {
      caseCanvas.width = caseBox.w;
      caseCanvas.height = caseBox.h;
      const tmp = new ImageData(new Uint8ClampedArray(correctedData), W, H);
      const off = document.createElement("canvas");
      off.width = W; off.height = H;
      off.getContext("2d").putImageData(tmp, 0, 0);
      cctx.drawImage(off, caseBox.x, caseBox.y, caseBox.w, caseBox.h, 0, 0, caseBox.w, caseBox.h);
      if (wbPatchRect) {
        cctx.strokeStyle = "#ff2d2d";
        cctx.lineWidth = 2;
        cctx.strokeRect(wbPatchRect.x - caseBox.x, wbPatchRect.y - caseBox.y, wbPatchRect.w, wbPatchRect.h);
        cctx.fillStyle = "#ff2d2d";
        cctx.font = "bold 10px sans-serif";
        cctx.fillText("WB", wbPatchRect.x - caseBox.x + 2, wbPatchRect.y - caseBox.y + 10);
      }
    } else {
      caseCanvas.width = 160; caseCanvas.height = 80;
      cctx.fillStyle = "#222"; cctx.fillRect(0, 0, 160, 80);
      cctx.fillStyle = "#aaa"; cctx.font = "12px sans-serif";
      cctx.fillText("차트 미검출", 42, 44);
    }
  }

  function renderMainCanvas(item) {
    if (!item || !item.analysis) {
      mainCanvas.style.display = "none";
      emptyState.style.display = "block";
      return;
    }

    emptyState.style.display = "none";
    mainCanvas.style.display = "block";
    const a = item.analysis;
    const { W, H } = a;
    mainCanvas.width = W;
    mainCanvas.height = H;
    const ctx = mainCanvas.getContext("2d");

    const baseBytes = chkCorrected.checked ? a.correctedData : a.rawData;
    const pixels = new Uint8ClampedArray(baseBytes);

    // 잎 마스크 오버레이
    if (chkLeafMask.checked) {
      const m = a.leaves.leafMask;
      for (let p = 0, i = 0; p < m.length; p++, i += 4) {
        if (m[p]) {
          pixels[i] = Math.round(pixels[i] * 0.55);
          pixels[i + 1] = Math.min(255, Math.round(pixels[i + 1] * 0.55 + 115));
          pixels[i + 2] = Math.round(pixels[i + 2] * 0.55);
        }
      }
    }

    ctx.putImageData(new ImageData(pixels, W, H), 0, 0);

    // 차트 / WB / ROI 박스
    if (chkBoxes.checked) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(0, 210, 255, 0.7)";
      ctx.setLineDash([6, 4]);
      const r = a.leaves.centerRoi;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);

      if (a.caseBox) {
        ctx.strokeStyle = "#00e676";
        ctx.strokeRect(a.caseBox.x, a.caseBox.y, a.caseBox.w, a.caseBox.h);
      }
      if (a.wbPatchRect) {
        ctx.strokeStyle = "#ff2d2d";
        ctx.strokeRect(a.wbPatchRect.x, a.wbPatchRect.y, a.wbPatchRect.w, a.wbPatchRect.h);
        ctx.fillStyle = "#ff2d2d";
        ctx.font = "bold 12px sans-serif";
        ctx.fillText("WB", a.wbPatchRect.x, a.wbPatchRect.y - 4);
      }
      if (a.labelBox) {
        ctx.strokeStyle = "#ffd600";
        ctx.strokeRect(a.labelBox.x, a.labelBox.y, a.labelBox.w, a.labelBox.h);
      }
      ctx.restore();
    }

    // 토마토 열매 마커
    if (chkFruits.checked) {
      for (const f of a.fruits) {
        const isSel = f.id === item.selectedFruitId;
        ctx.save();
        ctx.beginPath();
        ctx.arc(f.cx, f.cy, f.r, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? "rgba(255, 214, 0, 0.25)" : "rgba(255, 59, 48, 0.20)";
        ctx.fill();
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.strokeStyle = isSel ? "#ffd600" : f.source === "manual" ? "#38bdf8" : "#ff3b30";
        ctx.stroke();

        // 번호 배지
        ctx.fillStyle = isSel ? "#ffd600" : "#ff3b30";
        ctx.font = "bold 13px sans-serif";
        ctx.fillText(`#${f.id}`, f.cx - f.r, Math.max(14, f.cy - f.r - 4));

        // 선택된 열매 리사이즈 핸들
        if (isSel) {
          const hx = f.cx + f.r * Math.SQRT1_2;
          const hy = f.cy + f.r * Math.SQRT1_2;
          ctx.beginPath();
          ctx.arc(hx, hy, 6, 0, Math.PI * 2);
          ctx.fillStyle = "#ffd600";
          ctx.fill();
          ctx.strokeStyle = "#111";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  function renderMetrics(item) {
    if (!item || !item.analysis) return;
    const a = item.analysis;
    const isCm = a.unitMode.startsWith("cm");
    const lenUnit = isCm ? "cm" : "px";
    const areaUnit = isCm ? "cm²" : "px²";

    document.getElementById("unitBadge").textContent = a.unitMode;
    document.getElementById("mHeight").textContent = `${a.leaves.heightVal} ${lenUnit}`;
    document.getElementById("mWidth").textContent = `${a.leaves.widthVal} ${lenUnit}`;
    document.getElementById("mArea").textContent = `${a.leaves.areaVal} ${areaUnit}`;
    document.getElementById("mHull").textContent = `${a.leaves.hullVal} ${areaUnit}`;
    document.getElementById("mHue").textContent = `${a.leaves.hueMedian}°`;
    document.getElementById("mLeafRgb").textContent = `${Math.round(a.leaves.leafR)}, ${Math.round(a.leaves.leafG)}, ${Math.round(a.leaves.leafB)}`;
    document.getElementById("swatchLeaf").style.background = `rgb(${Math.round(a.leaves.leafR)}, ${Math.round(a.leaves.leafG)}, ${Math.round(a.leaves.leafB)})`;

    const fruits = a.fruits;
    document.getElementById("mFruitCount").textContent = `${fruits.length} 개`;
    if (fruits.length > 0) {
      const avgR = Math.round(fruits.reduce((s, f) => s + f.avgR, 0) / fruits.length);
      const avgG = Math.round(fruits.reduce((s, f) => s + f.avgG, 0) / fruits.length);
      const avgB = Math.round(fruits.reduce((s, f) => s + f.avgB, 0) / fruits.length);
      document.getElementById("mFruitRgb").textContent = `${avgR}, ${avgG}, ${avgB}`;
      document.getElementById("swatchFruit").style.background = `rgb(${avgR}, ${avgG}, ${avgB})`;
    } else {
      document.getElementById("mFruitRgb").textContent = "-";
      document.getElementById("swatchFruit").style.background = "transparent";
    }

    document.getElementById("gainInfo").textContent =
      `Gain R:${a.gainR.toFixed(3)} G:${a.gainG.toFixed(3)} B:${a.gainB.toFixed(3)} | ` +
      (a.cmPerPx ? `1px = ${a.cmPerPx.toFixed(5)} cm` : "1px = -");

    // 열매 목록
    const fruitList = document.getElementById("fruitList");
    document.getElementById("fruitListCount").textContent = fruits.length;
    if (!fruits.length) {
      fruitList.innerHTML = `<p class="hint">검출된 열매가 없습니다. 상단 '➕ 열매 추가' 버튼으로 직접 찍거나 민감도를 낮춰보세요.</p>`;
    } else {
      fruitList.innerHTML = "";
      for (const f of fruits) {
        const row = document.createElement("div");
        row.className = "fruit-row" + (f.id === item.selectedFruitId ? " selected" : "");
        const left = document.createElement("div");
        left.className = "fruit-row-left";
        const dot = document.createElement("span");
        dot.className = "fruit-dot";
        dot.style.background = `rgb(${f.avgR}, ${f.avgG}, ${f.avgB})`;
        const info = document.createElement("span");
        const sizeStr = f.diameterCm ? `Ø${f.diameterCm}cm` : `r=${Math.round(f.r)}px`;
        info.textContent = `#${f.id} (${f.source === "manual" ? "수동" : "자동"}) ${sizeStr} · RGB(${f.avgR},${f.avgG},${f.avgB})`;
        left.appendChild(dot);
        left.appendChild(info);

        const delBtn = document.createElement("button");
        delBtn.className = "fruit-del-btn";
        delBtn.textContent = "✕";
        delBtn.title = "열매 삭제";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeFruit(item, f.id);
        });

        row.appendChild(left);
        row.appendChild(delBtn);
        row.addEventListener("click", () => {
          item.selectedFruitId = f.id;
          renderAll();
        });
        fruitList.appendChild(row);
      }
    }

    const sel = fruits.find((f) => f.id === item.selectedFruitId);
    selectedFruitInfo.textContent = sel
      ? `선택됨: #${sel.id} | RGB(${sel.avgR}, ${sel.avgG}, ${sel.avgB}) | 드래그로 이동 · 테두리 핸들로 크기 조절 · Delete로 삭제`
      : "";
  }

  function renderAll() {
    const item = getActiveItem();
    renderPhotoList();
    if (item) syncParamUI(item.params);
    renderSubPreviews(item);
    renderMainCanvas(item);
    renderMetrics(item);
    updateButtonsState();
  }

  function removeFruit(item, fruitId) {
    item.analysis.fruits = item.analysis.fruits.filter((f) => f.id !== fruitId);
    if (item.selectedFruitId === fruitId) item.selectedFruitId = null;
    renderAll();
  }

  // Canvas 좌표 변환
  function getCanvasCoords(e) {
    const rect = mainCanvas.getBoundingClientRect();
    const scaleX = mainCanvas.width / rect.width;
    const scaleY = mainCanvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function findFruitAt(fruits, x, y) {
    for (let i = fruits.length - 1; i >= 0; i--) {
      const f = fruits[i];
      if (Math.hypot(x - f.cx, y - f.cy) <= f.r + 6) return f;
    }
    return null;
  }

  function isOnResizeHandle(f, x, y) {
    const hx = f.cx + f.r * Math.SQRT1_2;
    const hy = f.cy + f.r * Math.SQRT1_2;
    return Math.hypot(x - hx, y - hy) <= 12;
  }

  mainCanvas.addEventListener("mousedown", (e) => {
    const item = getActiveItem();
    if (!item || !item.analysis) return;
    const { x, y } = getCanvasCoords(e);
    const a = item.analysis;

    if (state.mode === "delete") {
      const hit = findFruitAt(a.fruits, x, y);
      if (hit) removeFruit(item, hit.id);
      return;
    }

    if (state.mode === "add") {
      const nextId = a.fruits.length ? Math.max(...a.fruits.map((f) => f.id)) + 1 : 1;
      const r = 18;
      const sampled = sampleFruitCircle(a.correctedData, a.W, a.H, x, y, r, a.cmPerPx);
      const newFruit = { id: nextId, cx: x, cy: y, r, source: "manual", ...sampled };
      a.fruits.push(newFruit);
      item.selectedFruitId = nextId;
      state.dragState = { type: "create", fruitId: nextId, startX: x, startY: y };
      renderAll();
      return;
    }

    // select mode
    const sel = a.fruits.find((f) => f.id === item.selectedFruitId);
    if (sel && isOnResizeHandle(sel, x, y)) {
      state.dragState = { type: "resize", fruitId: sel.id };
      return;
    }
    const hit = findFruitAt(a.fruits, x, y);
    if (hit) {
      item.selectedFruitId = hit.id;
      state.dragState = {
        type: "move",
        fruitId: hit.id,
        offsetX: x - hit.cx,
        offsetY: y - hit.cy,
      };
    } else {
      item.selectedFruitId = null;
    }
    renderAll();
  });

  window.addEventListener("mousemove", (e) => {
    if (!state.dragState) return;
    const item = getActiveItem();
    if (!item || !item.analysis) return;
    const a = item.analysis;
    const f = a.fruits.find((fr) => fr.id === state.dragState.fruitId);
    if (!f) return;
    const { x, y } = getCanvasCoords(e);

    if (state.dragState.type === "move") {
      f.cx = Math.max(0, Math.min(a.W, x - state.dragState.offsetX));
      f.cy = Math.max(0, Math.min(a.H, y - state.dragState.offsetY));
    } else if (state.dragState.type === "resize" || state.dragState.type === "create") {
      const dist = Math.hypot(x - f.cx, y - f.cy);
      if (dist >= 6) f.r = Math.min(200, dist);
    }

    Object.assign(f, sampleFruitCircle(a.correctedData, a.W, a.H, f.cx, f.cy, f.r, a.cmPerPx));
    renderMainCanvas(item);
    renderMetrics(item);
  });

  window.addEventListener("mouseup", () => {
    if (state.dragState) {
      state.dragState = null;
      renderPhotoList();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      if (document.activeElement && document.activeElement.tagName === "INPUT") return;
      const item = getActiveItem();
      if (item && item.selectedFruitId !== null) {
        removeFruit(item, item.selectedFruitId);
      }
    }
  });

  // Toolbar mode buttons
  document.querySelectorAll(".tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tool-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.mode = btn.dataset.mode;
    });
  });

  [chkCorrected, chkLeafMask, chkFruits, chkBoxes].forEach((chk) => {
    chk.addEventListener("change", () => renderMainCanvas(getActiveItem()));
  });

  // Parameter sliders
  let sliderTimer = null;
  Object.entries(paramInputs).forEach(([key, input]) => {
    input.addEventListener("input", () => {
      const item = getActiveItem();
      const val = Number(input.value);
      paramVals[key].textContent = key === "strength" ? `${val}%` : val;
      if (!item) return;
      item.params[key] = val;
      clearTimeout(sliderTimer);
      sliderTimer = setTimeout(() => analyzeItem(item), 120);
    });
  });

  btnResetParams.addEventListener("click", () => {
    const item = getActiveItem();
    if (!item) return;
    item.params = { ...DEFAULT_PARAMS };
    analyzeItem(item);
  });

  btnReanalyze.addEventListener("click", () => analyzeItem(getActiveItem()));

  btnAnalyzeAll.addEventListener("click", async () => {
    for (const it of state.items) {
      await analyzeItem(it);
    }
    statusText.textContent = `전체 ${state.items.length}장 분석 완료`;
  });

  // Label & Date inputs
  inputLabel.addEventListener("input", () => {
    const item = getActiveItem();
    if (!item) return;
    item.label = inputLabel.value;
    computeSaveNames();
    computedSaveName.textContent = item.saveName;
    renderPhotoList();
  });

  inputDate.addEventListener("input", () => {
    const item = getActiveItem();
    if (!item) return;
    item.dateStr = inputDate.value;
    computeSaveNames();
    computedSaveName.textContent = item.saveName;
    renderPhotoList();
  });

  // File Upload & Drag-Drop
  fileInput.addEventListener("change", (e) => {
    handleFiles(e.target.files);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
    });
  });
  dropZone.addEventListener("drop", (e) => handleFiles(e.dataTransfer.files));

  // CSV Export (UTF-8 BOM)
  btnExportCsv.addEventListener("click", () => {
    computeSaveNames();
    const headers = [
      "지정이름(라벨#번호_날짜)",
      "원본파일명",
      "촬영날짜",
      "라벨명",
      "단위상태",
      "1픽셀당_cm",
      "색상보정",
      "키(height_cm)",
      "폭(width_cm)",
      "식물면적(area_cm2)",
      "외곽부피면적(convex_hull_cm2)",
      "색상중앙값(hue_median)",
      "잎_보정_R",
      "잎_보정_G",
      "잎_보정_B",
      "보정계수_Gain_R",
      "보정계수_Gain_G",
      "보정계수_Gain_B",
      "열매_개수",
      "열매_평균_R",
      "열매_평균_G",
      "열매_평균_B",
      "열매_개별상세",
    ];

    const rows = [headers.join(",")];
    for (const it of state.items) {
      if (!it.analysis) continue;
      const a = it.analysis;
      const fruits = a.fruits;
      const fAvgR = fruits.length ? (fruits.reduce((s, f) => s + f.avgR, 0) / fruits.length).toFixed(2) : "";
      const fAvgG = fruits.length ? (fruits.reduce((s, f) => s + f.avgG, 0) / fruits.length).toFixed(2) : "";
      const fAvgB = fruits.length ? (fruits.reduce((s, f) => s + f.avgB, 0) / fruits.length).toFixed(2) : "";
      const detail = fruits
        .map((f) => `#${f.id}(${f.diameterCm ? f.diameterCm + "cm" : Math.round(f.r) + "px"};RGB:${f.avgR}/${f.avgG}/${f.avgB})`)
        .join(" | ");

      const cols = [
        it.saveName,
        it.filename,
        it.dateStr,
        it.label,
        a.unitMode,
        a.cmPerPx ? a.cmPerPx.toFixed(5) : "",
        a.colorMode,
        a.leaves.heightVal,
        a.leaves.widthVal,
        a.leaves.areaVal,
        a.leaves.hullVal,
        a.leaves.hueMedian,
        a.leaves.leafR,
        a.leaves.leafG,
        a.leaves.leafB,
        a.gainR.toFixed(4),
        a.gainG.toFixed(4),
        a.gainB.toFixed(4),
        fruits.length,
        fAvgR,
        fAvgG,
        fAvgB,
        detail,
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`);

      rows.push(cols.join(","));
    }

    const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "all_plants_result.csv";
    link.click();
    URL.revokeObjectURL(url);
  });

  // Export Inspection Image
  btnExportImg.addEventListener("click", () => {
    const item = getActiveItem();
    if (!item || !item.analysis) return;
    const link = document.createElement("a");
    link.download = `check_${item.saveName}.png`;
    link.href = mainCanvas.toDataURL("image/png");
    link.click();
  });
})();
