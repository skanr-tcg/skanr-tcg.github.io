"""Images des cartes DON!! de One Piece, prises dans un dossier d'images Cardmarket classées par extension.

Les DON!! n'ont pas de code imprimé : le scanner les reconnaît à leur illustration seule, et build_onepiece.py
les ajoute à la base quand leur image est dans app/op-don/ (une image par produit Cardmarket : <idProduct>.webp).

Le dossier source vient d'un script de téléchargement (fichiers « Nom [idProduct].jpg », un sous-dossier par
extension) et de l'export Cardmarket One Piece qui l'accompagne : seules les DON!! des éditions internationales
sont gardées (pas « Non-English » / « -JP »), ni les lots (« 10x Gold Don!! … Set »).

Usage : python tools/import_op_don.py "<dossier script images cm>"   (à refaire quand de nouvelles DON!! sortent)
"""
import csv, glob, os, re, sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "app", "op-don")
DON = re.compile(r"^\s*DON!!", re.I)
WIDTH = 300


def main():
    src = sys.argv[1]
    csvs = sorted(glob.glob(os.path.join(src, "export-OnePiece-*.csv")))
    if not csvs:
        sys.exit("pas d'export-OnePiece-*.csv dans " + src)
    rows = list(csv.DictReader(open(csvs[-1], encoding="utf-8")))
    want = {int(r["cardmarketId"]) for r in rows if DON.match(r["name"])
            and "Non-English" not in r["expansion"] and not r["expansionCode"].endswith("-JP")}
    found = {}
    for root, _, files in os.walk(os.path.join(src, "images")):
        for f in files:
            m = re.search(r"\[(\d+)\]\.\w+$", f)
            if m and int(m.group(1)) in want:
                found[int(m.group(1))] = os.path.join(root, f)
    os.makedirs(OUT, exist_ok=True)
    added = 0
    for pid, path in sorted(found.items()):
        out = os.path.join(OUT, f"{pid}.webp")
        if os.path.exists(out):
            continue
        im = Image.open(path).convert("RGB")
        if im.width > WIDTH:
            im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
        im.save(out, "WEBP", quality=82, method=6)
        added += 1
    size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f"DON!! : {len(want)} produits, {len(found)} images trouvées, {added} ajoutées, "
          f"{len(os.listdir(OUT))} dans app/op-don ({size // 1024} Ko) ; sans image : {sorted(want - set(found))}")


if __name__ == "__main__":
    main()
