// 야외 토마토 표현형 및 열매 자동 분석 엔진 (Pure JS / Canvas)
window.TomatoAnalyzer = (function () {
  const REF_R = 175.0;
  const REF_G = 148.0;
  const REF_B = 150.0;
  const CASE_WIDTH_MM = 125.0;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // OpenCV 호환 HSV 변환: H in [0, 180], S in [0, 255], V in [0, 255]
  function rgb2hsv(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : (d / max) * 255;
    const v = max * 255;
    return [h * 0.5, s, v];
  }

  // OpenCV 호환 8-bit LAB 변환: L, a, b in [0, 255] (a=128, b=128 중립)
  function rgb2lab(r, g, b) {
    let sr = r / 255;
    let sg = g / 255;
    let sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

    const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
    const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x);
    const fy = f(y);
    const fz = f(z);

    const L = 116 * fy - 16;
    const a = 500 * (fx - fy);
    const bVal = 200 * (fy - fz);

    return [
      clamp(L * 2.55, 0, 255),
      clamp(a + 128, 0, 255),
      clamp(bVal + 128, 0, 255),
    ];
  }

  // 빠른 2D 박스 모폴로지 (0/1 마스크)
  function morphFilter(mask, W, H, rx, ry, isDilate) {
    const tmp = new Uint8Array(W * H);
    const out = new Uint8Array(W * H);
    // Horizontal
    for (let y = 0; y < H; y++) {
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - rx);
        const x1 = Math.min(W - 1, x + rx);
        let hit = isDilate ? 0 : 1;
        for (let k = x0; k <= x1; k++) {
          const val = mask[rowOff + k];
          if (isDilate && val) { hit = 1; break; }
          if (!isDilate && !val) { hit = 0; break; }
        }
        tmp[rowOff + x] = hit;
      }
    }
    // Vertical
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - ry);
      const y1 = Math.min(H - 1, y + ry);
      for (let x = 0; x < W; x++) {
        let hit = isDilate ? 0 : 1;
        for (let k = y0; k <= y1; k++) {
          const val = tmp[k * W + x];
          if (isDilate && val) { hit = 1; break; }
          if (!isDilate && !val) { hit = 0; break; }
        }
        out[y * W + x] = hit;
      }
    }
    return out;
  }

  function morphClose(mask, W, H, r) {
    return morphFilter(morphFilter(mask, W, H, r, r, true), W, H, r, r, false);
  }

  function morphOpen(mask, W, H, r) {
    return morphFilter(morphFilter(mask, W, H, r, r, false), W, H, r, r, true);
  }

  // 연결 요소 라벨링 (BFS)
  function connectedComponents(mask, W, H, minArea) {
    const labels = new Int32Array(W * H);
    const comps = [];
    const queue = new Int32Array(W * H);
    let nextId = 1;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        if (mask[idx] === 0 || labels[idx] !== 0) continue;

        const id = nextId++;
        let head = 0;
        let tail = 0;
        queue[tail++] = idx;
        labels[idx] = id;

        let area = 0;
        let minX = x, maxX = x, minY = y, maxY = y;
        let sumX = 0, sumY = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cy = (cur / W) | 0;
          const cx = cur - cy * W;
          area++;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          // 4-neighbors
          if (cx > 0) {
            const n = cur - 1;
            if (mask[n] && !labels[n]) { labels[n] = id; queue[tail++] = n; }
          }
          if (cx + 1 < W) {
            const n = cur + 1;
            if (mask[n] && !labels[n]) { labels[n] = id; queue[tail++] = n; }
          }
          if (cy > 0) {
            const n = cur - W;
            if (mask[n] && !labels[n]) { labels[n] = id; queue[tail++] = n; }
          }
          if (cy + 1 < H) {
            const n = cur + W;
            if (mask[n] && !labels[n]) { labels[n] = id; queue[tail++] = n; }
          }
        }

        if (area >= minArea) {
          comps.push({
            id,
            area,
            x: minX,
            y: minY,
            w: maxX - minX + 1,
            h: maxY - minY + 1,
            cx: sumX / area,
            cy: sumY / area,
          });
        }
      }
    }
    return { labels, comps };
  }

  // Andrew's Monotone Chain Convex Hull 면적
  function computeConvexHullArea(mask, W, H) {
    const pts = [];
    for (let y = 0; y < H; y++) {
      let left = -1;
      let right = -1;
      const off = y * W;
      for (let x = 0; x < W; x++) {
        if (mask[off + x]) {
          if (left === -1) left = x;
          right = x;
        }
      }
      if (left !== -1) {
        pts.push([left, y]);
        if (right !== left) pts.push([right, y]);
      }
    }
    if (pts.length < 3) return pts.length;
    pts.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    upper.pop();
    lower.pop();
    const hull = lower.concat(upper);
    let area = 0;
    for (let i = 0; i < hull.length; i++) {
      const j = (i + 1) % hull.length;
      area += hull[i][0] * hull[j][1] - hull[j][0] * hull[i][1];
    }
    return Math.abs(area) * 0.5;
  }

  // 이미지 로드 및 자동 세로 회전 + 작업용 리사이즈 (최대 긴 변 1200px)
  function prepareWorkingImage(imgEl) {
    const rawW = imgEl.naturalWidth || imgEl.width;
    const rawH = imgEl.naturalHeight || imgEl.height;
    const needRotate = rawW > rawH;
    const rotW = needRotate ? rawH : rawW;
    const rotH = needRotate ? rawW : rawH;

    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(rotW, rotH));
    const W = Math.round(rotW * scale);
    const H = Math.round(rotH * scale);

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (needRotate) {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(imgEl, -H / 2, -W / 2, H, W);
    } else {
      ctx.drawImage(imgEl, 0, 0, W, H);
    }
    const imageData = ctx.getImageData(0, 0, W, H);
    return { W, H, imageData, rotated: needRotate };
  }

  // [단계 1] 컬러차트 외곽선 검출 (125mm 기준)
  function detectColorChecker(data, W, H) {
    const rx = Math.floor(W * 0.74);
    const ry = Math.floor(H * 0.57);
    const rw = Math.max(10, Math.floor(W * 0.24));
    const rh = Math.max(10, Math.floor(H * 0.17));

    const gray = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const idx = ((ry + y) * W + (rx + x)) * 4;
        gray[y * rw + x] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      }
    }

    const edgeMask = new Uint8Array(rw * rh);
    for (let y = 1; y < rh - 1; y++) {
      for (let x = 1; x < rw - 1; x++) {
        const gx =
          -gray[(y - 1) * rw + (x - 1)] + gray[(y - 1) * rw + (x + 1)]
          - 2 * gray[y * rw + (x - 1)] + 2 * gray[y * rw + (x + 1)]
          - gray[(y + 1) * rw + (x - 1)] + gray[(y + 1) * rw + (x + 1)];
        const gy =
          -gray[(y - 1) * rw + (x - 1)] - 2 * gray[(y - 1) * rw + x] - gray[(y - 1) * rw + (x + 1)]
          + gray[(y + 1) * rw + (x - 1)] + 2 * gray[(y + 1) * rw + x] + gray[(y + 1) * rw + (x + 1)];
        if (Math.hypot(gx, gy) > 85) {
          edgeMask[y * rw + x] = 1;
        }
      }
    }

    const closeR = Math.max(3, Math.round((7 * W) / 1000));
    const closed = morphClose(edgeMask, rw, rh, closeR);
    const { comps } = connectedComponents(closed, rw, rh, 150);

    let best = null;
    let maxArea = 0;
    for (const c of comps) {
      const aspect = c.w / Math.max(c.h, 1);
      const boxArea = c.w * c.h;
      if (aspect >= 0.45 && aspect <= 0.95 && c.w > 20 && boxArea > maxArea) {
        maxArea = boxArea;
        best = { x: rx + c.x, y: ry + c.y, w: c.w, h: c.h };
      }
    }

    return {
      searchRect: { x: rx, y: ry, w: rw, h: rh },
      caseBox: best,
    };
  }

  // [단계 1-2] 2단계 독립 RGB 조명 보정 (뒤집힘 판별 + 자동 회색 패치 WB + Gain 클램핑)
  function computeColorCorrection(data, W, H, caseBox, strengthPct) {
    if (!caseBox) {
      return {
        gainR: 1.0, gainG: 1.0, gainB: 1.0,
        wbPatchRect: null, colorHalf: null,
        colorMode: "보정실패(원본사용)",
      };
    }

    const { x: bx, y: by, w: bw, h: bh } = caseBox;
    const halfH = Math.floor(bh * 0.5);

    const meanSat = (yStart, yEnd) => {
      let sum = 0, cnt = 0;
      for (let y = yStart; y < yEnd; y++) {
        for (let x = bx; x < bx + bw; x++) {
          const i = (y * W + x) * 4;
          const [, s] = rgb2hsv(data[i], data[i + 1], data[i + 2]);
          sum += s;
          cnt++;
        }
      }
      return cnt ? sum / cnt : 0;
    };

    const topSat = meanSat(by, by + halfH);
    const botSat = meanSat(by + halfH, by + bh);
    const useTop = topSat > botSat;
    const cy = useTop ? by : by + halfH;
    const ch = useTop ? halfH : bh - halfH;
    const colorHalf = { x: bx, y: cy, w: bw, h: ch, flipped: useTop };

    // 24칸(6x4) 중 채도가 가장 낮고 밝기 130~225인 밝은 회색 패치 자동 선택
    const cols = 6, rows = 4;
    let bestPatch = null;
    let bestSat = 999;
    let fallbackPatch = null;
    let fallbackSat = 999;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = Math.floor(bx + (c + 0.2) * (bw / cols));
        const py = Math.floor(cy + (r + 0.2) * (ch / rows));
        const pw = Math.max(2, Math.floor((bw / cols) * 0.6));
        const ph = Math.max(2, Math.floor((ch / rows) * 0.6));

        let sumR = 0, sumG = 0, sumB = 0, sumS = 0, cnt = 0;
        for (let y = py; y < py + ph; y++) {
          for (let x = px; x < px + pw; x++) {
            const i = (y * W + x) * 4;
            const R = data[i], G = data[i + 1], B = data[i + 2];
            const [, s] = rgb2hsv(R, G, B);
            sumR += R; sumG += G; sumB += B; sumS += s; cnt++;
          }
        }
        if (!cnt) continue;
        const mR = sumR / cnt, mG = sumG / cnt, mB = sumB / cnt, mS = sumS / cnt;
        const bright = (mR + mG + mB) / 3;
        const patchObj = { x: px, y: py, w: pw, h: ph, mR, mG, mB, mS, bright };
        if (bright >= 130 && bright <= 225 && mS < bestSat) {
          bestSat = mS;
          bestPatch = patchObj;
        }
        if (mS < fallbackSat) {
          fallbackSat = mS;
          fallbackPatch = patchObj;
        }
      }
    }

    const wbPatch = bestPatch || fallbackPatch;
    let wbR = 1.0, wbG = 1.0, wbB = 1.0;
    if (wbPatch) {
      const target = (wbPatch.mR + wbPatch.mG + wbPatch.mB) / 3;
      wbR = clamp(target / Math.max(wbPatch.mR, 1), 0.88, 1.15);
      wbG = clamp(target / Math.max(wbPatch.mG, 1), 0.88, 1.15);
      wbB = clamp(target / Math.max(wbPatch.mB, 1), 0.88, 1.15);
    }

    // 2단계 RGB Gain (상위 2% R/G/B 점수 평균)
    const nPix = bw * ch;
    const redScores = new Float32Array(nPix);
    const greenScores = new Float32Array(nPix);
    const blueScores = new Float32Array(nPix);
    const rVals = new Float32Array(nPix);
    const gVals = new Float32Array(nPix);
    const bVals = new Float32Array(nPix);

    let k = 0;
    for (let y = cy; y < cy + ch; y++) {
      for (let x = bx; x < bx + bw; x++) {
        const i = (y * W + x) * 4;
        const R = data[i] * wbR;
        const G = data[i + 1] * wbG;
        const B = data[i + 2] * wbB;
        rVals[k] = R;
        gVals[k] = G;
        bVals[k] = B;
        redScores[k] = R - (G + B) * 0.5;
        greenScores[k] = G - (R + B) * 0.5;
        blueScores[k] = B - (R + G) * 0.5;
        k++;
      }
    }

    const top2Mean = (scores, vals) => {
      const sorted = Float32Array.from(scores).sort();
      const thr = sorted[Math.floor(sorted.length * 0.98)];
      let sum = 0, cnt = 0;
      for (let i = 0; i < scores.length; i++) {
        if (scores[i] >= thr) { sum += vals[i]; cnt++; }
      }
      return cnt ? sum / cnt : 128;
    };

    const redR = top2Mean(redScores, rVals);
    const greenG = top2Mean(greenScores, gVals);
    const blueB = top2Mean(blueScores, bVals);

    const gR = clamp(REF_R / Math.max(redR, 1), 0.88, 1.15);
    const gG = clamp(REF_G / Math.max(greenG, 1), 0.88, 1.15);
    const gB = clamp(REF_B / Math.max(blueB, 1), 0.88, 1.15);

    const strength = strengthPct / 100;
    const gainR = 1 + (clamp(wbR * gR, 0.85, 1.18) - 1) * strength;
    const gainG = 1 + (clamp(wbG * gG, 0.85, 1.18) - 1) * strength;
    const gainB = 1 + (clamp(wbB * gB, 0.85, 1.18) - 1) * strength;

    return {
      gainR, gainG, gainB,
      wbPatchRect: wbPatch ? { x: wbPatch.x, y: wbPatch.y, w: wbPatch.w, h: wbPatch.h } : null,
      colorHalf,
      colorMode: "보정완료(WB+Gain)",
    };
  }

  function applyGain(srcData, gainR, gainG, gainB) {
    const out = new Uint8ClampedArray(srcData.length);
    for (let i = 0; i < srcData.length; i += 4) {
      out[i] = clamp(Math.round(srcData[i] * gainR), 0, 255);
      out[i + 1] = clamp(Math.round(srcData[i + 1] * gainG), 0, 255);
      out[i + 2] = clamp(Math.round(srcData[i + 2] * gainB), 0, 255);
      out[i + 3] = 255;
    }
    return out;
  }

  // [단계 1-3] 흰색 라벨 영역 검출
  function detectLabelBox(data, W, H) {
    const lx = Math.floor(W * 0.68);
    const ly = Math.floor(H * 0.71);
    const lw = Math.max(10, Math.floor(W * 0.22));
    const lh = Math.max(10, Math.floor(H * 0.12));

    const mask = new Uint8Array(lw * lh);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const i = ((ly + y) * W + (lx + x)) * 4;
        const [, s, v] = rgb2hsv(data[i], data[i + 1], data[i + 2]);
        if (s <= 60 && v >= 170) mask[y * lw + x] = 1;
      }
    }
    const { comps } = connectedComponents(mask, lw, lh, 30);
    if (!comps.length) return null;
    const biggest = comps.reduce((a, b) => (b.area > a.area ? b : a));
    const pad = 4;
    const x = Math.max(0, lx + biggest.x - pad);
    const y = Math.max(0, ly + biggest.y - pad);
    const w = Math.min(W - x, biggest.w + pad * 2);
    const h = Math.min(H - y, biggest.h + pad * 2);
    return { x, y, w, h };
  }

  // [단계 2] 토마토 잎 마스킹 및 표현형 측정
  function analyzeLeaves(data, W, H, params, cmPerPx) {
    const mask = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const [, a, b] = rgb2lab(data[i], data[i + 1], data[i + 2]);
      if (a < params.leafA && b > params.leafB) {
        mask[p] = 1;
      }
    }

    const clean = morphOpen(mask, W, H, 1);
    const { labels, comps } = connectedComponents(clean, W, H, 40);

    const roi = {
      x: Math.floor(W * 0.25),
      y: Math.floor(H * 0.50),
      w: Math.floor(W * 0.35),
      h: Math.floor(H * 0.25),
    };

    const validIds = new Set();
    for (const c of comps) {
      const overlapX = c.x < roi.x + roi.w && c.x + c.w > roi.x;
      const overlapY = c.y < roi.y + roi.h && c.y + c.h > roi.y;
      if (overlapX && overlapY) validIds.add(c.id);
    }

    const finalMask = new Uint8Array(W * H);
    let areaPx = 0;
    let minX = W, maxX = -1, minY = H, maxY = -1;
    let sumR = 0, sumG = 0, sumB = 0;
    const hueHist = new Int32Array(181);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (validIds.has(labels[p])) {
          finalMask[p] = 1;
          areaPx++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          const idx = p * 4;
          const R = data[idx], G = data[idx + 1], B = data[idx + 2];
          sumR += R; sumG += G; sumB += B;
          const [h] = rgb2hsv(R, G, B);
          hueHist[Math.min(180, Math.round(h))]++;
        }
      }
    }

    let hueMedian = 0;
    if (areaPx > 0) {
      let acc = 0;
      const half = areaPx / 2;
      for (let h = 0; h <= 180; h++) {
        acc += hueHist[h];
        if (acc >= half) { hueMedian = h * 2; break; } // 0~360도 표기
      }
    }

    const widthPx = maxX >= minX ? maxX - minX + 1 : 0;
    const heightPx = maxY >= minY ? maxY - minY + 1 : 0;
    const hullPx = areaPx > 0 ? computeConvexHullArea(finalMask, W, H) : 0;

    return {
      leafMask: finalMask,
      centerRoi: roi,
      leafBox: areaPx > 0 ? { x: minX, y: minY, w: widthPx, h: heightPx } : null,
      heightVal: cmPerPx ? +(heightPx * cmPerPx).toFixed(2) : heightPx,
      widthVal: cmPerPx ? +(widthPx * cmPerPx).toFixed(2) : widthPx,
      areaVal: cmPerPx ? +(areaPx * cmPerPx * cmPerPx).toFixed(2) : areaPx,
      hullVal: cmPerPx ? +(hullPx * cmPerPx * cmPerPx).toFixed(2) : Math.round(hullPx),
      hueMedian: +hueMedian.toFixed(1),
      leafR: areaPx ? +(sumR / areaPx).toFixed(1) : 0,
      leafG: areaPx ? +(sumG / areaPx).toFixed(1) : 0,
      leafB: areaPx ? +(sumB / areaPx).toFixed(1) : 0,
    };
  }

  // [단계 3] 토마토 열매 원형 영역의 보정 RGB 및 면적 샘플링 (수동 추가/이동/리사이즈 공용)
  function sampleFruitCircle(data, W, H, cx, cy, r, cmPerPx) {
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(H - 1, Math.ceil(cy + r));
    const r2 = r * r;
    let sumR = 0, sumG = 0, sumB = 0, cnt = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          const idx = (y * W + x) * 4;
          sumR += data[idx];
          sumG += data[idx + 1];
          sumB += data[idx + 2];
          cnt++;
        }
      }
    }

    const areaPx = Math.PI * r2;
    const areaCm2 = cmPerPx ? +(areaPx * cmPerPx * cmPerPx).toFixed(2) : null;
    const diameterCm = cmPerPx ? +(2 * r * cmPerPx).toFixed(2) : null;

    return {
      avgR: cnt ? Math.round(sumR / cnt) : 0,
      avgG: cnt ? Math.round(sumG / cnt) : 0,
      avgB: cnt ? Math.round(sumB / cnt) : 0,
      areaCm2,
      diameterCm,
    };
  }

  // [단계 3] 토마토 열매 자동 인식 (보정된 이미지 기준)
  function detectTomatoFruits(data, W, H, params, cmPerPx, caseBox) {
    const mask = new Uint8Array(W * H);
    // 컬러차트 내부 빨간 패치 오탐지 방지
    const cx0 = caseBox ? caseBox.x - 4 : -1;
    const cx1 = caseBox ? caseBox.x + caseBox.w + 4 : -1;
    const cy0 = caseBox ? caseBox.y - 4 : -1;
    const cy1 = caseBox ? caseBox.y + caseBox.h + 4 : -1;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (caseBox && x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1) continue;
        // 오른쪽 18% 하단은 보통 자/차트/라벨 영역이므로 제외 (식물은 중앙~좌측)
        if (x > W * 0.80 && y > H * 0.50) continue;

        const p = y * W + x;
        const idx = p * 4;
        const R = data[idx], G = data[idx + 1], B = data[idx + 2];
        const [, s, v] = rgb2hsv(R, G, B);
        if (s < params.fruitS || v < 40) continue;
        const [, a] = rgb2lab(R, G, B);
        if (a >= params.fruitA) {
          mask[p] = 1;
        }
      }
    }

    const closed = morphClose(mask, W, H, 2);
    const { comps } = connectedComponents(closed, W, H, params.fruitMinArea);

    const fruits = [];
    let nextId = 1;
    for (const c of comps) {
      const aspect = c.w / Math.max(c.h, 1);
      if (aspect < 0.4 || aspect > 2.5) continue;
      const r = Math.max(6, Math.sqrt(c.area / Math.PI));
      const sampled = sampleFruitCircle(data, W, H, c.cx, c.cy, r, cmPerPx);
      fruits.push({
        id: nextId++,
        cx: c.cx,
        cy: c.cy,
        r,
        source: "auto",
        ...sampled,
      });
    }
    return fruits;
  }

  function analyzeFull(working, params) {
    const { W, H, imageData } = working;
    const raw = imageData.data;

    const { searchRect, caseBox } = detectColorChecker(raw, W, H);
    const mmPerPx = caseBox ? CASE_WIDTH_MM / caseBox.w : null;
    const cmPerPx = mmPerPx ? mmPerPx / 10 : null;
    const unitMode = caseBox ? "cm(외곽선기준)" : "pixels(외곽선실패)";

    const corr = computeColorCorrection(raw, W, H, caseBox, params.strength);
    const correctedData = applyGain(raw, corr.gainR, corr.gainG, corr.gainB);
    const labelBox = detectLabelBox(correctedData, W, H);
    const leaves = analyzeLeaves(correctedData, W, H, params, cmPerPx);
    const fruits = detectTomatoFruits(correctedData, W, H, params, cmPerPx, caseBox);

    return {
      W, H,
      rawData: raw,
      correctedData,
      searchRect,
      caseBox,
      mmPerPx,
      cmPerPx,
      unitMode,
      ...corr,
      labelBox,
      leaves,
      fruits,
    };
  }

  return {
    prepareWorkingImage,
    analyzeFull,
    sampleFruitCircle,
  };
})();
