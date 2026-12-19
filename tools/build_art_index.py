"""Keep an artwork index (app/models/index-<game>.*) in step with the game's card base, for Riftbound, One Piece, Pokémon (and Pokémon JP), Naruto Mythos, Magic.
(Yu-Gi-Oh has its own script, build_visual_index.py: its index is keyed by card id, not by image.)

The app looks a recognised artwork up by its card index in the base ("ids"). The base is rebuilt each night and
sorted by name, so a new set shifts the indexes of the cards after its new ones. Each vector of the index is
therefore stored with its card image file name ("keys", unique per card); each run this script:
  - gives every vector the index its card has in tonight's base (cards gone from the base are dropped),
  - computes the fingerprint of the cards that are not in the index yet: card image from the base's image site,
    art area cut (GAMES[game]["art"]), model app/models/card-embed-ygo.onnx (the Yu-Gi-Oh model works as is on
    these artworks). The cut artworks are kept in --art (a folder of the card-images branch): downloaded once.
With no index yet (or another art box) the whole index is built: run it once on the PC, then commit the index.
The index carries a short hash in index-<game>.json: phones download index-<game>.bin again only when it changed.
If an image cannot be downloaded, the card is left out and tried again on the next run.

Usage: python tools/build_art_index.py --game rb|op|pk|pj|nm|mg --data app/data/riftbound.json --models app/models --art imgrepo/art-rb
       [--no-download] [--max N] [--full DIR (also keep the whole card images, for tests)]
Needs: numpy, pillow, onnxruntime.
"""
import argparse, base64, hashlib, io, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

GAMES = {
    # art: artwork inside the card (x, y, width, height), fractions; query: added to the image address
    "rb": {"art": [0.08, 0.12, 0.84, 0.40], "query": "?w=512&fm=jpg&q=90", "threads": 4},
    # One Piece: the images carry a big "SAMPLE" across 40–58 % of the height: the box stays above it
    "op": {"art": [0.05, 0.08, 0.88, 0.32], "query": "", "threads": 3},
    # alt: when TCGdex has no picture (promos, galleries, trainer kits…), the second one the app shows too (cards[i][3],
    # tools/build_pokemon.py): pokemontcg.io "base2/20" or TCGplayer "tcg:<product>" (app.js pkAlt); ~1 300 cards had none
    "pk": {"art": [0.10, 0.12, 0.80, 0.38], "query": "/high.jpg", "threads": 4, "rotate": True,   # image keys are paths: en/base/base4/1
           "alt": 3, "alt_url": lambda a: f"https://tcgplayer-cdn.tcgplayer.com/product/{a[4:]}_200w.jpg" if a.startswith("tcg:")
           else f"https://images.pokemontcg.io/{a}.png"},
    # Pokémon JP (tools/build_pokemon_jp.py): same card layout; keys "l:SV4a/SV4a_360" (Limitless, 274 px picture: enough for
    # the 224 px model), "p:311/Bulbasaur.EXP.1.37251" (Pokellector, 278 px) or "t:ja/SV/SV4a/360" (TCGdex)
    # alt: the second picture (Bulbapedia, tools/import_pj_bulbapedia.py) when the first one is missing
    "pj": {"art": [0.10, 0.12, 0.80, 0.38], "query": "", "threads": 4, "rotate": True, "alt": 3,
           "url": lambda base, k: f"https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/{k[2:]}_R_JP_SM.png" if k.startswith("l:")
           else f"https://den-cards.pokellector.com/{k[2:]}.thumb.png" if k.startswith("p:")   # oldest sets (Pokellector)
           else f"https://archives.bulbagarden.net/media/upload/{k[2:]}" if k.startswith("b:")   # Bulbapedia
           else f"https://images.pokemontcg.io/{k[2:]}.png" if k.startswith("g:")   # international reprint (same artwork)
           else f"https://assets.tcgdex.net/{k[2:]}/high.jpg"},
    # NARUTO Mythos: a big "SAMPLE" across 44–56 % of the height: the box stays between the name and it.
    # Landscape cards (Missions, some Attachments) do not fit a portrait box: left out for now.
    # alt: column of the card row with another picture of the same card (French), tried when the first one is missing
    "nm": {"art": [0.12, 0.17, 0.76, 0.26], "query": "", "threads": 4, "portrait_only": True, "alt": 5},
    # Magic: ~51 000 artworks (one per picture, reprints share it). Image keys are Scryfall picture ids (path rebuilt
    # here as in the app); crops kept at the model's size (224 × 224) so the card-images branch stays small.
    "mg": {"art": [0.10, 0.13, 0.80, 0.40], "query": "", "threads": 6, "crop_size": 224, "rotate": True,
           "url": lambda base, k: f"{base}front/{k[0]}/{k[1]}/{k}.jpg"},
}
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def fname(key):
    """File name for an image key (a file name, or a path for Pokémon)."""
    return re.sub(r"\.(jpe?g|png|webp)$", "", re.sub(r"[^\w.-]", "_", key)) + ".jpg"


SLOW = {"archives.bulbagarden.net": 1.0}   # seconds between two downloads from these sites (Bulbapedia asks for a slow pace)
_slow_lock, _slow_last = threading.Lock(), {}


def pace(url):
    host = urllib.parse.urlsplit(url).hostname or ""
    if host in SLOW:
        with _slow_lock:
            wait = _slow_last.get(host, 0) + SLOW[host] - time.time()
            if wait > 0:
                time.sleep(wait)
            _slow_last[host] = time.time()


def fetch(key, url, a, art, alt=None):
    """The card's cut artwork (PIL image) or None. alt: another address of the same card, if the first one is missing."""
    path = os.path.join(a.art, fname(key))
    if os.path.exists(path):
        return Image.open(path).convert("RGB")
    if a.no_download:
        return None
    full = os.path.join(a.full, fname(key)) if a.full else None
    try:
        if full and os.path.exists(full):
            img = Image.open(full).convert("RGB")
        elif not url.startswith("http"):     # picture kept in the repository (One Piece DON!!: app/op-don)
            img = Image.open(url).convert("RGB")
        else:
            pace(url)
            req = urllib.request.Request(url, headers={"User-Agent": "card-scanner-index/1.0 (one-time download, self-hosted)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                img = Image.open(io.BytesIO(r.read())).convert("RGB")
            if img.width > 512:
                img = img.resize((512, round(img.height * 512 / img.width)), Image.BICUBIC)
            if full:
                img.save(full, quality=90)
            time.sleep(0.1)
    except urllib.error.HTTPError as e:
        if e.code in (403, 404) and alt:        # Limitless answers 403 for a picture it does not have
            a.missing.add(key + "|alt")      # the other picture is tried once only
            return fetch(key, alt, a, art)
        if e.code in (403, 404):             # no image on the site: not asked again (list kept in --art)
            a.missing.add(key)
        print("téléchargement impossible", key, e)
        return None
    except Exception as e:  # network hiccup: tried again on the next run
        print("téléchargement impossible", key, e)
        return None
    w, h = img.size
    if w > h and GAMES[a.game].get("portrait_only"):   # landscape card: not indexed (kept in the missing list)
        a.missing.update((key, key + "|alt"))
        return None
    cut = img.crop((w * art[0], h * art[1], w * (art[0] + art[2]), h * (art[1] + art[3])))
    if GAMES[a.game].get("crop_size"):
        n = GAMES[a.game]["crop_size"]; cut = cut.resize((n, n), Image.BILINEAR)
    cut.save(path, quality=92)
    return cut


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", required=True, choices=sorted(GAMES))
    ap.add_argument("--data", required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--art", required=True)
    ap.add_argument("--full")
    ap.add_argument("--max", type=int, default=1000, help="downloads per run at most")
    ap.add_argument("--no-download", action="store_true")
    a = ap.parse_args()
    g = GAMES[a.game]; art = g["art"]
    a.art = os.path.join(a.art, "box-" + hashlib.sha1(json.dumps(art).encode()).hexdigest()[:6])  # crops of this box
    os.makedirs(a.art, exist_ok=True)
    if a.full:
        os.makedirs(a.full, exist_ok=True)

    jpath, bpath = os.path.join(a.models, f"index-{a.game}.json"), os.path.join(a.models, f"index-{a.game}.bin")
    meta = json.load(open(jpath)) if os.path.exists(jpath) else {}
    dim = meta.get("dim", 256)
    keys = meta.get("keys", []) if meta.get("art") == art else []    # another art box: build it all again
    vecs = np.fromfile(bpath, dtype=np.float16).reshape(-1, dim)[: len(keys)] if keys else np.zeros((0, dim), np.float16)
    # rotate (big indexes: Pokémon, Magic): vectors stored turned by an orthonormal matrix R (meta "rot", float32, base64)
    # whose first rows are the main axes of the index. Scores are unchanged (q.x = Rq.Rx); the app sorts every card on
    # the first 64 numbers, then scores the best 300 in full: ~4 times less work (Magic on the iPhone: ~130 ms a frame
    # in full). Measured on 600 fake photos: same first card as the full search for all those above the thresholds.
    rot = np.frombuffer(base64.b64decode(meta["rot"]), np.float32).reshape(dim, dim) if meta.get("rot") and keys else None
    data = json.load(open(a.data, encoding="utf-8"))
    url = g.get("url") or (lambda base, k: base + k + g["query"])
    # "@don/<id>.webp": One Piece DON!! pictures kept in the repository (tools/import_op_don.py), not on the image site
    web, root = url, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app")
    # "@alt/<id>.webp": One Piece artworks the card list lacks, kept in the repository too (tools/import_op_alt.py)
    url = lambda base, k: os.path.join(root, "op-don", k[5:]) if k.startswith("@don/") else os.path.join(root, "op-alt", k[5:]) if k.startswith("@alt/") else web(base, k)
    pos = {c[2]: i for i, c in enumerate(data["cards"]) if len(c) > 2 and c[2]}
    ac = g.get("alt")
    alt_url = g.get("alt_url") or (lambda k: web(data["img"], k))   # same address rule, unless the game has its own
    alt = {c[2]: alt_url(c[ac]) for c in data["cards"] if ac and len(c) > ac and c[ac] and len(c) > 2 and c[2]}

    keep = [k for k, key in enumerate(keys) if key in pos]
    gone = len(keys) - len(keep)
    keys, vecs = [keys[k] for k in keep], vecs[keep]
    known = set(keys)
    missing_log = os.path.join(a.art, "missing.txt")
    a.missing = set(open(missing_log, encoding="utf-8").read().split()) if os.path.exists(missing_log) else set()
    # a missing picture with another one not tried yet (built before the alt column existed): tried again
    new = [key for key in pos if key not in known and (key not in a.missing or (key in alt and key + "|alt" not in a.missing))]
    print(f"{len(keys)} cartes gardées dans l'index ({gone} retirées), {len(new)} nouvelles")

    if new:
        import onnxruntime as ort
        sess = ort.InferenceSession(os.path.join(a.models, "card-embed-ygo.onnx"), providers=["CPUExecutionProvider"])
        todo = [k for k in new if os.path.exists(os.path.join(a.art, fname(k))) or k.startswith("@")]
        todo += [k for k in new if k not in set(todo)][: a.max]           # downloads: --max per run
        added = []
        for s in range(0, len(todo), 64):
            part = todo[s: s + 64]
            with ThreadPoolExecutor(g["threads"]) as ex:
                imgs = list(ex.map(lambda k: fetch(k, url(data["img"], k), a, art, alt.get(k)), part))
            batch = [((np.asarray(im.resize((224, 224), Image.BILINEAR), np.float32) / 255.0 - MEAN) / STD).transpose(2, 0, 1)
                     for im in imgs if im is not None]
            if batch:
                v = sess.run(None, {"image": np.stack(batch)})[0]
                v = v / np.linalg.norm(v, axis=1, keepdims=True)
                added.append((v @ rot.T if rot is not None else v).astype(np.float16))
                keys.extend(k for k, im in zip(part, imgs) if im is not None)
            print(f"  {min(s + 64, len(todo))}/{len(todo)}", flush=True)
        if added:
            vecs = np.concatenate([vecs] + added)

    open(missing_log, "w", encoding="utf-8").write("\n".join(sorted(a.missing)))
    if g.get("rotate") and rot is None and len(vecs):     # first time: main axes of the index, every vector turned
        rot = np.linalg.svd(vecs.astype(np.float32), full_matrices=False)[2].astype(np.float32)
        vecs = (vecs.astype(np.float32) @ rot.T).astype(np.float16)
    index = vecs.astype(np.float16)
    raw = index.tobytes()
    index.tofile(bpath)
    out = {"dim": dim, "ids": [pos[k] for k in keys], "keys": keys, "art": art, "hash": hashlib.sha1(raw).hexdigest()[:10]}
    if rot is not None:
        out["rot"] = base64.b64encode(rot.astype(np.float32).tobytes()).decode()
    json.dump(out, open(jpath, "w"))
    print(f"index {a.game} : {len(keys)} cartes sur {len(pos)}, {len(raw) / 1e6:.1f} Mo, version {out['hash']}")


if __name__ == "__main__":
    sys.exit(main())
