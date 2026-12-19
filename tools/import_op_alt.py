"""Bonne illustration pour chaque version One Piece, d'après les images Cardmarket (une par produit).

La liste de cartes (optcgapi) et Cardmarket ne rangent pas les versions dans le même ordre, et Cardmarket vend des
illustrations que la liste n'a pas (promos, réimpressions illustrées autrement). Ce script compare l'illustration de
chaque produit Cardmarket (dossier « Nom [idProduct].jpg », le même que pour import_op_don.py) aux images de la base :
  - même illustration qu'une image du même code -> le produit est relié à cette image ;
  - aucune image ressemblante -> illustration absente de la base : son image est gardée dans app/op-alt/<id>.webp
    (une par illustration ; les produits à l'illustration identique partagent la même).
Résultat : tools/op_art_links.json {"idProduct": "clé d'image"}, appliqué par build_onepiece.py. Au scan, l'appli ne
propose alors que les versions de l'illustration reconnue, et le CSV porte l'identifiant de cette version.

Usage (sur le PC, Python avec numpy, pillow, onnxruntime) :
  python tools/import_op_alt.py "<dossier script images cm>"     (à refaire quand de nouvelles extensions sortent)
Lit app/data/onepiece.json et l'index d'illustrations app/models/index-op.* (mêmes réglages que build_art_index.py).
"""
import glob, json, os, re, sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "..", "app")
OUT_DIR = os.path.join(APP, "op-alt")
LINKS = os.path.join(HERE, "op_art_links.json")
ART = [0.05, 0.08, 0.88, 0.32]          # cadre de l'illustration One Piece (build_art_index.py)
SAME = 0.8                              # au-dessus : même illustration (tampon, « Pre-Errata », langue…) ; mesuré
WIDTH = 300
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def main():
    src = sys.argv[1]
    import onnxruntime as ort
    files = {}
    for p in glob.glob(os.path.join(src, "images", "*", "*.jpg")):
        m = re.search(r"\[(\d+)\]\.jpg$", p)
        if m:
            files[int(m.group(1))] = p
    d = json.load(open(os.path.join(APP, "data", "onepiece.json"), encoding="utf-8"))
    cards = d["cards"]
    meta = json.load(open(os.path.join(APP, "models", "index-op.json")))
    if meta.get("art") != ART:
        sys.exit("l'index One Piece n'a pas le même cadre d'illustration : refaire build_art_index.py d'abord")
    V = np.fromfile(os.path.join(APP, "models", "index-op.bin"), dtype=np.float16).reshape(-1, meta["dim"]).astype(np.float32)
    ivec = {k: V[i] for i, k in enumerate(meta["keys"])}

    want = sorted({r[3] for k, rows in d["prints"].items() if not k.startswith("DON-") for r in rows if isinstance(r[3], int) and r[3] in files})
    sess = ort.InferenceSession(os.path.join(APP, "models", "card-embed-ygo.onnx"), providers=["CPUExecutionProvider"])
    vec = {}
    for s in range(0, len(want), 64):
        part, batch = want[s: s + 64], []
        for i in part:
            im = Image.open(files[i]).convert("RGB"); w, h = im.size
            cut = im.crop((w * ART[0], h * ART[1], w * (ART[0] + ART[2]), h * (ART[1] + ART[3]))).resize((224, 224), Image.BILINEAR)
            batch.append(((np.asarray(cut, np.float32) / 255.0 - MEAN) / STD).transpose(2, 0, 1))
        v = sess.run(None, {"image": np.stack(batch)})[0]
        vec.update(zip(part, v / np.linalg.norm(v, axis=1, keepdims=True)))
        print(f"  {min(s + 64, len(want))}/{len(want)}", flush=True)

    os.makedirs(OUT_DIR, exist_ok=True)
    links, alt_n, kept = {}, 0, set()
    for code, rows in d["prints"].items():
        if code.startswith("DON-"):
            continue
        keys = sorted({cards[r[0]][2] for r in rows if cards[r[0]][2] in ivec})
        alts = []                                     # [(vecteur, clé)] des illustrations absentes de la base, pour ce code
        # celles des passages précédents (déjà dans l'index), comparées sur l'image Cardmarket qui les a créées :
        # l'index (image recadrée, réduite) note un peu moins haut, et un nouveau passage en ferait des doublons
        for k in keys:
            j = int(k[5:].split(".")[0]) if k.startswith("@alt/") else None
            if j in vec:
                alts.append((vec[j], k))
        for r in rows:
            i = r[3]
            if i not in vec:
                continue
            sc = {k: float(vec[i] @ ivec[k]) for k in keys}
            best = max(sc, key=sc.get) if sc else None
            if best and sc[best] >= SAME:
                links[str(i)] = best
                if best.startswith("@alt/"):          # illustration ajoutée lors d'un passage précédent : à garder
                    kept.add(best[5:])
                continue
            hit = next((k for v, k in alts if float(vec[i] @ v) >= SAME), None)
            if not hit:
                hit = f"@alt/{i}.webp"; alts.append((vec[i], hit))
                img = Image.open(files[i]).convert("RGB")
                img.resize((WIDTH, round(img.height * WIDTH / img.width)), Image.BICUBIC).save(os.path.join(OUT_DIR, f"{i}.webp"), quality=82)
                alt_n += 1
            links[str(i)] = hit; kept.add(hit[5:])
    for f in os.listdir(OUT_DIR):                     # illustrations qui ne servent plus
        if f.endswith(".webp") and f not in kept:
            os.remove(os.path.join(OUT_DIR, f))
    with open(LINKS, "w", encoding="utf-8") as f:     # un produit par ligne : différences lisibles
        f.write("{\n" + ",\n".join(f"{json.dumps(k)}:{json.dumps(v)}" for k, v in sorted(links.items(), key=lambda kv: int(kv[0]))) + "\n}\n")
    size = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in os.listdir(OUT_DIR))
    print(f"{len(links)} produits reliés à une illustration ; {alt_n} illustrations ajoutées dans app/op-alt ({size // 1024} Ko) ; "
          f"sans image Cardmarket : {sum(1 for rows in d['prints'].values() for r in rows if r[3] and r[3] not in vec)}")


if __name__ == "__main__":
    sys.exit(main())
