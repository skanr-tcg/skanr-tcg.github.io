"""Build the One Piece card database used by the web app.

Sources (downloaded fresh unless --cache is given):
  - optcgapi.com: every card of the booster sets and starter decks, with its versions
    (normal, parallel / alternate art, manga, SP, reprint) and their pictures
  - Cardmarket public product lists + price guide for One Piece (idGame 18). Cardmarket sells the
    Japanese / Asian prints as separate products (their sealed products say "Non-English" or
    "Asia Region Legal"): only the international (English, French…) products are used.

Output: app/data/onepiece.json, same shape as cards.json:
  {"v", "img": picture address prefix, "cards": [[name, "", picture]], "sets": [...],
   "prints": {"OP12-118": [[cardIdx, setIdx, rarity, cmId, 1]]}, "prices": {"cmId": [trend, low, avg7]},
   "exp": {"cmId": Cardmarket idExpansion}}
Every version points to exactly one Cardmarket product: the versions of a code are paired with the products
expansion by expansion (a card-list set -> the Cardmarket expansion sharing the most codes with it).
"""
import argparse, collections, datetime, html, json, os, re, sys, time, urllib.request

OPTCG = "https://optcgapi.com/api/{}/"
IMG = "https://optcgapi.com/media/static/Card_Images/"
CM_SINGLES = "https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json"
CM_SEALED = "https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_18.json"
CM_PRICES = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_18.json"
OP_FR = "https://fr.onepiece-cardgame.com/cardlist/"   # liste officielle Bandai en français (extensions sorties en France)
HERE = os.path.dirname(os.path.abspath(__file__))
CODE = re.compile(r"\(\s*((?:[A-Z]{1,4}\d{0,2})-\d{3})\s*\)")   # Cardmarket also writes "Uta ( ST11-001)"
VARIANT = [("manga", "Manga"), ("sp", "SP"), ("reprint", "Réimpression"), ("parallel", "Parallèle"), ("alternate art", "Illustration alternative"), ("gold", "Gold")]


def fetch(url, cache, name):
    p = os.path.join(cache, name) if cache else None
    if p and os.path.exists(p):
        return json.load(open(p, encoding="utf-8"))
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (card-scanner-data-build)"})
    with urllib.request.urlopen(req, timeout=300) as r:
        raw = r.read()
    if p:
        os.makedirs(cache, exist_ok=True)
        open(p, "wb").write(raw)
    return json.loads(raw.decode("utf-8"))


def french_names(cache):
    """Noms français des cartes (code -> nom), d'après la liste officielle française de Bandai : une page par extension.
    Rien si le site ne répond pas (la base garde alors les noms anglais)."""
    p = os.path.join(cache, "op_fr.json") if cache else None
    if p and os.path.exists(p):
        return json.load(open(p, encoding="utf-8"))
    def get(url):
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (card-scanner-data-build)"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.read().decode("utf-8", "replace")
    names = {}
    try:
        series = sorted(set(re.findall(r'<option value="(\d{6})"', get(OP_FR))))
        for s in series:
            page = get(OP_FR + "?series=" + s)
            for cid, block in re.findall(r'<dl class="modalCol" id="([^"]+)">(.*?)</dl>', page, re.S):
                m = re.search(r'<div class="cardName">([^<]+)</div>', block)
                if m:
                    names.setdefault(cid.split("_")[0].upper(), html.unescape(m.group(1)).strip())
            time.sleep(0.5)
    except Exception as e:   # noqa: BLE001 — la base se construit quand même
        print(f"onepiece: noms français indisponibles ({e})", file=sys.stderr)
        return names
    if p:
        os.makedirs(cache, exist_ok=True)
        json.dump(names, open(p, "w", encoding="utf-8"), ensure_ascii=False)
    return names


def clean_name(n):
    n = re.sub(r"\s*-\s*[A-Z]{1,4}\d{0,2}-\d{3}.*$", "", n)          # "Trafalgar Law - OP10-119 (SP)"
    n = re.sub(r"\s*\(\d{3}\)", "", n)                                 # "Nico Robin (062)"
    n = re.sub(r"\s*\((Parallel|Alternate Art|Manga|SP|Reprint|Gold)[^)]*\)", "", n, flags=re.I)
    return n.strip()


def variant(entry):
    """Order of a version among the prints of one code, and its label."""
    name, img = entry["card_name"].lower(), entry["card_image_id"]
    label = next((lab for k, lab in VARIANT if f"({k}" in name), "")
    m = re.search(r"_([pr])(\d+)", img)
    # Cardmarket lists a plain reprint before the special (SP) version of the same number
    order = 0 if not m else int(m.group(2)) - (0.5 if m.group(1) == "r" else 0)
    if not label and m:
        label = "Réimpression" if m.group(1) == "r" else "Parallèle"
    return order, label


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(HERE, "..", "app", "data", "onepiece.json"))
    ap.add_argument("--cache", help="folder to reuse downloaded sources (local dev)")
    a = ap.parse_args()

    entries = fetch(OPTCG.format("allSetCards"), a.cache, "op_sets.json") + fetch(OPTCG.format("allSTCards"), a.cache, "op_st.json")
    singles = fetch(CM_SINGLES, a.cache, "op_cm18.json")["products"]
    sealed = fetch(CM_SEALED, a.cache, "op_ns18.json")["products"]
    prices_raw = {g["idProduct"]: g for g in fetch(CM_PRICES, a.cache, "op_pg18.json")["priceGuides"]}
    fr_names = french_names(a.cache)

    # Japanese / Asian editions on Cardmarket: their sealed products are marked as such
    # Only when most of an expansion's sealed products are: the promo expansions (Special Tournament Promos, Promos,
    # Tournament Pack…) hold one "(Non-English)" pack among English ones, and dropping them lost ~1500 cards.
    asian_n, sealed_n = collections.Counter(), collections.Counter()
    for p in sealed:
        sealed_n[p["idExpansion"]] += 1
        asian_n[p["idExpansion"]] += bool(re.search(r"Non-English|Asia Region|Japanese", p["name"], re.I))
    asian = {x for x, n in asian_n.items() if n * 2 > sealed_n[x]}
    # the old rule (one asian product is enough), kept only for the DON!! keys below: they must not change
    asian_any = {x for x, n in asian_n.items() if n}
    # expansion names (not in the singles list): the shortest sealed product name, without "Booster…"; no sealed product: promos
    exp_names = collections.defaultdict(list)
    for p in sealed:
        exp_names[p["idExpansion"]].append(p["name"])
    def exp_name(x):
        names = [n for n in exp_names.get(x, []) if re.search(r"Booster|Starter Deck|Premium|Extra", n)]
        if not names:  # promo expansions hold all sorts of event packs: call them "Promos"
            return "Promos"
        n = min(names, key=len)
        return re.sub(r"\s*(-\s*)?(Booster( Box)?( Case)?|Display|Sleeved Booster)\b.*$", "", n).strip() or n
    cm = collections.defaultdict(lambda: collections.defaultdict(list))   # code -> expansion -> [product]
    exp_prefix = collections.defaultdict(collections.Counter)
    cm_name = {}
    for p in sorted(singles, key=lambda p: p["idProduct"]):
        m = CODE.search(p["name"])
        if not m or p["idExpansion"] in asian:
            continue
        code = m.group(1)
        cm[code][p["idExpansion"]].append(p)
        if p["idExpansion"] not in asian_any:   # DON!! keys (DON-P001…) stay as they were
            exp_prefix[p["idExpansion"]][code.split("-")[0]] += 1
        cm_name.setdefault(code, clean_name(CODE.sub("", p["name"]).strip()))

    by_code = collections.defaultdict(list)
    seen = set()
    for e in entries:
        key = (e.get("card_set_id"), e.get("card_image") or e.get("card_image_id"))
        if key in seen or not e.get("card_set_id"):
            continue
        seen.add(key)
        by_code[e["card_set_id"].strip().upper()].append(e)

    # Each card-list set (where a version was printed) -> the Cardmarket expansion that shares the most codes with it.
    # Cardmarket product names never say "Parallel" / "SP" / "Manga": only the expansion tells the versions apart,
    # so the versions of a code are paired with the Cardmarket products expansion by expansion.
    set_codes = collections.defaultdict(set)
    for code, es in by_code.items():
        for e in es:
            set_codes[e["set_name"]].add(code)
    exp_codes = collections.defaultdict(set)
    for code, exps in cm.items():
        for x in exps:
            exp_codes[x].add(code)
    set_exp = {}
    for sn, codes in set_codes.items():
        shared = collections.Counter(x for c in codes for x in cm.get(c, {}))
        if shared:
            x = max(shared, key=lambda x: (shared[x] / len(codes | exp_codes[x]), -x))
            if shared[x] >= max(2, len(codes) // 3):
                set_exp[sn] = x
    exp_label = {}
    for sn, x in sorted(set_exp.items(), key=lambda kv: (-len(set_codes[kv[0]]), kv[0])):
        exp_label.setdefault(x, sn)
    def exp_title(x):
        return exp_label.get(x) or exp_name(x)

    cards, card_idx, setnames, set_idx, prints = [], {}, [], {}, {}
    linked = unlinked = relinked = repictured = 0
    links_path, alt_dir = os.path.join(HERE, "op_art_links.json"), os.path.join(HERE, "..", "app", "op-alt")
    art_links = json.load(open(links_path, encoding="utf-8")) if os.path.exists(links_path) else {}
    def add_set(name):
        if name not in set_idx:
            set_idx[name] = len(setnames); setnames.append(name)
        return set_idx[name]

    for code in sorted(set(by_code) | set(cm)):
        prefix = code.split("-")[0]
        # promo codes (P-xxx) are reprinted in many products the card list does not tell apart:
        # offer the Cardmarket products themselves, named after their expansion
        es = [] if prefix == "P" else by_code.get(code, [])
        exps = cm.get(code, {})
        lst, used = [], set()
        def put(e, cmid, setname, label=None, picture=None, x=None):
            nonlocal linked, unlinked
            name = clean_name(e["card_name"]) if e else cm_name.get(code, code)
            img = (e.get("card_image") or "") if e else (picture or "")
            img = img[len(IMG):] if img.startswith(IMG) else ""
            ck = (name, img)
            if ck not in card_idx:
                fr = fr_names.get(code, "")
                card_idx[ck] = len(cards); cards.append([name, fr if fr and fr != name else "", img])
            rarity = (e.get("rarity") or "") if e else ""
            lab = variant(e)[1] if e else ""
            rar = label or (f"{rarity} {lab}".strip() if rarity else lab) or "Carte"
            if cmid: linked += 1; used.add(cmid)
            else: unlinked += 1
            lst.append([card_idx[ck], add_set(setname), rar, cmid, 1 if cmid else 0])
        pics = [e for e in by_code.get(code, []) if e.get("card_image")]
        def pic_for(x):  # a picture for a Cardmarket product the card list does not name: the plain one (a reprint
            # looks like the original), else one of the same expansion, else the first
            hit = next((e for e in pics if set_exp.get(e["set_name"]) == x), None)
            base = next((e for e in pics if "_" not in (e.get("card_image_id") or "_")), None)
            return (base or hit or (pics[0] if pics else {})).get("card_image")
        if es:
            # the card-list versions of each expansion, in print order, take that expansion's products in id order
            by_exp = collections.defaultdict(list)
            for e in sorted(es, key=lambda e: variant(e)[0]):
                by_exp[set_exp.get(e["set_name"])].append(e)
            left = []
            for x, group in by_exp.items():
                ps = exps.get(x, []) if x is not None else []
                # a reprint set with more products than the card list names: the card list only knows its special
                # versions, Cardmarket lists the plain reprint (same picture as the original) first, so the
                # special versions take the last products and the plain reprints stay "Autre version" (original picture)
                plain = any("_" not in (e.get("card_image_id") or "_") for e in group)
                if not plain and len(ps) > len(group):
                    ps = ps[len(ps) - len(group):]
                for i, e in enumerate(group):
                    if i < len(ps):
                        put(e, ps[i]["idProduct"], e["set_name"], x=x)
                    else:
                        left.append(e)
            # versions Cardmarket does not sell apart (same picture reprinted): the product of their code when
            # there is only one, else they are left out (they cannot be listed on their own)
            for e in left:
                free = [p for ps in exps.values() for p in ps if p["idProduct"] not in used]
                if len(free) == 1 and not any(r[3] == free[0]["idProduct"] for r in lst):
                    put(e, free[0]["idProduct"], e["set_name"])
                elif not exps:
                    put(e, 0, e["set_name"])
        # every Cardmarket product not paired yet: offered too, named after its expansion
        for x, ps in sorted(exps.items(), key=lambda kv: min(p["idProduct"] for p in kv[1])):
            for p in ps:
                if p["idProduct"] not in used:
                    t = exp_title(x)
                    put(None, p["idProduct"], t, f"{'Autre version' if es else 'Version'} · {t}", pic_for(x), x)
        # the right picture of each version (tools/op_art_links.json, made by import_op_alt.py from Cardmarket's own
        # picture of each product): the card list and Cardmarket do not order the versions alike, and Cardmarket sells
        # artworks the card list does not have (kept in app/op-alt). The scan then offers only the versions of the
        # artwork it recognised, and the export carries the product of that version.
        if art_links:
            pic = lambda e: cards[e[0]][2]
            target = lambda e: art_links.get(str(e[3])) if isinstance(e[3], int) else None
            for v in lst:   # two versions of the card list crossed over: they swap their products
                t = target(v)
                if t and t != pic(v) and "·" not in v[2]:
                    w = next((w for w in lst if w is not v and "·" not in w[2] and pic(w) == t and target(w) == pic(v)), None)
                    if w:
                        v[3], w[3] = w[3], v[3]; relinked += 2
            for v in lst:   # then every version shows the picture of its product
                t = target(v)
                if t and t != pic(v) and (not t.startswith("@alt/") or os.path.exists(os.path.join(alt_dir, t[5:]))):
                    c = cards[v[0]]; ck = (c[0], t)
                    if ck not in card_idx:
                        card_idx[ck] = len(cards); cards.append([c[0], c[1], t])
                    v[0] = card_idx[ck]; repictured += 1
        # the app tells versions apart by their label: number the ones that share a label
        seen_lab = collections.Counter(e[2] for e in lst)
        nth = collections.Counter()
        for e in lst:
            if seen_lab[e[2]] > 1:
                nth[e[2]] += 1
                e[2] = f"{e[2]} n°{nth[e[2]]}"
        if lst:
            prints[code] = lst

    # DON!! cards: no code printed, recognised by their artwork alone. Only those with a picture in app/op-don/
    # (tools/import_op_don.py: one picture per Cardmarket product), grouped by expansion under "DON-<set code>"
    # (DON-OP01): the app offers the close pictures of one key to choose from ("V.1" / "V.2" share the name).
    don_dir = os.path.join(HERE, "..", "app", "op-don")
    don_pics = {int(f.split(".")[0]) for f in os.listdir(don_dir) if f.endswith(".webp")} if os.path.isdir(don_dir) else set()
    don_n, don_promo = 0, {}
    for p in sorted(singles, key=lambda p: p["idProduct"]):
        # no "asian expansion" check: the pictures were chosen by language already, and the promo expansions
        # ("One Piece Products") mix the English DON!! with Japanese sealed products
        if p["idProduct"] not in don_pics or not re.match(r"\s*DON!!", p["name"], re.I):
            continue
        x = p["idExpansion"]
        top = exp_prefix[x].most_common(1)
        # a set's own code (OP01, EB03); the promo expansions, that hold cards of every set: DON-P
        prefix = top[0][0] if top and top[0][1] >= 0.5 * sum(exp_prefix[x].values()) else "P"
        name = re.sub(r"^\s*DON!!", "DON!!", re.sub(r"\s*\(V\.\d+\)", "", p["name"]), flags=re.I).strip()
        ck = (name, f"@don/{p['idProduct']}.webp")
        if ck not in card_idx:
            card_idx[ck] = len(cards); cards.append([name, "", ck[1]])
        # promos: one key per DON!! name (its "V.1" / "V.2" together), numbered in Cardmarket order, so a new
        # DON!! gets the next number and the others keep theirs: DON-P001, DON-P002…
        if prefix == "P":
            key = don_promo.setdefault(name.lower(), f"DON-P{len(don_promo) + 1:03d}")
        else:
            key = f"DON-{prefix}"
        prints.setdefault(key, []).append(
            [card_idx[ck], add_set(exp_title(x)), "DON!! Gold" if re.search(r"gold", p["name"], re.I) else "DON!!", p["idProduct"], 1])
        don_n += 1
    for code in [k for k in prints if k.startswith("DON-")]:
        seen_lab = collections.Counter(e[2] for e in prints[code])
        nth = collections.Counter()
        for e in prints[code]:
            if seen_lab[e[2]] > 1:
                nth[e[2]] += 1
                e[2] = f"{e[2]} n°{nth[e[2]]}"

    prices = {}
    for lst in prints.values():
        for e in lst:
            for pid in (e[3] if isinstance(e[3], list) else [e[3]] if e[3] else []):
                g = prices_raw.get(pid)
                if g:
                    prices[str(pid)] = [g.get("trend") or g.get("trend-foil"), g.get("low") or g.get("low-foil"), g.get("avg7") or g.get("avg7-foil"), g.get("avg1") or g.get("avg1-foil")]

    # Cardmarket expansion of every product: written in the CSV export, so the listing tool opens the right expansion
    exp_of = {str(p["idProduct"]): p["idExpansion"] for p in singles}
    exp = {str(e[3]): exp_of[str(e[3])] for lst in prints.values() for e in lst if e[3] and str(e[3]) in exp_of}
    # check: every version offered must point to exactly one Cardmarket product
    bad = [f"{code} {e[2]}" for code, lst in prints.items() for e in lst if not isinstance(e[3], int) or not e[3]]
    if bad:
        print(f"ATTENTION : {len(bad)} version(s) sans produit Cardmarket : {', '.join(bad[:30])}", file=sys.stderr)
    out = {"v": datetime.date.today().isoformat(), "img": IMG, "cards": cards, "sets": setnames, "prints": prints, "prices": prices, "exp": exp}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    total = sum(len(l) for l in prints.values())
    print(f"onepiece: codes {len(prints)} | prints {total} | cards {len(cards)} | DON!! {don_n} | linked {linked} | without product {unlinked} | "
          f"prices {len(prices)} | asian expansions skipped {len(asian)} | pictures fixed {repictured} (products swapped {relinked}) | {os.path.getsize(a.out)//1024} KB")


if __name__ == "__main__":
    sys.exit(main())
