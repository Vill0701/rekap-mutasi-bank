# Dump referensi pdfplumber 0.11.5 (Python 3.8) untuk dibandingkan dengan port JS.
import sys, json
import pdfplumber

KEYS_CHAR = ["text", "x0", "x1", "top", "bottom", "doctop", "y0", "y1", "width", "height", "upright", "size", "adv"]
KEYS_GEOM = ["x0", "x1", "top", "bottom", "doctop", "y0", "y1", "width", "height", "pts"]


def pick(o, keys):
    return {k: o[k] for k in keys}


def safe(fn):
    try:
        return {"ok": fn()}
    except Exception as e:
        return {"err": type(e).__name__ + ": " + str(e)}


out = []
with pdfplumber.open(sys.argv[1]) as pdf:
    for pg in pdf.pages:
        d = {
            "page_number": pg.page_number,
            "width": pg.width,
            "height": pg.height,
            "bbox": list(pg.bbox),
            "initial_doctop": pg.initial_doctop,
        }
        d["chars"] = [pick(c, KEYS_CHAR) for c in pg.chars]
        for k in ["lines", "rects", "curves"]:
            d[k] = [pick(o, KEYS_GEOM) for o in getattr(pg, k)]
        d["text"] = safe(lambda: pg.extract_text())
        d["text_flow25"] = safe(lambda: pg.extract_text(use_text_flow=True, y_tolerance=25))
        d["words"] = safe(lambda: [pick(w, ["text", "x0", "x1", "top", "bottom"]) for w in pg.extract_words()])
        d["tables_default"] = safe(lambda: pg.extract_tables())
        d["tables_textflow"] = safe(lambda: pg.extract_tables({"text_use_text_flow": True}))
        d["tables_text_text"] = safe(lambda: pg.extract_tables({"vertical_strategy": "text", "horizontal_strategy": "text"}))
        out.append(d)
json.dump(out, sys.stdout)
