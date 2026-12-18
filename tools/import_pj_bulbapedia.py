"""Pictures for the Japanese Pokémon cards that Limitless, TCGdex and Pokellector do not show (mostly 1996-2009: e-Card,
ADV, PCG, DP, promos, decks), from Bulbapedia: its page of each Japanese set links to every card's page, whose main
picture is the card (the Japanese one, or the international print with the same artwork: enough for the artwork scanner).

  python tools/import_pj_bulbapedia.py [--cache <folder>]      (after build_pokemon_jp.py; ~30 min, Bulbapedia's pace)

Reads app/data/pokemon_jp.json (cards with a Cardmarket product and no picture), asks the Bulbapedia API (one request
per 50 cards of a set page, 1.5 s apart, as its robots.txt asks), pairs the cards by name and number and writes
tools/pokemon_jp_pictures.json {"<Cardmarket id>": "<picture address>"}, which build_pokemon_jp.py reads ("b:" pictures).
"""
import argparse, collections, difflib, json, os, re, sys, time, unicodedata, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
# Cardmarket name -> Bulbapedia name, where they differ in words
ALIAS = {"Pokémon Reverse": "Pokémon Reversal", "Korrina's Motivation": "Korrina's Focus", "Samiya's Manaphy": "Sea's Manaphy",
         "Pokérun Channel's Pikachu & Friends": "Poké-lun TV's Pikachu and Friends"}
PTCG = "https://codeload.github.com/PokemonTCG/pokemon-tcg-data/tar.gz/refs/heads/master"
API = "https://bulbapedia.bulbagarden.net/w/api.php"
UA = {"User-Agent": "card-scanner-data-build"}
# Cardmarket expansion name -> Bulbapedia set page, where "<name> (TCG)" is not it
PAGES = {"Starter Decks 100 Battle Collection": "Start Deck 100 Battle Collection (TCG)", "Champion's Road": "Champion Road (TCG)",
         "Let's Face New Trials": "Facing a New Trial (TCG)", "Full Metal Force": "Full Metal Wall (TCG)",
         "Super Burst Impact": "Super-Burst Impact (TCG)", "Beasts from the Ultradimension": "Ultradimensional Beasts (TCG)",
         "Charisma of the Ripped Sky": "Sky-Splitting Charisma (TCG)", "Did You See The Fighting Rainbow": "To Have Seen the Battle Rainbow (TCG)",
         "Light Consuming Darkness": "Darkness that Consumes Light (TCG)", "Ash VS Team Rocket Half Decks": "Ash vs Team Rocket Deck Kit (TCG)",
         "Pokémon Card web": "Pokémon Web (TCG)", "Pokémon Card VS": "Pokémon VS (TCG)", "Battle Master Deck Charizard ex": "Battle Master Decks (TCG)",
         "Scarlet & Violet: Battle Academy": "Battle Academy (TCG)",
         "World Championships 2023 Yokohama Deck –Pikachu–": "2023 Pokémon World Championships Yokohama Deck: Pikachu (TCG)",
         "DP Promos": "DP-P Promotional cards (TCG)", "DPt Promos": "DPt-P Promotional cards (TCG)", "PPP Promos": "PPP Promotional cards (TCG)",
         "ADV Promos": "ADV-P Promotional cards (TCG)", "PCG Promos": "PCG-P Promotional cards (TCG)", "L-P Promos": "L-P Promotional cards (TCG)",
         "Southern Islands JP": "Southern Islands Collection (TCG)", "Scarlet & Violet Promos": "SV-P Promotional cards (TCG)",
         "Sword & Shield Promos": "S-P Promotional cards (TCG)", "Sun & Moon Promos": "SM-P Promotional cards (TCG)", "XY Promos": "XY-P Promotional cards (TCG)",
         "BW Promos": "BW-P Promotional cards (TCG)", "M-P Promos": "M-P Promotional cards (TCG)", "25th Anniversary Edition": "Promo Card Pack 25th Anniversary Edition (TCG)",
         "Sword & Shield Promotional Cards": "S-P Promotional cards (TCG)", "Sun and Moon Promotional Cards": "SM-P Promotional cards (TCG)",
         "XY Promotional Cards": "XY-P Promotional cards (TCG)", "Black & White Promotional Cards": "BW-P Promotional cards (TCG)",
         "Scarlet & Violet Promotional Cards": "SV-P Promotional cards (TCG)", "Mega Promotional Cards": "M-P Promotional cards (TCG)",
         "Rockruff Full Strength Deck": "Rockruff Full Power Deck (TCG)", "Dialga-EX and Aegislash-EX Deck": "Hyper Metal Chain Deck (TCG)",
         "Awakened Psychic King": "Awakening Psychic King (TCG)", "Ultra Sun & Ultra Moon Deck Battle Box": "Ultra Sun & Ultra Moon Deck Build Boxes (TCG)", "Venusaur, Charizard & Blastoise Random Constructed Starter Decks":
         "Venusaur/Charizard/Blastoise Random Constructed Starter Decks (TCG)",
         **{n: "Battle Starter Decks (TCG)" for n in ("Blastoise Battle Starter Deck", "Magmortar Battle Starter Deck", "Raichu Battle Starter Deck",
                                                    "Torterra Battle Starter Deck")},
         **{n: "Half Deck (TCG)" for n in ("Dialga DPt Half Deck", "Giratina DPt Half Deck", "Palkia DPt Half Deck", "Chimchar DPt Half Deck",
                                          "Pikachu DPt Half Deck", "Piplup DPt Half Deck", "Turtwig DPt Half Deck", "Charizard SP Half Deck",
                                          "Gallade SP Half Deck", "Garchomp SP Half Deck", "Infernape SP Half Deck")},
         **{n: "Gift Box (TCG)" for n in ("Gift Box Latias ex", "Gift Box Latios ex")}}


def q(params):
    u = API + "?" + urllib.parse.urlencode({**params, "format": "json"})
    for t in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60) as r:
                out = json.load(r)
            time.sleep(1.5)
            return out
        except Exception as e:
            print("Bulbapedia : nouvel essai", e, flush=True); time.sleep(15)
    raise RuntimeError("Bulbapedia indisponible")


def latin(s):
    s = ALIAS.get(s, s) or ""
    s = s.replace("&", "and").replace("♂", "m").replace("♀", "f").replace("[M]", "m").replace("[F]", "f")
    s = re.sub(r"^Δ\s*(.+)$", r"\1 δ", s)                                 # Bulbapedia "Δ Rainbow Energy"
    s = ALIAS.get(s, s)
    s = re.sub(r"^(Boss's Orders|Professor's Research) - .+$", r"\1", s)        # Cardmarket "Boss's Orders - Giovanni"
    s = s.replace("α", " alpha").replace("β", " beta").replace("γ", " gamma").replace("Ω", " omega")
    s = re.sub(r"δ(?:\s*Delta Species)?|\bDelta$", " deltaspecies", s)    # Cardmarket "Altaria ex δ Delta Species", "Rainbow Energy Delta"
    s = re.sub(r"\s*(?:Gold Star|☆)\s*|\s+Star$", " star ", s)            # "Entei Star" / "Entei ☆", "Charizard Gold Star δ"
    s = re.sub(r"^Basic (\w+ Energy)$", r"\1", s)                          # "Basic Darkness Energy" / "Darkness Energy (Basic)"
    s = re.sub(r"\s+(?:Lv\.?\s*\d+)\b", "", s, flags=re.I)                 # Cardmarket "Dialga Lv.68"
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower())


def set_pages(names, cache):
    """{Cardmarket expansion name: Bulbapedia set page}, from PAGES or "<name> (TCG)" when that page exists."""
    path = os.path.join(cache, "bp_setpages.json") if cache else None
    known = json.load(open(path, encoding="utf-8")) if path and os.path.exists(path) else {}
    todo = [n for n in names if n not in known and n not in PAGES]
    for i in range(0, len(todo), 40):
        part = todo[i:i + 40]
        r = q({"action": "query", "titles": "|".join(n + " (TCG)" for n in part), "redirects": 1})
        norm = {x["from"]: x["to"] for x in r["query"].get("normalized", [])}
        red = {x["from"]: x["to"] for x in r["query"].get("redirects", [])}
        ok = {p["title"] for p in r["query"]["pages"].values() if "missing" not in p}
        for n in part:
            t = n + " (TCG)"; t = red.get(norm.get(t, t), norm.get(t, t))
            known[n] = t if t in ok else ""
    if path:
        json.dump(known, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    return {n: PAGES.get(n) or known.get(n, "") for n in names}


def set_cards(page, cache):
    """[(link title, page title, picture)] of the card pages a set page links to (cached per page)."""
    path = os.path.join(cache, "bp_cards.json") if cache else None
    allc = json.load(open(path, encoding="utf-8")) if path and os.path.exists(path) else {}
    if page in allc:
        return allc[page]
    rows, cont, redir = {}, {}, collections.defaultdict(list)
    while True:
        r = q({"action": "query", "generator": "links", "titles": page, "gpllimit": 50, "gplnamespace": 0, "redirects": 1,
               "prop": "pageimages", "piprop": "original", **cont})
        for x in r.get("query", {}).get("redirects", []):
            redir[x["to"]].append(x["from"])
        for p in r.get("query", {}).get("pages", {}).values():
            if "missing" in p:
                continue
            src = p.get("original", {}).get("source", "")
            for frm in redir.get(p["title"]) or [p["title"]]:
                rows[frm] = [frm, p["title"], src]
        if "continue" not in r:
            break
        cont = r["continue"]
    allc[page] = list(rows.values())
    if path:
        json.dump(allc, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print(page, len(rows), flush=True)
    return allc[page]


def ptcg_cards(cache):
    """pokemontcg.io cards (international game): {latin name: [(level, picture)]}."""
    import io, tarfile
    path = os.path.join(cache, "ptcg.tgz") if cache else None
    if path and os.path.exists(path):
        raw = open(path, "rb").read()
    else:
        raw = urllib.request.urlopen(urllib.request.Request(PTCG, headers=UA), timeout=300).read()
        if path:
            open(path, "wb").write(raw)
    t = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz")
    out = collections.defaultdict(list)
    for m in t.getmembers():
        if m.isfile() and "/cards/en/" in m.name and m.name.endswith(".json"):
            for c in json.load(t.extractfile(m)):
                if "images.pokemontcg.io/" in c["images"]["small"]:   # the newest sets point elsewhere: left out
                    out[latin(c["name"])].append((str(c.get("level") or ""), c["images"]["small"]))
    return out


def ptcg_pick(en, ptcg):
    """The picture of the international card with this name and level, when they are all the same artwork (one picture)."""
    lv = re.search(r"\bLv\.?\s*(\d+)", en or "", re.I)
    pics = {p for l, p in ptcg.get(latin(en), []) if not lv or l == lv.group(1)}
    if len(pics) > 1 and re.fullmatch(r"(?:Basic )?\w+ Energy", en or ""):   # basic energies: the Scarlet & Violet ones
        sv = sorted(p for p in pics if "/sve/" in p)
        return sv[0] if sv else None
    return next(iter(pics)) if len(pics) == 1 else None


def parse(title):
    """"Heracross (Space-Time Creation 28)" -> ("heracross", "28", "spacetimecreation"); "Bulbasaur (Expansion Pack)" -> (…, "", …)."""
    m = re.fullmatch(r"(.+?) \((.+?)(?: ([A-Za-z]*\d+[a-z]?))?\)", title)
    return (latin(m.group(1)), (m.group(3) or "").lstrip("0").lower(), latin(m.group(2))) if m else ("", "", "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(HERE, "..", "app", "data", "pokemon_jp.json"))
    ap.add_argument("--cache", help="folder keeping Bulbapedia answers between runs")
    ap.add_argument("--index", default=os.path.join(HERE, "..", "app", "models", "index-pj.json"),
                    help="artwork index: a card whose picture could not be indexed (missing on its site) is looked up too")
    a = ap.parse_args()
    if a.cache:
        os.makedirs(a.cache, exist_ok=True)
    d = json.load(open(a.data, encoding="utf-8"))
    indexed = set(json.load(open(a.index)).get("keys", [])) if os.path.exists(a.index) else None
    out_path = os.path.join(HERE, "pokemon_jp_pictures.json")
    out = json.load(open(out_path, encoding="utf-8")) if os.path.exists(out_path) else {}
    # cards without a picture, with a Cardmarket product: (id, English name, number) per set
    want = collections.defaultdict(dict)
    for key, lst in d["prints"].items():
        for e in lst:
            c = d["cards"][e[0]]
            cid = e[3][0] if isinstance(e[3], list) and e[3] else e[3]   # several possible products: the picture of the card
            if not isinstance(cid, int) or not cid or str(cid) in out:
                continue
            if c[2] and (indexed is None or c[2] in indexed or (len(c) > 3 and c[3])):
                continue
            num = key.rsplit("-", 1)[1].lstrip("0").lower() if "-" in key and re.search(r"-\d+[a-z]?$", key) else ""
            prev = want[d["sets"][e[1]]].get(cid)
            want[d["sets"][e[1]]][cid] = (c[0], num or (prev[1] if prev else ""))
    pages = set_pages(sorted(want), a.cache)
    ptcg = ptcg_cards(a.cache)
    st = collections.Counter()
    ok = lambda r: r[2] and not r[0].endswith("(TCG)") and "(" in r[0] and re.search(r"\.(jpe?g|png)$", r[2], re.I)
    # every card picture of every set page read: a card missing on its own page (half decks, promos…) takes the
    # picture of its name when Bulbapedia has a single picture for that name (a reprint with the same artwork)
    anywhere = collections.defaultdict(set)
    for p in pages.values():
        for r in (set_cards(p, a.cache) if p else []):
            if ok(r):
                anywhere[parse(r[0])[0]].add(r[2])
    for sname, cs in sorted(want.items()):
        page = pages.get(sname)
        rows = [r for r in set_cards(page, a.cache) if ok(r)] if page else []
        by_name = collections.defaultdict(list)
        for r in rows:
            nm, num, lab = parse(r[0])
            # rows of this Japanese set first (a page like "EX Unseen Forces" lists its Japanese twin's cards too)
            near = difflib.SequenceMatcher(None, lab, latin(sname)).ratio() >= 0.6 or lab in latin(sname)
            by_name[nm].append((not near, num, r[2]))
        used = set()
        for cid, (en, num) in cs.items():
            cands = sorted(by_name.get(latin(en), []))
            hit = next((src for far, n, src in cands if num and n == num), None)          # same name and number
            if not hit:
                free = [src for far, n, src in cands if src not in used] or [src for far, n, src in cands]
                hit = free[0] if free else None
            if not hit and num:                    # same number, a longer name ("Ancient Technical Machine [Rock]")
                hit = next((src for far, n, src in sorted(x for nm, l in by_name.items() if latin(en) in nm for x in l)
                            if not far and n == num), None)
            if not hit and len(anywhere.get(latin(en), ())) == 1:
                hit = next(iter(anywhere[latin(en)])); st["image d'une réimpression"] += 1
            if not hit:                            # an international reprint: same name and level ("Articuno Lv.41")
                hit = ptcg_pick(en, ptcg); st["image pokemontcg.io (même niveau)" if hit else "-"] += bool(hit)
            if not hit and anywhere.get(latin(en)):  # last resort (oversized promos…): another print of that name
                hit = sorted(anywhere[latin(en)])[0]; st["image d'une autre impression du même nom"] += 1
            if not hit and ptcg.get(latin(en)):
                hit = sorted(p for l, p in ptcg[latin(en)])[-1]; st["image d'une autre impression du même nom"] += 1
            if hit:
                used.add(hit); out[str(cid)] = hit; st["image trouvée"] += 1
            else:
                st["introuvable sur Bulbapedia" if page else "extension absente de Bulbapedia"] += 1
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("{\n" + ",\n".join(f'"{k}":{json.dumps(v)}' for k, v in sorted(out.items(), key=lambda x: int(x[0]))) + "\n}\n")
    print("bulbapedia : " + ", ".join(f"{k} {v}" for k, v in st.most_common()) + f" | {len(out)} images -> {out_path}")


if __name__ == "__main__":
    sys.exit(main())
