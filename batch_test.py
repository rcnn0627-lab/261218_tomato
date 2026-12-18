import os
import re
import glob
import cv2
import numpy as np
import pandas as pd
import easyocr
from plantcv import plantcv as pcv

pcv.params.debug = None
os.makedirs("results_img", exist_ok=True)


def save_korean_img(filepath, img):
    """Windows에서 한글 파일명으로 이미지를 정상 저장하는 함수."""
    ext = os.path.splitext(filepath)[1]
    result, encoded_img = cv2.imencode(ext, img)
    if result:
        with open(filepath, mode="wb") as f:
            encoded_img.tofile(f)


def select_wb_gray_patch(chart_bgr):
    """24칸(6x4) 컬러 영역에서 채도(HSV S)가 가장 낮고 밝기 130~225인 밝은 회색 패치를 자동 선택."""
    ch, cw = chart_bgr.shape[:2]
    hsv = cv2.cvtColor(chart_bgr, cv2.COLOR_BGR2HSV)
    cols, rows = 6, 4
    best_patch = None
    best_sat = 999.0
    fallback_patch = None
    fallback_sat = 999.0

    for r in range(rows):
        for c in range(cols):
            px = int((c + 0.2) * (cw / cols))
            py = int((r + 0.2) * (ch / rows))
            pw = max(2, int((cw / cols) * 0.6))
            ph = max(2, int((ch / rows) * 0.6))

            patch_bgr = chart_bgr[py:py + ph, px:px + pw].astype(np.float32)
            patch_hsv = hsv[py:py + ph, px:px + pw]
            if patch_bgr.size == 0:
                continue

            mean_sat = float(patch_hsv[:, :, 1].mean())
            mean_bgr = patch_bgr.mean(axis=(0, 1))
            brightness = float(mean_bgr.mean())
            info = (px, py, pw, ph, float(mean_bgr[2]), float(mean_bgr[1]), float(mean_bgr[0]))

            if 130.0 <= brightness <= 225.0 and mean_sat < best_sat:
                best_sat = mean_sat
                best_patch = info
            if mean_sat < fallback_sat:
                fallback_sat = mean_sat
                fallback_patch = info

    return best_patch or fallback_patch


def detect_tomato_fruits(img_bgr, case_box_global=None, fruit_a=142, fruit_s=65, min_area=80):
    """보정된 이미지에서 붉은색/주황색 토마토 열매를 자동 검출하고 개수 및 보정 RGB를 반환."""
    H, W = img_bgr.shape[:2]
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)

    mask = ((lab[:, :, 1] >= fruit_a) & (hsv[:, :, 1] >= fruit_s) & (hsv[:, :, 2] >= 40)).astype(np.uint8) * 255

    # 컬러차트 내부 및 오른쪽 하단(자/라벨) 영역 제외
    if case_box_global is not None:
        gx, gy, gw, gh = case_box_global
        mask[max(0, gy - 4):min(H, gy + gh + 4), max(0, gx - 4):min(W, gx + gw + 4)] = 0
    mask[int(H * 0.50):, int(W * 0.80):] = 0

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    fruits = []
    vis = img_bgr.copy()
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < min_area:
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        aspect = w / max(h, 1)
        if not (0.4 <= aspect <= 2.5):
            continue

        comp_mask = np.zeros((H, W), dtype=np.uint8)
        cv2.drawContours(comp_mask, [cnt], -1, 255, -1)
        pix = img_bgr[comp_mask > 0]
        if len(pix) == 0:
            continue
        f_B, f_G, f_R = pix.mean(axis=0)
        (cx, cy), radius = cv2.minEnclosingCircle(cnt)

        idx = len(fruits) + 1
        fruits.append({
            "id": idx,
            "cx": float(cx),
            "cy": float(cy),
            "r": float(radius),
            "R": float(f_R),
            "G": float(f_G),
            "B": float(f_B),
        })
        cv2.circle(vis, (int(cx), int(cy)), max(6, int(radius)), (0, 0, 255), 3)
        cv2.putText(vis, f"#{idx}", (int(cx - radius), max(20, int(cy - radius - 6))),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)

    return fruits, vis


print("글자 인식기(EasyOCR)를 준비하는 중입니다...")
reader = easyocr.Reader(["ko", "en"], gpu=False)

REF_R, REF_G, REF_B = 175.0, 148.0, 150.0
CASE_WIDTH_MM = 125.0
CASE_HEIGHT_MM = 180.0

photo_list = glob.glob("photos/*.jpg")
print(f"총 {len(photo_list)}장의 사진을 찾았습니다. 분석을 시작합니다...")

results = []
used_names = {}

for filepath in photo_list:
    filename = os.path.basename(filepath)
    date_str = filename[:8]
    print(f"분석 중: {filename} ...")

    pcv.outputs.clear()
    pcv.params.unit = "pixels"
    pcv.params.px_width = 1
    pcv.params.px_height = 1

    gain_R, gain_G, gain_B = 1.0, 1.0, 1.0
    cm_per_px = None
    label_text = "인식실패"
    zoom_lbl = None
    case_box_global = None

    try:
        img, path, fname = pcv.readimage(filename=filepath)
        H, W = img.shape[:2]

        if W > H:
            img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
            H, W = img.shape[:2]

        # [단계 1] 컬러차트 케이스 외곽선 검출 -> 125mm 기준 cm 변환
        rx, ry = int(W * 0.74), int(H * 0.57)
        rw, rh = int(W * 0.24), int(H * 0.17)
        search_area = img[ry:ry + rh, rx:rx + rw]

        gray = cv2.cvtColor(search_area, cv2.COLOR_BGR2GRAY)
        edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 40, 120)
        closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15)))
        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        case_box, max_area = None, 0
        for cnt in contours:
            bx, by, bw, bh = cv2.boundingRect(cnt)
            aspect = bw / max(bh, 1)
            if 0.45 <= aspect <= 0.95 and (bw * bh) > max_area and bw > 30:
                max_area = bw * bh
                case_box = (bx, by, bw, bh)

        case_check = search_area.copy()
        if case_box is not None:
            bx, by, bw, bh = case_box
            case_box_global = (rx + bx, ry + by, bw, bh)
            cv2.rectangle(case_check, (bx, by), (bx + bw, by + bh), (0, 255, 0), 3)

            mm_per_px = CASE_WIDTH_MM / float(bw)
            pcv.params.unit = "mm"
            pcv.params.px_width = mm_per_px
            pcv.params.px_height = mm_per_px
            cm_per_px = mm_per_px / 10.0
            unit_mode = "cm(외곽선기준)"

            # [단계 1-2] 뒤집힘 판별 (위/아래 절반 평균 채도 비교)
            half_h = bh // 2
            top_half = search_area[by:by + half_h, bx:bx + bw]
            bot_half = search_area[by + half_h:by + bh, bx:bx + bw]
            top_sat = cv2.cvtColor(top_half, cv2.COLOR_BGR2HSV)[:, :, 1].mean()
            bot_sat = cv2.cvtColor(bot_half, cv2.COLOR_BGR2HSV)[:, :, 1].mean()

            if top_sat > bot_sat:
                chart_y_off = by
                chart_region = top_half
            else:
                chart_y_off = by + half_h
                chart_region = bot_half

            # 1단계: 자동 회색 패치 WB 보정
            wb_info = select_wb_gray_patch(chart_region)
            wb_R, wb_G, wb_B = 1.0, 1.0, 1.0
            if wb_info is not None:
                px, py, pw, ph, mR, mG, mB = wb_info
                cv2.rectangle(case_check, (bx + px, chart_y_off + py),
                              (bx + px + pw, chart_y_off + py + ph), (0, 0, 255), 2)
                cv2.putText(case_check, "WB", (bx + px, max(12, chart_y_off + py - 4)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 2)
                target = (mR + mG + mB) / 3.0
                wb_R = float(np.clip(target / max(mR, 1.0), 0.88, 1.15))
                wb_G = float(np.clip(target / max(mG, 1.0), 0.88, 1.15))
                wb_B = float(np.clip(target / max(mB, 1.0), 0.88, 1.15))

            # 2단계: RGB Gain 보정 및 클램핑 (노란기 방지)
            chart_f = chart_region.astype(np.float32)
            B_ch = chart_f[:, :, 0] * wb_B
            G_ch = chart_f[:, :, 1] * wb_G
            R_ch = chart_f[:, :, 2] * wb_R

            red_score = R_ch - (G_ch + B_ch) / 2.0
            green_score = G_ch - (R_ch + B_ch) / 2.0
            blue_score = B_ch - (R_ch + G_ch) / 2.0

            red_R = float(R_ch[red_score >= np.percentile(red_score, 98.0)].mean())
            green_G = float(G_ch[green_score >= np.percentile(green_score, 98.0)].mean())
            blue_B = float(B_ch[blue_score >= np.percentile(blue_score, 98.0)].mean())

            gR = np.clip(REF_R / max(red_R, 1.0), 0.88, 1.15)
            gG = np.clip(REF_G / max(green_G, 1.0), 0.88, 1.15)
            gB = np.clip(REF_B / max(blue_B, 1.0), 0.88, 1.15)

            strength = 0.7
            gain_R = 1.0 + (float(np.clip(wb_R * gR, 0.85, 1.18)) - 1.0) * strength
            gain_G = 1.0 + (float(np.clip(wb_G * gG, 0.85, 1.18)) - 1.0) * strength
            gain_B = 1.0 + (float(np.clip(wb_B * gB, 0.85, 1.18)) - 1.0) * strength

            corrected = img.astype(np.float32)
            corrected[:, :, 0] = np.clip(corrected[:, :, 0] * gain_B, 0, 255)
            corrected[:, :, 1] = np.clip(corrected[:, :, 1] * gain_G, 0, 255)
            corrected[:, :, 2] = np.clip(corrected[:, :, 2] * gain_R, 0, 255)
            img = corrected.astype(np.uint8)
            color_mode = "보정완료(WB+Gain)"
        else:
            unit_mode = "pixels(외곽선실패)"
            color_mode = "보정실패(원본사용)"

        # [단계 1-3] 오른쪽 아래 흰색 라벨 자동 찾기 및 글자 인식 (OCR)
        try:
            lx, ly = int(W * 0.68), int(H * 0.71)
            lw, lh = int(W * 0.22), int(H * 0.12)
            label_search = img[ly:ly + lh, lx:lx + lw]

            hsv_lbl = cv2.cvtColor(label_search, cv2.COLOR_BGR2HSV)
            white_mask = cv2.inRange(hsv_lbl, (0, 0, 170), (180, 60, 255))

            lbl_contours, _ = cv2.findContours(white_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if lbl_contours:
                biggest = max(lbl_contours, key=cv2.contourArea)
                x, y, w, h = cv2.boundingRect(biggest)
                pad = 5
                crop_lbl = label_search[max(0, y - pad):min(lh, y + h + pad),
                                        max(0, x - pad):min(lw, x + w + pad)]
                zoom_lbl = cv2.resize(crop_lbl, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
                texts = reader.readtext(zoom_lbl, detail=0)
                label_text = " ".join(texts).strip() if texts else "글자없음"
            else:
                label_text = "라벨못찾음"
        except Exception as e:
            print(f"  [라벨 인식 오류]: {e}")
            label_text = "인식오류"

        # [단계 1-4] 저장용 이름 만들기
        safe_label = re.sub(r'[\\/*?:"<>|]', "", label_text).strip().replace(" ", "_")
        if not safe_label:
            safe_label = "라벨없음"

        key_name = f"{safe_label}_{date_str}"
        used_names[key_name] = used_names.get(key_name, 0) + 1
        save_name = f"{safe_label}#{used_names[key_name]}_{date_str}"

        save_korean_img(f"results_img/case_{save_name}.jpg", case_check)
        if zoom_lbl is not None:
            save_korean_img(f"results_img/label_{save_name}.jpg", zoom_lbl)

        # [단계 2] 토마토 잎 마스킹 (청록색 망 제거)
        a_mask = pcv.threshold.binary(gray_img=pcv.rgb2gray_lab(rgb_img=img, channel="a"), threshold=118, object_type="dark")
        b_mask = pcv.threshold.binary(gray_img=pcv.rgb2gray_lab(rgb_img=img, channel="b"), threshold=135, object_type="light")
        clean_mask = pcv.fill(bin_img=pcv.logical_and(bin_img1=a_mask, bin_img2=b_mask), size=200)

        center_roi = pcv.roi.rectangle(img=img, x=int(W * 0.25), y=int(H * 0.50), w=int(W * 0.35), h=int(H * 0.25))
        final_mask = pcv.roi.filter(mask=clean_mask, roi=center_roi, roi_type="partial")

        # [단계 3] 잎 크기/색상 측정
        shape_img = pcv.analyze.size(img=img, labeled_mask=final_mask, n_labels=1)
        pcv.analyze.color(rgb_img=img, labeled_mask=final_mask, n_labels=1, colorspaces="hsv")
        leaf_pixels = img[final_mask > 0]
        leaf_B, leaf_G, leaf_R = leaf_pixels.mean(axis=0) if len(leaf_pixels) > 0 else (0.0, 0.0, 0.0)
        save_korean_img(f"results_img/check_{save_name}.jpg", shape_img)

        # [단계 4] 토마토 열매 자동 인식 및 보정 RGB 추출
        fruits, fruit_vis = detect_tomato_fruits(img, case_box_global=case_box_global)
        save_korean_img(f"results_img/fruit_{save_name}.jpg", fruit_vis)
        fruit_cnt = len(fruits)
        fruit_avg_R = round(float(np.mean([f["R"] for f in fruits])), 2) if fruits else None
        fruit_avg_G = round(float(np.mean([f["G"] for f in fruits])), 2) if fruits else None
        fruit_avg_B = round(float(np.mean([f["B"] for f in fruits])), 2) if fruits else None

        obs = pcv.outputs.observations["default_1"]
        height_val, width_val = obs["height"]["value"], obs["width"]["value"]
        area_val, hull_area_val = obs["area"]["value"], obs["convex_hull_area"]["value"]
        hue_val = obs["hue_median"]["value"]

        if unit_mode.startswith("cm"):
            height_val, width_val = round(height_val / 10, 2), round(width_val / 10, 2)
            area_val, hull_area_val = round(area_val / 100, 2), round(hull_area_val / 100, 2)

        results.append({
            "지정이름(라벨#번호_날짜)": save_name,
            "원본파일명": filename,
            "촬영날짜": date_str,
            "라벨명": label_text,
            "단위상태": unit_mode,
            "1픽셀당_cm": round(cm_per_px, 5) if cm_per_px else None,
            "색상보정": color_mode,
            "키(height_cm)": height_val,
            "폭(width_cm)": width_val,
            "식물면적(area_cm2)": area_val,
            "외곽부피면적(convex_hull_cm2)": hull_area_val,
            "색상중앙값(hue_median)": round(hue_val, 2),
            "잎_보정_R": round(float(leaf_R), 2),
            "잎_보정_G": round(float(leaf_G), 2),
            "잎_보정_B": round(float(leaf_B), 2),
            "보정계수_Gain_R": round(float(gain_R), 4),
            "보정계수_Gain_G": round(float(gain_G), 4),
            "보정계수_Gain_B": round(float(gain_B), 4),
            "열매_개수": fruit_cnt,
            "열매_평균_R": fruit_avg_R,
            "열매_평균_G": fruit_avg_G,
            "열매_평균_B": fruit_avg_B,
        })
    except Exception as e:
        print(f"  -> {filename} 분석 실패: {e}")
        results.append({
            "지정이름(라벨#번호_날짜)": f"오류_{date_str}",
            "원본파일명": filename,
            "촬영날짜": date_str,
            "라벨명": "오류",
            "단위상태": "오류발생",
            "색상보정": str(e),
        })

pd.DataFrame(results).to_csv("all_plants_result.csv", index=False, encoding="utf-8-sig")
print("완료!")
