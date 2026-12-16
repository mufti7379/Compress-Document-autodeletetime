#!/usr/bin/env python3
"""
Kompress Pro — Persistent RapidOCR (PP-OCRv5/v4 ONNX) + Table-Border Split Worker.
Speaks line-delimited JSON (NDJSON) over stdin/stdout so models load ONCE per session
and each scanned page runs in ~0.6–1.8s on CPU with Rp 0 API cost.

CLI flags:
  --check   : Verify rapidocr + onnxruntime + cv2 imports and print JSON status, then exit 0.
  --warmup  : Download & initialize ONNX models once (used during docker build), then exit 0.
"""

import json
import os
import sys
import traceback

# Keep ONNX Runtime + OpenBLAS lean inside Docker memory/CPU limits
os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "2")

import cv2
import numpy as np


def _build_engine():
    """Initialize RapidOCR with best Latin/Indonesian PP-OCRv5 or PP-OCRv4 ONNX model."""
    try:
        from rapidocr import EngineType, LangRec, ModelType, OCRVersion, RapidOCR

        v5 = getattr(OCRVersion, "PPOCRV5", None)
        v4 = getattr(OCRVersion, "PPOCRV4", None)
        lang_latin = getattr(LangRec, "LATIN", None)
        lang_en = getattr(LangRec, "EN", None)

        base_params = {
            "Global.use_cls": False,
            "Global.text_score": 0.35,
            "Det.engine_type": EngineType.ONNXRUNTIME,
            "Det.model_type": ModelType.MOBILE,
            "Det.box_thresh": 0.42,
            "Det.unclip_ratio": 1.45,
            "Rec.engine_type": EngineType.ONNXRUNTIME,
            "Rec.model_type": ModelType.MOBILE,
            "EngineConfig.onnxruntime.intra_op_num_threads": 2,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        }
        if v4 is not None:
            base_params["Det.ocr_version"] = v4

        attempts = []
        if v5 is not None and lang_latin is not None:
            attempts.append(
                (
                    "rapidocr-ppocrv5-latin",
                    {**base_params, "Rec.lang_type": lang_latin, "Rec.ocr_version": v5},
                )
            )
        if v4 is not None and lang_en is not None:
            attempts.append(
                (
                    "rapidocr-ppocrv4-en",
                    {**base_params, "Rec.lang_type": lang_en, "Rec.ocr_version": v4},
                )
            )
        if v5 is not None and lang_en is not None:
            attempts.append(
                (
                    "rapidocr-ppocrv5-en",
                    {**base_params, "Rec.lang_type": lang_en, "Rec.ocr_version": v5},
                )
            )
        if v4 is not None and lang_latin is not None:
            attempts.append(
                (
                    "rapidocr-ppocrv4-latin",
                    {**base_params, "Rec.lang_type": lang_latin, "Rec.ocr_version": v4},
                )
            )
        attempts.append(("rapidocr-default", {"Global.use_cls": False}))

        last_err = None
        for label, params in attempts:
            try:
                eng = RapidOCR(params=params)
                return eng, label, "v2"
            except Exception as exc:
                last_err = exc
                sys.stderr.write(f"[RapidOCR] Variant {label} unavailable: {exc}\n")
                sys.stderr.flush()
        raise RuntimeError(f"All rapidocr variants failed: {last_err}")
    except ImportError:
        from rapidocr_onnxruntime import RapidOCR as LegacyRapidOCR

        eng = LegacyRapidOCR(use_cls=False, intra_op_num_threads=2, inter_op_num_threads=1)
        return eng, "rapidocr-onnxruntime", "legacy"


def _run_raw_ocr(engine, api_kind, img_bgr):
    """Run RapidOCR and normalize output to list of (x0, y0, x1, y1, text, score)."""
    items = []
    if api_kind == "v2":
        res = engine(img_bgr, use_det=True, use_cls=False, use_rec=True)
        boxes = getattr(res, "boxes", None)
        txts = getattr(res, "txts", None)
        scores = getattr(res, "scores", None)
        if boxes is None or txts is None or len(txts) == 0:
            return items
        for idx, txt in enumerate(txts):
            if not txt or not str(txt).strip():
                continue
            pts = np.asarray(boxes[idx], dtype=np.float32)
            x0 = float(np.min(pts[:, 0]))
            y0 = float(np.min(pts[:, 1]))
            x1 = float(np.max(pts[:, 0]))
            y1 = float(np.max(pts[:, 1]))
            sc = float(scores[idx]) if scores is not None and idx < len(scores) else 0.85
            items.append((x0, y0, x1, y1, str(txt).strip(), sc))
    else:
        res, _ = engine(img_bgr)
        if not res:
            return items
        for row in res:
            pts = np.asarray(row[0], dtype=np.float32)
            txt = str(row[1] or "").strip()
            sc = float(row[2]) if len(row) > 2 else 0.85
            if not txt:
                continue
            x0 = float(np.min(pts[:, 0]))
            y0 = float(np.min(pts[:, 1]))
            x1 = float(np.max(pts[:, 0]))
            y1 = float(np.max(pts[:, 1]))
            items.append((x0, y0, x1, y1, txt, sc))
    return items


def _run_crop_ocr(engine, api_kind, crop_bgr):
    """Run OCR on a cropped table-cell strip (padded with white margin for clean recognition)."""
    if crop_bgr is None or crop_bgr.size == 0:
        return []
    ch, cw = crop_bgr.shape[:2]
    if cw < 6 or ch < 6:
        return []
    pad = 8
    padded = cv2.copyMakeBorder(
        crop_bgr, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255)
    )
    # Try det+rec first on padded strip
    sub = _run_raw_ocr(engine, api_kind, padded)
    if sub:
        out = []
        for x0, y0, x1, y1, txt, sc in sub:
            out.append(
                (
                    max(0.0, x0 - pad),
                    max(0.0, y0 - pad),
                    min(float(cw), x1 - pad),
                    min(float(ch), y1 - pad),
                    txt,
                    sc,
                )
            )
        return out

    # Fallback: single-line recognition directly if crop is very narrow (e.g. single digit "1", "2", "18")
    if api_kind == "v2":
        try:
            res = engine(padded, use_det=False, use_cls=False, use_rec=True)
            txts = getattr(res, "txts", None)
            scores = getattr(res, "scores", None)
            if txts and str(txts[0]).strip():
                sc = float(scores[0]) if scores is not None and len(scores) > 0 else 0.80
                return [(0.0, 0.0, float(cw), float(ch), str(txts[0]).strip(), sc)]
        except Exception:
            pass
    return []


def _line_x_at(vl, y):
    y1 = float(vl.get("y1", 0))
    y2 = float(vl.get("y2", 0))
    x1 = float(vl.get("x1", 0))
    x2 = float(vl.get("x2", 0))
    dy = y2 - y1
    if abs(dy) < 1.0:
        return (x1 + x2) * 0.5
    t = max(0.0, min(1.0, (y - y1) / dy))
    return x1 + (x2 - x1) * t


def _line_y_at(hl, x):
    x1 = float(hl.get("x1", 0))
    x2 = float(hl.get("x2", 0))
    y1 = float(hl.get("y1", 0))
    y2 = float(hl.get("y2", 0))
    dx = x2 - x1
    if abs(dx) < 1.0:
        return (y1 + y2) * 0.5
    t = max(0.0, min(1.0, (x - x1) / dx))
    return y1 + (y2 - y1) * t


def _is_watermark_only(gray, x0, y0, x1, y1):
    """Reject faint light-gray watermark ghosts (e.g. 'panrb' / Garuda) that have zero real dark ink."""
    h, w = gray.shape[:2]
    ix0 = max(0, int(x0))
    iy0 = max(0, int(y0))
    ix1 = min(w, int(np.ceil(x1)))
    iy1 = min(h, int(np.ceil(y1)))
    if ix1 - ix0 < 4 or iy1 - iy0 < 4:
        return False
    patch = gray[iy0:iy1, ix0:ix1]
    # Real printed text always has a clear core of dark ink pixels (< 170)
    p05 = float(np.percentile(patch, 5))
    return p05 > 185.0


def _tighten_box_to_ink(gray, x0, y0, x1, y1):
    """
    Strip DBNet's unclip_ratio (+30-55% empty vertical/horizontal padding) AND any grazed
    horizontal/vertical table border strokes at the extreme box edges so RapidOCR's box height
    matches the TRUE printed ink height 1:1 (preventing oversized fonts & header overlap!).
    Works identically on white paper, light-gray headers, and dark-gray table headers.
    """
    h_img, w_img = gray.shape[:2]
    ix0 = max(0, int(np.floor(x0)))
    iy0 = max(0, int(np.floor(y0)))
    ix1 = min(w_img, int(np.ceil(x1)))
    iy1 = min(h_img, int(np.ceil(y1)))
    pw = ix1 - ix0
    ph = iy1 - iy0
    if pw < 6 or ph < 6:
        return x0, y0, x1, y1

    patch = gray[iy0:iy1, ix0:ix1]
    bg_luma = float(np.percentile(patch, 82))
    min_luma = float(np.percentile(patch, 2))
    contrast = bg_luma - min_luma
    if contrast < 24.0:
        return x0, y0, x1, y1

    ink_thresh = bg_luma - max(22.0, contrast * 0.36)
    ink = patch < ink_thresh

    # Ignore full-width horizontal border lines grazing the top/bottom 25% of DBNet unclip padding
    row_cov = ink.mean(axis=1)
    edge_h = max(3, int(ph * 0.28))
    for r in range(min(edge_h, ph)):
        if row_cov[r] > 0.78:
            ink[r, :] = False
    for r in range(max(0, ph - edge_h), ph):
        if row_cov[r] > 0.78:
            ink[r, :] = False

    # Ignore full-height vertical border lines grazing the left/right 18% of DBNet unclip padding
    col_cov = ink.mean(axis=0)
    edge_w = max(3, int(pw * 0.18))
    for c in range(min(edge_w, pw)):
        if col_cov[c] > 0.78:
            ink[:, c] = False
    for c in range(max(0, pw - edge_w), pw):
        if col_cov[c] > 0.78:
            ink[:, c] = False

    row_has = np.where(ink.any(axis=1))[0]
    col_has = np.where(ink.any(axis=0))[0]
    if row_has.size == 0 or col_has.size == 0:
        return x0, y0, x1, y1

    ty0 = iy0 + int(row_has[0])
    ty1 = iy0 + int(row_has[-1]) + 1
    tx0 = ix0 + int(col_has[0])
    tx1 = ix0 + int(col_has[-1]) + 1

    # Guard against degenerate over-trimming on single punctuation/dots
    if ty1 - ty0 < 4 or tx1 - tx0 < 3:
        return x0, y0, x1, y1
    return float(tx0), float(ty0), float(tx1), float(ty1)


def _split_crossing_boxes(engine, api_kind, img_bgr, gray, items, v_lines, h_lines):
    """
    If any RapidOCR detection box spans across a detected vertical or horizontal table border,
    crop each side cleanly and re-OCR individually so adjacent table columns NEVER merge!
    """
    if not items or (not v_lines and not h_lines):
        return items

    h_img, w_img = img_bgr.shape[:2]
    result = []

    for x0, y0, x1, y1, txt, sc in items:
        cy = (y0 + y1) * 0.5
        cx = (x0 + x1) * 0.5

        # 1. Check vertical table borders cutting strictly inside [x0 + 10, x1 - 10]
        v_cuts = []
        for vl in v_lines:
            if cy < float(vl.get("y1", 0)) - 6 or cy > float(vl.get("y2", 0)) + 6:
                continue
            bx = _line_x_at(vl, cy)
            if bx > x0 + 10 and bx < x1 - 10:
                v_cuts.append(bx)

        if v_cuts:
            v_cuts.sort()
            edges = [x0] + v_cuts + [x1]
            re_found = []
            for idx in range(len(edges) - 1):
                sx0 = int(max(0, np.floor(edges[idx] + (3 if idx > 0 else 0))))
                sx1 = int(min(w_img, np.ceil(edges[idx + 1] - (3 if idx < len(edges) - 2 else 0))))
                sy0 = int(max(0, np.floor(y0)))
                sy1 = int(min(h_img, np.ceil(y1)))
                if sx1 - sx0 < 8 or sy1 - sy0 < 6:
                    continue
                if _is_watermark_only(gray, sx0, sy0, sx1, sy1):
                    continue
                crop = img_bgr[sy0:sy1, sx0:sx1]
                sub_items = _run_crop_ocr(engine, api_kind, crop)
                for cx0, cy0, cx1, cy1, ctxt, csc in sub_items:
                    re_found.append((sx0 + cx0, sy0 + cy0, sx0 + cx1, sy0 + cy1, ctxt, csc))
            if re_found:
                result.extend(re_found)
                continue

        # 2. Check horizontal table borders cutting strictly inside the middle of [y0, y1]
        box_h = max(1.0, y1 - y0)
        h_margin = max(8.0, box_h * 0.25)
        h_cuts = []
        for hl in h_lines:
            if cx < float(hl.get("x1", 0)) - 6 or cx > float(hl.get("x2", 0)) + 6:
                continue
            by = _line_y_at(hl, cx)
            if by > y0 + h_margin and by < y1 - h_margin:
                h_cuts.append(by)

        if h_cuts:
            h_cuts.sort()
            edges = [y0] + h_cuts + [y1]
            re_found = []
            for idx in range(len(edges) - 1):
                sy0 = int(max(0, np.floor(edges[idx] + (3 if idx > 0 else 0))))
                sy1 = int(min(h_img, np.ceil(edges[idx + 1] - (3 if idx < len(edges) - 2 else 0))))
                sx0 = int(max(0, np.floor(x0)))
                sx1 = int(min(w_img, np.ceil(x1)))
                if sx1 - sx0 < 8 or sy1 - sy0 < 6:
                    continue
                if _is_watermark_only(gray, sx0, sy0, sx1, sy1):
                    continue
                crop = img_bgr[sy0:sy1, sx0:sx1]
                sub_items = _run_crop_ocr(engine, api_kind, crop)
                for cx0, cy0, cx1, cy1, ctxt, csc in sub_items:
                    re_found.append((sx0 + cx0, sy0 + cy0, sx0 + cx1, sy0 + cy1, ctxt, csc))
            if re_found:
                result.extend(re_found)
                continue

        result.append((x0, y0, x1, y1, txt, sc))

    return result


def _char_weight(ch):
    if ch in " iIl1.,;:|!'`":
        return 0.45
    if ch in "fjrt()-[]/":
        return 0.65
    if ch in "MW@%":
        return 1.35
    if ch.isupper():
        return 1.12
    return 1.0


def _split_line_to_words(x0, y0, x1, y1, text, score):
    """Convert a line box into proportional word boxes for exact layout & font matching."""
    clean = " ".join(text.split()).strip()
    if not clean:
        return []
    tokens = clean.split(" ")
    conf = round(max(0.0, min(100.0, float(score) * 100.0)), 1)
    line_w = max(2.0, x1 - x0)
    line_h = max(4.0, y1 - y0)

    if len(tokens) == 1:
        return [
            {
                "left": round(x0, 2),
                "top": round(y0, 2),
                "width": round(line_w, 2),
                "height": round(line_h, 2),
                "conf": conf,
                "text": tokens[0],
            }
        ]

    # Measure proportional advance weights across tokens + inter-word spaces
    space_w = 0.50
    tok_weights = [sum(_char_weight(c) for c in tok) for tok in tokens]
    total_w = sum(tok_weights) + space_w * (len(tokens) - 1)
    if total_w <= 0:
        total_w = float(len(clean))

    words = []
    cursor = 0.0
    for idx, tok in enumerate(tokens):
        tw = tok_weights[idx]
        wx = x0 + (cursor / total_w) * line_w
        ww = max(3.0, (tw / total_w) * line_w)
        words.append(
            {
                "left": round(wx, 2),
                "top": round(y0, 2),
                "width": round(ww, 2),
                "height": round(line_h, 2),
                "conf": conf,
                "text": tok,
            }
        )
        cursor += tw + space_w
    return words


def _process_request(engine, engine_label, api_kind, req):
    image_path = req.get("imagePath")
    if not image_path or not os.path.isfile(image_path):
        raise FileNotFoundError(f"Image not found: {image_path}")

    img_bgr = cv2.imread(image_path, cv2.IMREAD_COLOR)
    if img_bgr is None:
        raise ValueError(f"Failed to decode image: {image_path}")

    h_img, w_img = img_bgr.shape[:2]
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)

    v_lines = req.get("vLines") or []
    h_lines = req.get("hLines") or []

    raw_items = _run_raw_ocr(engine, api_kind, img_bgr)

    # Filter out faint watermark-only boxes & tighten DBNet unclip padding to true tight ink bounds!
    filtered = []
    for x0, y0, x1, y1, txt, sc in raw_items:
        if sc < 0.32 or _is_watermark_only(gray, x0, y0, x1, y1):
            continue
        tx0, ty0, tx1, ty1 = _tighten_box_to_ink(gray, x0, y0, x1, y1)
        filtered.append((tx0, ty0, tx1, ty1, txt, sc))

    # Split any box that crossed a detected table column or row border
    clean_items = _split_crossing_boxes(engine, api_kind, img_bgr, gray, filtered, v_lines, h_lines)

    words = []
    for x0, y0, x1, y1, txt, sc in clean_items:
        tx0, ty0, tx1, ty1 = _tighten_box_to_ink(gray, x0, y0, x1, y1)
        words.extend(_split_line_to_words(tx0, ty0, tx1, ty1, txt, sc))

    return {
        "ok": True,
        "engine": engine_label,
        "width": int(w_img),
        "height": int(h_img),
        "words": words,
    }


def main():
    args = set(sys.argv[1:])

    if "--check" in args:
        try:
            try:
                import rapidocr  # noqa: F401
                pkg = "rapidocr"
            except ImportError:
                import rapidocr_onnxruntime  # noqa: F401
                pkg = "rapidocr_onnxruntime"
            import onnxruntime  # noqa: F401

            print(json.dumps({"ok": True, "package": pkg}), flush=True)
            sys.exit(0)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}), flush=True)
            sys.exit(1)

    engine, engine_label, api_kind = _build_engine()

    if "--warmup" in args:
        # Run a tiny dummy inference so ONNX Runtime verifies all weights right at build time
        dummy = np.full((64, 240, 3), 255, dtype=np.uint8)
        cv2.putText(dummy, "KOMPRESS PRO 2026", (10, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 2)
        res = _run_raw_ocr(engine, api_kind, dummy)
        print(
            json.dumps(
                {
                    "ok": True,
                    "engine": engine_label,
                    "sample": [r[4] for r in res],
                }
            ),
            flush=True,
        )
        sys.exit(0)

    # Announce readiness to Node.js parent
    print(json.dumps({"ready": True, "engine": engine_label}), flush=True)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("cmd") == "quit":
                print(json.dumps({"id": req_id, "ok": True, "bye": True}), flush=True)
                break
            out = _process_request(engine, engine_label, api_kind, req)
            out["id"] = req_id
            print(json.dumps(out, ensure_ascii=False), flush=True)
        except Exception as exc:
            sys.stderr.write(traceback.format_exc() + "\n")
            sys.stderr.flush()
            print(
                json.dumps({"id": req_id, "ok": False, "error": str(exc)}),
                flush=True,
            )


if __name__ == "__main__":
    main()
