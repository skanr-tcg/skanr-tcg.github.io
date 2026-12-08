"""Cardmarket expansion of each product, from Cardmarket's public product list (same files as the price guide).

The export writes it in the "idExpansion" column: the listing tool (BetterCardMarket / SkanR extension) then opens
the exact Cardmarket expansion of every card, whatever the set is called in the card database (French Pokémon set
names, Scryfall Magic set names, reprint sets...). Only catalogue facts: no account data.

Games: Magic 1, Yu-Gi-Oh 3, Pokémon 6, One Piece 18, Riftbound 22.
"""
import json, os, re, urllib.request

URL = "https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_{}.json"


def products(game_id, cache=None):
    """Cardmarket single products of a game: [{"idProduct", "idExpansion", "name", ...}]."""
    name = f"cm_singles_{game_id}.json"
    if cache and os.path.exists(os.path.join(cache, name)):
        return json.load(open(os.path.join(cache, name), encoding="utf-8"))["products"]
    req = urllib.request.Request(URL.format(game_id), headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=180).read()
    if cache:
        os.makedirs(cache, exist_ok=True)
        open(os.path.join(cache, name), "wb").write(raw)
    return json.loads(raw)["products"]


ASIAN = re.compile(r"Japanese|Non-English|Asia|Korean|Chinese|Asian|\bOCG\b|Simplified|Traditional|Thai|Indonesian", re.I)


def asian_expansions(game_id, cache=None):
    """Cardmarket expansions of the Asian card game (OCG, Japanese, Korean, Chinese...): named so by most of their sealed
    products. A card bought in French or English cannot be listed there (other languages only)."""
    name = f"cm_nonsingles_{game_id}.json"
    if cache and os.path.exists(os.path.join(cache, name)):
        prods = json.load(open(os.path.join(cache, name), encoding="utf-8"))["products"]
    else:
        req = urllib.request.Request(URL.format(game_id).replace("products_singles", "products_nonsingles"), headers={"User-Agent": "Mozilla/5.0"})
        raw = urllib.request.urlopen(req, timeout=180).read()
        if cache:
            os.makedirs(cache, exist_ok=True); open(os.path.join(cache, name), "wb").write(raw)
        prods = json.loads(raw)["products"]
    names = {}
    for p in prods:
        names.setdefault(p["idExpansion"], []).append(p["name"])
    return {x for x, ns in names.items() if sum(bool(ASIAN.search(n)) for n in ns) >= 0.5 * len(ns)}


def used_ids(prints):
    """Every Cardmarket product id a database uses (an entry's 4th value: an id or a list of candidate ids)."""
    out = set()
    for lst in prints.values():
        for e in lst:
            v = e[3] if len(e) > 3 else 0
            out.update(v if isinstance(v, list) else ([v] if v else []))
    return out


def exp_map(game_id, prints, cache=None, prods=None):
    """{"idProduct": idExpansion} for the products the database uses."""
    used = used_ids(prints)
    return {str(p["idProduct"]): p["idExpansion"] for p in (prods if prods is not None else products(game_id, cache)) if p["idProduct"] in used}
