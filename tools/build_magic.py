"""Build the Magic: The Gathering card database used by the web app.

Sources (downloaded fresh unless --cache is given):
  - Scryfall "Default Cards" bulk file (one line per card, every printing in English or in its only printed
    language): name, set, collector number, rarity, picture and the Cardmarket product id of each printing
  - Cardmarket price guide for Magic (idGame 1)

Output: app/data/magic.json, same shape as pokemon.json:
  {"v", "img": picture address prefix, "cards": [[name, "", picture id]], "sets": [...],
   "setInfo": [[release date, 1 = minor printing (The List, promo, memorabilia, token)]] (same order as "sets"),
   "prints": {"M21-123": [[cardIdx, setIdx, rarity, cmId]]}, "prices": {"cmId": [trend, low, avg7, avg1]}}
Only paper printings that Cardmarket sells (with a product id), without Art Series cards (their artwork is the
card's own: the artwork scanner would hesitate between the two).
One card entry per artwork (name + Scryfall illustration id): reprints with the same picture share it, so the
artwork index (tools/build_art_index.py --game mg) holds each picture once; the set code read on the card, or
the "Édition" setting, then picks the printing.
The key is the set code and the collector number printed at the bottom left ("0123 R / M21 • EN" -> M21-123).

Usage: python tools/build_magic.py [--out app/data/magic.json] [--cache DIR]
"""
import argparse, datetime, gzip, io, json, os, re, sys, urllib.request
from cm_exp import exp_map

BULK = "https://api.scryfall.com/bulk-data/default-cards"
CM_PRICES = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json"
IMG = "https://cards.scryfall.io/normal/"
UA = {"User-Agent": "card-scanner-data/1.0", "Accept": "application/json"}
HERE = os.path.dirname(os.path.abspath(__file__))
RARITY_FR = {"common": "Commune", "uncommon": "Peu commune", "rare": "Rare", "mythic": "Mythique",
             "special": "Spéciale", "bonus": "Bonus"}
# printings a scanned card is seldom from (The List, promos, memorabilia, tokens): chosen last when the set is guessed
MINOR_TYPES = {"promo", "memorabilia", "token"}
MINOR_SETS = {"plst"}
QUALITY = {"highres_scan": 3, "lowres": 2, "placeholder": 1, "missing": 0}


def download(url, cache, name):
    p = os.path.join(cache, name) if cache else None
    if p and os.path.exists(p):
        return open(p, "rb").read()
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=900) as r:
        raw = r.read()
    if p:
        os.makedirs(cache, exist_ok=True)
        open(p, "wb").write(raw)
    return raw


def picture(c):
    """Picture id (front picture IMG + "front/0/0/<id>.jpg": the app and the index script rebuild the path) and its quality."""
    uris = c.get("image_uris") or ((c.get("card_faces") or [{}])[0].get("image_uris")) or {}
    m = re.fullmatch(re.escape(IMG) + r"front/(\w)/(\w)/([0-9a-f-]{36})\.jpg", (uris.get("normal") or "").split("?")[0])
    return (m.group(3) if m and m.group(3)[:2] == m.group(1) + m.group(2) else ""), QUALITY.get(c.get("image_status"), 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(HERE, "..", "app", "data", "magic.json"))
    ap.add_argument("--cache", help="folder to reuse downloaded sources (local dev)")
    a = ap.parse_args()

    meta = json.loads(download(BULK, None, None))
    raw = download(meta.get("jsonl_download_uri") or meta["download_uri"], a.cache, "mg_default.jsonl.gz")
    lines = gzip.open(io.BytesIO(raw), "rt", encoding="utf-8") if raw[:2] == b"\x1f\x8b" else io.StringIO(raw.decode("utf-8"))

    rows = []
    for line in lines:
        line = line.strip().rstrip(",")
        if not line.startswith("{"):
            continue                                   # "[" / "]" of the older bulk format
        c = json.loads(line)
        if "paper" not in c.get("games", []) or not c.get("cardmarket_id") or c.get("layout") == "art_series":
            continue
        path, q = picture(c)
        if not path:
            continue
        rows.append(c | {"_img": path, "_q": q})
    # foreign-only printings (Japanese Chronicles, Chinese Global Series...) with the artwork of an English one: left out,
    # else the scan could pick them for an English card (and Cardmarket only takes their language there)
    english_art = {c.get("illustration_id") for c in rows if c.get("lang", "en") == "en"}
    rows = [c for c in rows if c.get("lang", "en") == "en" or not c.get("illustration_id") or c["illustration_id"] not in english_art]
    # oldest sets first: a card's artwork entry takes the picture of its best scan (the newest one on a tie)
    rows.sort(key=lambda c: (c.get("released_at") or "", c["set"], c["collector_number"]))

    cards, card_idx, setnames, set_idx, prints, setinfo = [], {}, [], {}, {}, []
    for c in rows:
        art = (c["name"], c.get("illustration_id") or c["id"])
        if art not in card_idx:
            card_idx[art] = len(cards); cards.append([c["name"], "", c["_img"], c["_q"]])
        elif c["_q"] >= cards[card_idx[art]][3]:
            cards[card_idx[art]][2:4] = [c["_img"], c["_q"]]
        sn = c.get("set_name") or c["set"].upper()
        if sn not in set_idx:
            set_idx[sn] = len(setnames); setnames.append(sn)
            # rows sorted by date: the first card of a set gives its release date
            setinfo.append([c.get("released_at") or "", int(c.get("set_type") in MINOR_TYPES or c["set"] in MINOR_SETS)])
        key = f"{c['set'].upper()}-{c['collector_number'].upper()}"
        entry = [card_idx[art], set_idx[sn], RARITY_FR.get(c.get("rarity"), "Carte"), c["cardmarket_id"]]
        if entry not in prints.setdefault(key, []):
            prints[key].append(entry)
    for card in cards:
        del card[3]

    guide = {g["idProduct"]: g for g in json.loads(download(CM_PRICES, a.cache, "mg_pg1.json"))["priceGuides"]}
    prices = {}
    for lst in prints.values():
        for e in lst:
            g = guide.get(e[3])
            if g:
                prices[str(e[3])] = [g.get("trend") or g.get("trend-foil"), g.get("low") or g.get("low-foil"),
                                     g.get("avg7") or g.get("avg7-foil"), g.get("avg1") or g.get("avg1-foil")]

    out = {"v": datetime.date.today().isoformat(), "img": IMG, "cards": cards, "sets": setnames, "setInfo": setinfo, "prints": prints, "prices": prices,
           "exp": exp_map(1, prints, a.cache)}   # Cardmarket expansion of each product (export column idExpansion)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    n = sum(len(l) for l in prints.values())
    print(f"magic: printings {n} | artworks {len(cards)} | sets {len(setnames)} | codes {len(prints)} | prices {len(prices)} | "
          f"{os.path.getsize(a.out) // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
