"""Build the Pokémon card database used by the web app.

Sources (downloaded fresh unless --cache is given):
  - the TCGdex cards database (github.com/tcgdex/cards-database, one archive): French and English
    names, rarity, set code ("PAL", French "EAP"…), set size (the number after the slash) and the
    Cardmarket product id of every card
  - Cardmarket price guide for Pokémon (idGame 6)
  - the pokemontcg.io data (github.com/PokemonTCG/pokemon-tcg-data, one archive): a second picture for each card
    it has (cards[i][3], "sm75/1" -> images.pokemontcg.io/sm75/1.png), shown when TCGdex has none
  - tools/pokemon_extra_images.json: for cards in none of these (trainer kits, McDonald's, Mega promos, My First
    Battle…), the TCGplayer product whose picture to show ("tk-xy-su/15": 12345 -> cards[i][3] = "tcg:12345").
    Found once with the tcgcsv.com copy of the TCGplayer catalogue (set name, number, name), every picture checked.
  - tools/pokemon_cm_ids.json (from a Cardmarket catalogue export, tools/import_pk_catalog.py): checks the
    Cardmarket id given by TCGdex (some are wrong: EX Sandstorm ids on EX Team Magma vs Team Aqua cards, the two
    halves of a trainer kit…) and finds the right one by expansion, number and name; a wrong id it cannot replace
    is dropped (no id rather than another card's page and price)

Output: app/data/pokemon.json
  {"v", "img": picture address prefix, "cards": [[nameEN, nameFR, picture]], "sets": [...],
   "prints": {"PBL-071": [...], "21/149": [...]},      # set code + number, or number/set size
   "prices": {"cmId": [trend, low, avg7]}}
A card printed with its set code ("PBL FR 071/084", 2023 onwards) is found by "PBL-071"; older cards
only show "21/149": several sets can share that, the app then compares the name it reads.
"""
import argparse, collections, datetime, difflib, io, json, os, re, sys, tarfile, unicodedata, urllib.request
from cm_exp import exp_map

DB = "https://codeload.github.com/tcgdex/cards-database/tar.gz/refs/heads/master"
PTCG = "https://codeload.github.com/PokemonTCG/pokemon-tcg-data/tar.gz/refs/heads/master"
CM_PRICES = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json"
IMG = "https://assets.tcgdex.net/"
HERE = os.path.dirname(os.path.abspath(__file__))
RARITY_FR = {"Common": "Commune", "Uncommon": "Peu commune", "Rare": "Rare", "Rare Holo": "Rare Holo", "None": ""}


def download(url, cache, name):
    p = os.path.join(cache, name) if cache else None
    if p and os.path.exists(p):
        return open(p, "rb").read()
    req = urllib.request.Request(url, headers={"User-Agent": "card-scanner-data-build"})
    with urllib.request.urlopen(req, timeout=600) as r:
        raw = r.read()
    if p:
        os.makedirs(cache, exist_ok=True)
        open(p, "wb").write(raw)
    return raw


def field(src, name):
    m = re.search(r"\b" + name + r':\s*"((?:[^"\\]|\\.)*)"', src)
    return m.group(1) if m else ""


def lang_block(src, name):
    """name: { en: "...", fr: "..." } -> dict"""
    m = re.search(r"\b" + name + r":\s*\{([^{}]*)\}", src)
    if not m:
        return {}
    return dict(re.findall(r'\b(\w\w):\s*"((?:[^"\\]|\\.)*)"', m.group(1)))


def number(src, path):
    m = re.search(r"\b" + path + r":\s*\{[^{}]*?\bcardmarket:\s*(\d+)", src, re.S)
    return int(m.group(1)) if m else 0


def norm_name(s):
    s = (s or "").replace("δ", " delta species").replace("♀", "f").replace("♂", "m")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r"\s*\(V\.\d+.*?\)\s*$", "", s)
    s = re.sub(r"\s+lv\.?\s*\d+$", "", s, flags=re.I)                      # Cardmarket: "Golduck Lv.47"
    return re.sub(r"[^a-z0-9]", "", s.lower())


def similar(a, b):
    """same card name, written differently ("Powerful Colorless Energy" / "Powerful C Energy")"""
    return a == b or (min(len(a), len(b)) >= 4 and (a in b or b in a)) or difflib.SequenceMatcher(None, a, b).ratio() >= 0.75


def norm_num(s):
    return re.sub(r"^0+(?=\d)", "", re.sub(r"[^A-Z0-9]", "", (s or "").upper()))


def same_num(local, cm):
    """"SWSH178" (TCGdex promo) and "178" (Cardmarket) are the same number"""
    return local == cm or (cm.isdigit() and re.fullmatch(r"[A-Z]+0*" + cm, local) is not None)


# TCGdex set id -> Cardmarket expansion code, where neither the set abbreviations nor the card ids tell it
PROMO_CODES = {"bwp": ["BW"], "dpp": ["DPPR"], "xyp": ["XYPR"], "np": ["NP"], "hgssp": ["HSPR", "HS-P"], "smp": ["SMPR", "SM-P"],
               "swshp": ["SWSHPR", "SWSH-P"], "sma": ["HIF"], "sm115": ["HIF"]}


def check_cardmarket_ids(recs, cat):
    """recs: [(entry, set id, set abbreviations, card number, English name (else French), has an English name)] ; entry[3] is the Cardmarket id (0 = none).
    cat: {expansion code: {number: [[id, name]]}} from the Cardmarket catalogue (international game only)."""
    cat = {code: {num: [(i, norm_name(nm)) for i, nm in lst] for num, lst in nums.items()} for code, nums in cat.items()}
    byid = {i: (code, num, nm) for code, nums in cat.items() for num, lst in nums.items() for i, nm in lst}
    votes = collections.defaultdict(collections.Counter)          # TCGdex set -> Cardmarket expansion code
    for e, sid, abbr, local, en, has_en in recs:
        c = byid.get(e[3])
        if c and (c[2] == norm_name(en) or (c[1] == norm_num(local) and similar(c[2], norm_name(en)))):
            votes[sid][c[0]] += 1
    # a set can have several Cardmarket expansions (English and French McDonald's collections, promos…)
    code_of = {sid: [c for c, k in v.items() if k >= max(2, v.most_common(1)[0][1] * 0.1)] for sid, v in votes.items()}
    # sets where TCGdex names are not the card names (McDonald's 2011-2019: attack names) but numbers agree:
    # expansion and number are enough there
    agree, num_votes, with_id = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter), collections.Counter()
    for e, sid, abbr, local, en, has_en in recs:
        c = byid.get(e[3])
        with_id[sid] += bool(c)
        if c and same_num(norm_num(local), c[1]):
            num_votes[sid][c[0]] += 1
            if sid in code_of and c[0] in code_of[sid]:
                agree[sid][similar(c[2], norm_name(en))] += 1
    by_number = {sid for sid, v in agree.items() if v[True] < v[False] and sum(v.values()) >= 5}
    for sid, v in num_votes.items():   # no name in common at all, but nearly every number agrees with one expansion
        code, k = v.most_common(1)[0]
        if sid not in code_of and k >= 5 and k >= 0.8 * with_id[sid]:
            code_of[sid] = [code]; by_number.add(sid)
    st = collections.Counter()
    for e, sid, abbr, local, en, has_en in recs:
        n, num, c = norm_name(en), norm_num(local), byid.get(e[3])
        codes = code_of[sid] if sid in code_of else [a.upper() for a in abbr if a.upper() in cat]
        if not codes:
            # Cardmarket writes these expansions differently: Black Star promos ("BWP" / "PBW" -> "BW", "PXY" -> "XYPR"),
            # trainer kit halves ("TK8A" -> "TK8"), Hidden Fates Shiny Vault (its numbers "SV1"... are in "HIF")
            alt = list(PROMO_CODES.get(sid.lower(), ()))
            for x in (a.upper() for a in abbr):
                alt += [re.sub(r"^(TK\d+)[A-Z]$", r"\1", x)]
                if x.endswith("P"): alt += [x[:-1], x[:-1] + "PR", x[:-1] + "-P"]
                if x.startswith("P"): alt += [x[1:], x[1:] + "PR", x[1:] + "-P"]
            codes = list(dict.fromkeys(c for c in alt if c in cat))
        kit = {x.upper()[-1] for x in abbr if re.fullmatch(r"TK\d+[A-Z]", x.upper())}   # half of a trainer kit: Cardmarket marks it with a letter
        if c and (not codes or c[0] in codes) and (c[2] == n or (same_num(num, c[1]) and (similar(c[2], n) or not has_en or sid in by_number))):
            st["ok"] += 1; continue                                 # French-only name (McDonald's FR): expansion and number are enough
        here = [(i, nm) for code in codes for k in {num, re.sub(r"^[A-Z]+0*(?=\d)", "", num)} for i, nm in cat.get(code, {}).get(k, [])]
        if not here:   # Cardmarket adds a letter: trainer kit halves "12Z" / "P-12", Unown "H28"
            near = [(k, i, nm) for code in codes for k, lst in cat.get(code, {}).items()
                    if (num.isdigit() and re.fullmatch(r"[A-Z]*" + num + r"[A-Z]*", k)) or (not num.isdigit() and k.startswith(num) and k[len(num):].isdigit())
                    for i, nm in lst]
            mine = [x for x in near if kit and set(re.sub(r"\d", "", x[0])) & kit]   # the letter of this half of the kit
            here = [(i, nm) for k, i, nm in (mine or near)]
        cands = sorted({i for i, nm in here if nm == n}) or sorted({i for i, nm in here if similar(nm, n)})
        if len(cands) == 1 or (cands and e[3] in cands):
            st["corrigé" if e[3] else "trouvé"] += 1
            e[3] = e[3] if e[3] in cands else cands[0]
        elif len(cands) > 1:
            st["plusieurs possibles"] += 1
            if c: e[3] = 0
        elif c:                                                     # the id is another card's: better none
            st["retiré"] += 1; e[3] = 0
        else:
            st["sans id" if not e[3] else "inconnu du catalogue"] += 1
    return st


def ptcg_pictures(recs, cards, set_names, raw):
    """Second picture of each card from the pokemontcg.io data: same set (id or English name), same number and name;
    McDonald's collections by number (TCGdex names them after an attack); else the only card of that name in the set."""
    t = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz")
    root = t.getnames()[0].split("/")[0] + "/"
    psets = {x["id"]: x for x in json.load(t.extractfile(root + "sets/en.json"))}
    pcards = {}
    for sid in psets:
        try:
            pcards[sid] = json.load(t.extractfile(root + f"cards/en/{sid}.json"))
        except KeyError:
            pass
    byname = {norm_name(x["name"]): sid for sid, x in psets.items()}

    def candidates(tid):
        if tid.endswith("-fr"):                                        # French McDonald's collections: other cards
            return []
        c = [tid, tid.replace(".", ""), tid.replace(".5", "pt5"), {"cel25cc": "cel25c"}.get(tid, "")]
        m = re.fullmatch(r"20(\d\d)(bw|xy|sm|swsh|sv)", tid)            # TCGdex "2019sm" = McDonald's Collection 2019
        if m:
            c.append("mcd" + m.group(1))
        c.append(byname.get(norm_name(set_names.get(tid, "")), ""))
        return [x for x in dict.fromkeys(c) if x in pcards]

    done = 0
    for e, sid, abbr, local, en, has_en in recs:
        card = cards[e[0]]
        if len(card) > 3 or not has_en:
            continue
        n, num = norm_name(en), norm_num(local)
        for ps in candidates(sid):
            cs = pcards[ps]
            hit = [c for c in cs if norm_num(c["number"]) == num and similar(norm_name(c["name"]), n)]
            if not hit and ps.startswith("mcd"):
                hit = [c for c in cs if norm_num(c["number"]) == num][:1] if len([c for c in cs if norm_num(c["number"]) == num]) == 1 else []
            if not hit:
                hit = [c for c in cs if norm_name(c["name"]) == n]
                hit = hit if len(hit) == 1 else []
            if hit:
                card.append(f"{ps}/{hit[0]['number']}"); done += 1
                break
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(HERE, "..", "app", "data", "pokemon.json"))
    ap.add_argument("--cache", help="folder to reuse downloaded sources (local dev)")
    a = ap.parse_args()

    tar = tarfile.open(fileobj=io.BytesIO(download(DB, a.cache, "pk_db.tgz")), mode="r:gz")
    files = {}
    for m in tar.getmembers():
        parts = m.name.split("/")
        if m.isfile() and len(parts) >= 3 and parts[1] == "data" and m.name.endswith(".ts"):
            files["/".join(parts[2:])] = tar.extractfile(m).read().decode("utf-8")

    # series ("Sun & Moon.ts" -> id "sm"), sets ("Sun & Moon/Sun & Moon.ts"), cards ("Sun & Moon/Sun & Moon/21.ts")
    serie_id = {p[:-3]: field(s, "id") for p, s in files.items() if p.count("/") == 0}
    sets = {}
    for p, s in files.items():
        if p.count("/") == 1:
            serie, name = p[:-3].split("/")
            mab = re.search(r"abbreviations:\s*\{([^{}]*)\}", s)
            ab = dict(re.findall(r'\b(\w+):\s*"([^"]*)"', mab.group(1))) if mab else {}
            cc = re.search(r"cardCount:\s*\{[^}]*official:\s*(\d+)", s)
            sets[(serie, name)] = {"id": field(s, "id"), "serie": serie_id.get(serie, ""), "name": lang_block(s, "name"),
                                   "official": int(cc.group(1)) if cc else 0, "abbr": {ab.get("official", ""), ab.get("fr", "")} - {""},
                                   "date": field(s, "releaseDate")}

    prices_raw = {g["idProduct"]: g for g in json.loads(download(CM_PRICES, a.cache, "pk_pg6.json"))["priceGuides"]}

    cards, card_idx, setnames, set_idx, prints = [], {}, [], {}, collections.defaultdict(list)
    recs = []
    for p, s in files.items():
        if p.count("/") != 2 or "name:" not in s:
            continue
        serie, setname, fn = p.split("/")
        st = sets.get((serie, setname))
        if not st or not st["id"] or "Pocket" in serie:  # Pokémon TCG Pocket: digital cards only
            continue
        local = fn[:-3]
        names = lang_block(s, "name")
        en, fr = names.get("en", ""), names.get("fr", "")
        if not en and not fr:
            continue
        rarity = field(s, "rarity")
        cm = number(s, "thirdParty")
        img = f"en/{st['serie']}/{st['id']}/{local}" if st["serie"] else ""
        ck = (en, fr, img)
        if ck not in card_idx:
            card_idx[ck] = len(cards); cards.append([en or fr, fr or en, img])
        sn = st["name"].get("fr") or st["name"].get("en") or st["id"]
        if sn not in set_idx:
            set_idx[sn] = len(setnames); setnames.append(sn)
        entry = [card_idx[ck], set_idx[sn], RARITY_FR.get(rarity, rarity) or "Carte", cm, 1]
        recs.append((entry, st["id"], st["abbr"], local, en or fr, bool(en)))   # French-only cards: the French name
        digits = re.sub(r"^0+(?=\d)", "", local)
        if re.fullmatch(r"\d+", local):
            for ab in st["abbr"]:                                  # "PBL FR 071/084" -> PBL-071
                prints[f"{ab.upper()}-{int(local):03d}"].append(entry)
            if st["official"]:                                     # "21/149"
                prints[f"{int(local)}/{st['official']}"].append(entry)
        else:                                                      # "TG01", "SV001", "SWSH050"…
            for ab in st["abbr"]:
                prints[f"{ab.upper()}-{local.upper()}"].append(entry)
            prints[f"#{local.upper()}"].append(entry)

    try:
        n = ptcg_pictures(recs, cards, {x["id"]: x["name"].get("en", "") for x in sets.values()}, download(PTCG, a.cache, "pk_ptcg.tgz"))
        print(f"pokemon: second pictures (pokemontcg.io) {n}")
    except Exception as ex:                                            # optional: TCGdex pictures still there
        print(f"pokemon: pokemontcg.io unavailable ({ex})")

    extra_path = os.path.join(HERE, "pokemon_extra_images.json")
    if os.path.exists(extra_path):
        extra, k = json.load(open(extra_path, encoding="utf-8")), 0
        for e, sid, abbr, local, en, has_en in recs:
            pid = extra.get(f"{sid}/{local}")
            if pid:
                card = cards[e[0]]
                card[3:] = [f"tcg:{pid}"]; k += 1
        print(f"pokemon: TCGplayer pictures {k}")

    cat_path = os.path.join(HERE, "pokemon_cm_ids.json")
    if os.path.exists(cat_path):
        st = check_cardmarket_ids(recs, json.load(open(cat_path, encoding="utf-8")))
        print("pokemon: Cardmarket ids " + ", ".join(f"{k} {v}" for k, v in st.most_common()))

    prices = {}
    for lst in prints.values():
        for e in lst:
            g = prices_raw.get(e[3])
            if g:
                prices[str(e[3])] = [g.get("trend") or g.get("trend-holo"), g.get("low") or g.get("low-holo"), g.get("avg7") or g.get("avg7-holo"), g.get("avg1") or g.get("avg1-holo")]

    out = {"v": datetime.date.today().isoformat(), "img": IMG, "cards": cards, "sets": setnames, "prints": prints, "prices": prices,
           "exp": exp_map(6, prints, a.cache)}   # Cardmarket expansion of each product (export column idExpansion)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    linked = sum(1 for l in prints.values() for e in l if e[3])
    print(f"pokemon: sets {len(sets)} | cards {len(cards)} | keys {len(prints)} | with cardmarket id {linked} | prices {len(prices)} | "
          f"{os.path.getsize(a.out)//1024} KB")


if __name__ == "__main__":
    sys.exit(main())
