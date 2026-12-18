"""Build the Japanese Pokémon card database (game "pj", its own game in the app, apart from "pk").

Sources (downloaded fresh unless --cache is given):
  - the TCGdex cards database (github.com/tcgdex/cards-database, same archive as build_pokemon.py), folder
    data-asia: Japanese names, rarity, set code (SV4a…), set size and the Cardmarket product id of each card
  - the TCGdex API list of Japanese cards (api.tcgdex.net/v2/ja/cards): which of them have a picture at TCGdex
  - Limitless TCG (limitlesstcg.com/cards/jp, ~270 sets since 2010, one page per set): every card of the set
    (number, Japanese name, rarity) and its picture (their image site, same address rule for every card).
  - PokeAPI species names (Japanese, English, French): "コライドンex" is also named "Koraidon ex" (search, eBay);
    trainers, energies and other names stay in Japanese
    Sets are paired with TCGdex by their Japanese name, else by code; cards by number.
  - Pokellector (jp.pokellector.com, one page per set): pictures and English names of the cards of sets before 2010
    that TCGdex has without pictures (POKELLECTOR)
  - Cardmarket price guide for Pokémon (idGame 6: Japanese expansions are their own products there)

Output: app/data/pokemon_jp.json, same format as pokemon.json:
  {"v", "img": "", "cards": [[nameEN, nameFR, picture, second picture or "", nameJA]], "sets": [...],
   "prints": {"SV4A-360": [...], "360/190": [...]}, "prices": {...}, "exp": {...}}
  picture: "l:SV4a/SV4a_360" (Limitless, path without "_R_JP_SM.png"), "t:ja/SV/SV4a/360" (TCGdex, without "/low.jpg")
  or "p:311/Bulbasaur.EXP.1.37251" (Pokellector, without ".thumb.png").
A Japanese card shows its set code and number ("SV4a 360/190", since 2016): found by "SV4A-360"; older ones by "21/149".
"""
import argparse, collections, datetime, difflib, html, io, json, os, re, sys, tarfile, time, unicodedata, urllib.request
from cm_exp import exp_map

DB = "https://codeload.github.com/tcgdex/cards-database/tar.gz/refs/heads/master"
API_CARDS = "https://api.tcgdex.net/v2/ja/cards"
LL = "https://limitlesstcg.com/cards/jp"
CM_PRICES = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json"
SPECIES = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv"
UA = {"User-Agent": "card-scanner-data-build"}
HERE = os.path.dirname(os.path.abspath(__file__))
RARITY_FR = {"Common": "Commune", "Uncommon": "Peu commune", "Rare": "Rare", "Rare Holo": "Rare Holo", "None": ""}


def download(url, cache, name, pause=0):
    p = os.path.join(cache, name) if cache else None
    if p and os.path.exists(p):
        return open(p, "rb").read()
    for t in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=600) as r:
                raw = r.read()
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            if t == 2:
                raise
            time.sleep(5)
        except Exception:
            if t == 2:
                raise
            time.sleep(5)
    if p:
        os.makedirs(cache, exist_ok=True)
        open(p, "wb").write(raw)
    time.sleep(pause)
    return raw


def field(src, name):
    m = re.search(r"\b" + name + r""":\s*(['"])((?:\\.|(?!\1).)*)\1""", src)   # "Farfetch'd": the other quote mark inside
    return m.group(2).replace("\\'", "'").replace('\\"', '"') if m else ""


def top_id(src):
    """the object's own id (not "id:" inside a name block, where it is the Indonesian name)"""
    m = re.search(r"""^\t(?:id):\s*['"]([^'"]+)['"]""", src, re.M)
    return m.group(1) if m else ""


def ja_name(src, name="name"):
    m = re.search(r"\b" + name + r":\s*\{([^{}]*)\}", src)
    if not m:
        return ""
    m = re.search(r"""\bja:\s*(['"])((?:\\.|(?!\1).)*)\1""", m.group(1))
    return m.group(2).replace("\\'", "'").replace('\\"', '"') if m else ""


def norm(s):
    return re.sub(r"[\s・･&＆!！?？\-ー－]", "", html.unescape(s or "")).lower()


def num_of(local):
    return int(local) if re.fullmatch(r"\d+", local or "") else None


def tcgdex_sets(raw):
    """{set id: {"id", "serie", "name", "official", "cards": {local: {"name", "rarity", "cm"}}}} from data-asia."""
    tar = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz")
    files = {}
    for m in tar.getmembers():
        parts = m.name.split("/")
        if m.isfile() and len(parts) >= 3 and parts[1] == "data-asia" and m.name.endswith(".ts"):
            files["/".join(parts[2:])] = tar.extractfile(m).read().decode("utf-8")
    serie_id = {p[:-3]: top_id(s) or p[:-3] for p, s in files.items() if p.count("/") == 0}
    sets = {}
    for p, s in files.items():
        if p.count("/") == 1:
            serie, folder = p[:-3].split("/")
            cc = re.search(r"cardCount:\s*\{[^}]*official:\s*(\d+)", s)
            sets[(serie, folder)] = {"id": top_id(s) or folder, "serie": serie_id.get(serie, serie), "name": ja_name(s),
                                     "official": int(cc.group(1)) if cc else 0, "cards": {}}
    for p, s in files.items():
        if p.count("/") != 2:
            continue
        serie, folder, fn = p.split("/")
        st = sets.get((serie, folder))
        nm = ja_name(s)
        if not st or not nm:                      # Korean / Chinese only cards
            continue
        cms = [int(x) for x in re.findall(r"\bcardmarket:\s*(\d+)", s)]
        st["cards"][fn[:-3]] = {"name": nm, "rarity": field(s, "rarity"), "cm": cms[0] if cms else 0}
    return {st["id"]: st for st in sets.values()}


def limitless_sets(cache, pages, fresh_days):
    """Limitless sets: [{"code", "name" (English), "ja" (Japanese set name), "cards": [(number, Japanese name, rarity)]}].
    pages: folder keeping the set pages between runs (the nightly build fetches again only the list of sets, the
    sets released in the last fresh_days days, promos and sets without a date: not ~270 pages each night)."""
    t = download(LL, cache, "pj_ll_sets.html").decode("utf-8")
    sets = re.findall(r'<a href="/cards/jp/([A-Za-z0-9-]+)"><img[^>]*>\s*([^<]*?)\s*<span class="code annotation">[^<]*</span></a></td>\s*'
                      r'<td><a[^>]*>([^<]*)</a>', t)
    out, today = [], datetime.date.today()
    for code, name, date in {x[0]: x for x in sets}.values():
        try:
            d = datetime.datetime.strptime(date.strip(), "%d %b %y").date()
        except ValueError:
            d = None
        keep = pages and os.path.exists(os.path.join(pages, f"pj_ll_{code}.html")) and d and (today - d).days > fresh_days
        if pages and not keep and os.path.exists(os.path.join(pages, f"pj_ll_{code}.html")):
            os.remove(os.path.join(pages, f"pj_ll_{code}.html"))
        try:
            page = download(f"{LL}/{code}?display=list", pages or cache, f"pj_ll_{code}.html", pause=0.5).decode("utf-8")
        except Exception as e:
            print("limitless: page impossible", code, e)
            continue
        jname = re.search(r'class="card-set" data-tooltip="([^"]*)"', page)
        cards = []
        for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
            m = re.search(r'<a href="/cards/jp/' + re.escape(code) + r'/([^"]+)">\s*([^<]*?)\s*</a></td>\s*<td><a[^>]*>\s*([^<]*?)\s*</a>', row)
            if not m:
                continue
            cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
            rar = re.sub(r"<[^>]+>|\s+", " ", cells[4]).strip() if len(cells) > 4 else ""
            cards.append((m.group(1), html.unescape(m.group(3)), rar))
        out.append({"code": code, "name": html.unescape(name), "ja": html.unescape(jname.group(1)) if jname else "", "cards": cards})
    return out


JA_CHARS = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]")
# Japanese words around a Pokémon name: (Japanese, English before, French after or before)
FORMS = [("かがやく", "Radiant {}", "{} radieux"), ("メガ", "Mega {}", "Méga-{}"), ("アローラ", "Alolan {}", "{} d'Alola"),
         ("ガラル", "Galarian {}", "{} de Galar"), ("ヒスイ", "Hisuian {}", "{} de Hisui"), ("パルデア", "Paldean {}", "{} de Paldea"),
         ("ロケット団の", "Team Rocket's {}", "{} de la Team Rocket"), ("ダーク", "Dark {}", "{} obscur"), ("ひかる", "Shining {}", "{} brillant")]


def species_names(raw):
    """[(Japanese name, English, French)], longest Japanese name first (PokeAPI species names)."""
    import csv
    by = collections.defaultdict(dict)
    for r in csv.DictReader(io.StringIO(raw.decode("utf-8"))):
        by[r["pokemon_species_id"]][r["local_language_id"]] = r["name"]
    out = [(x["11"], x.get("9", ""), x.get("5", "")) for x in by.values() if x.get("11") and x.get("9")]
    return sorted(out, key=lambda x: -len(x[0]))


def species_in(name, species):
    """English name of the Pokémon whose Japanese name is in the card name ("タケシのイワーク" -> "Onix"), or ""."""
    return next((en for ja, en, fr in species if ja in name), "")


def translate(name, species):
    """"コライドンex" -> ("Koraidon ex", "Koraidon ex"); None when a Japanese word is left (trainers, energies…)."""
    for ja, en, fr in species:
        i = name.find(ja)
        if i < 0:
            continue
        pre, post = name[:i], name[i + len(ja):].strip()
        e, f = en, fr or en
        for w, fe, ff in FORMS:
            if pre.endswith(w):
                pre = pre[: -len(w)]; e, f = fe.format(e), ff.format(f)
        if JA_CHARS.search(pre + post) or pre.strip():
            return None
        post = re.sub(r"(?<=[A-Z])ex$", " ex", re.sub(r"^(?=[A-Za-z])", " ", post))   # "ex", "VMAX" -> " ex"; "Xex" -> " X ex"
        return e + post, f + post
    return None


# sets before 2010 that Pokellector shows (jp.pokellector.com/<slug>-Expansion/): picture and English name of each card
POKELLECTOR = {"PMCG1": "Expansion-Pack", "PMCG2": "Pokemon-Jungle", "PMCG3": "Mystery-of-the-Fossils", "PMCG4": "Rocket-Gang",
               "PMCG5": "Leaders-Stadium", "PMCG6": "Challenge-from-the-Darkness", "neo1": "Gold-Silver-to-a-New-World",
               "neo2": "Crossing-the-Ruins", "neo3": "Awakening-Legends", "neo4": "Darkness-and-to-Light", "VS1": "Pokemon-VS",
               "E2": "The-Town-on-No-Map", "Pt1": "Galactics-Conquest", "Pt2": "Bonds-to-the-End-of-Time", "Pt3": "Beat-of-the-Frontier",
               "Pt4": "Advent-of-Arceus", "L1a": "HeartGold-Collection", "L1b": "SoulSilver-Collection", "L2": "Reviving-Legends",
               "L3": "Clash-at-the-Summit", "LL": "Lost-Link"}
PKL = "https://jp.pokellector.com/{}-Expansion/"
# Japanese expansions neither TCGdex nor Limitless list (2003-2010: ADV, DP, Platinum, HeartGold & SoulSilver, promos, decks):
# their cards come from the Cardmarket catalogue (English names, numbers, products), pictures from Pokellector when it has the set
CM_ONLY = {"ADV2|Miracle of the Desert": "", "ADV3|Rulers of the Heavens": "", "ADVex1|Magma VS Aqua: Two Ambitions": "",
           "ADV4|Undone Seal": "", "WCP|World Champions Pack": "", "DP1|Space-Time Creation": "", "DP2|Secret of the Lakes": "",
           "DP3|Shining Darkness": "", "DP4m|Moonlit Pursuit": "", "DP4d|Dawn Dash": "", "DP5c|Cry from the Mysterious": "",
           "DP5t|Temple of Anger": "", "IFDS|Intense Fight in the Destroyed Sky": "", "Pt1|Galactic's Conquest": "Galactics-Conquest",
           "Pt2|Bonds to the End of Time": "Bonds-to-the-End-of-Time", "Pt3|Beat of the Frontier": "Beat-of-the-Frontier",
           "Pt4|Advent of Arceus": "Advent-of-Arceus", "L1HG|HeartGold Collection": "HeartGold-Collection",
           "L1SS|SoulSilver Collection": "SoulSilver-Collection", "L2|Reviving Legends": "Reviving-Legends",
           "L3|Clash at the Summit": "Clash-at-the-Summit", "LL|Lost Link": "Lost-Link", "DP-P|DP Promos": "DP-Promos",
           "DPt-P|DPt Promos": "DPt-Promos", "PPP-P|PPP Promos": "PPP-Promos", "PtS|Shaymin LV.X Collection Pack": "Shaymin-LVX-Collection-Pack",
           "ADV-P|ADV Promos": "", "PCG-P|PCG Promos": "", "L-P|L-P Promos": "", "SI-JP|Southern Islands JP": "",
           **{k: "" for k in ("BSDb|Blastoise Battle Starter Deck", "BSDm|Magmortar Battle Starter Deck", "BSDr|Raichu Battle Starter Deck",
                              "BSDt|Torterra Battle Starter Deck", "BtD|Bastiodon the Defender", "RtA|Rampardos the Attacker",
                              "DP3d|Dialga LV.X Constructed Standard Deck", "DP3p|Palkia LV.X Constructed Standard Deck",
                              "DPtD|Dialga DPt Half Deck", "DPtG|Giratina DPt Half Deck", "DPtP|Palkia DPt Half Deck",
                              "L2s|Steelix Constructed Standard Deck", "L2t|Tyranitar Constructed Standard Deck", "PtCH|Chimchar DPt Half Deck",
                              "PtC|Charizard SP Half Deck", "PtGL|Gallade SP Half Deck", "PtG|Garchomp SP Half Deck", "PtI|Infernape SP Half Deck",
                              "PtM|Mewtwo LV.X Collection Pack", "PtPK|Pikachu DPt Half Deck", "PtP|Piplup DPt Half Deck",
                              "PtR|Regigigas LV.X Collection Pack", "PtT|Turtwig DPt Half Deck", "advA|Treecko Constructed Starter Deck",
                              "advB|Torchic Constructed Starter Deck", "advC|Mudkip Constructed Starter Deck", "advD|Flygon Constructed Starter Deck",
                              "advE|Salamence Constructed Starter Deck", "advF|Magma Deck Kit", "advG|Aqua Deck Kit", "advH|Gift Box Latias ex",
                              "advI|Gift Box Latios ex", "advJ|Metagross Constructed Starter Deck",
                              "pcgA|Venusaur, Charizard & Blastoise Random Constructed Starter Decks", "pcgB|Deoxys Constructed Starter Deck",
                              "pcgC|Rayquaza Constructed Starter Deck", "pcgD|Black Deck Kit", "pcgE|Silver Deck Kit", "pcgF|Gift Box Emerald",
                              "pcgG|Quick Construction Packs", "pcgH|Meganium Constructed Starter Deck", "pcgI|Typhlosion Constructed Starter Deck",
                              "pcgJ|Feraligatr Constructed Starter Deck", "pcgK|Mirage's Mew Constructed Starter Deck", "pcgL|Master Kit",
                              "pcgM|Holon Research Tower Fire Quarter Deck", "pcgN|Holon Research Tower Water Quarter Deck",
                              "pcgO|Holon Research Tower Lightning Quarter Deck", "pcgP|Ocean's Kyogre ex Constructed Starter Deck",
                              "pcgQ|Earth's Groudon ex Constructed Starter Deck", "pcgR|Shockwave! Tyranitar ex Constructed Standard Deck",
                              "pcgS|Imprison! Gardevoir ex Constructed Standard Deck")}}
SEALED = re.compile(r"\b(booster|box|entry pack|starter deck|theme deck|half deck|deck kit|bundle|tin|blister|portfolio|"
                    r"constructed (?:standard|starter) deck|collection pack|construction pack|quarter deck|master kit|the (?:defender|attacker))\b|\bset$", re.I)


def en_to_ja(name, species):
    """"Dialga Lv.68" -> "ディアルガ Lv.68" (Japanese name of the Pokémon); the English name when there is none."""
    for ja, en, fr in sorted(species, key=lambda x: -len(x[1])):
        m = re.search(r"(?<![A-Za-z])" + re.escape(en) + r"(?![a-z])", name)
        if m:
            return name[:m.start()] + ja + name[m.end():]
    return name


def pokellector(slug, cache, pages):
    """[(number, English name, picture key "p:311/Bulbasaur.EXP.1.37251")] of a Pokellector set; [] if unavailable."""
    try:
        t = download(PKL.format(slug), pages or cache, f"pj_pkl_{slug}.html", pause=1).decode("utf-8")
    except Exception as e:
        print("pokellector: page impossible", slug, e); return []
    out = []
    for key, name in re.findall(r'<img class="card lazyload" data-src="https://den-cards\.pokellector\.com/([^"]+)\.thumb\.png">\s*</a>\s*'
                                r'<div class="plaque">([^<]*)</div>', t):
        out.append((key.split(".")[-2], re.sub(r"^#\S+\s+-\s+", "", html.unescape(name).strip()), "p:" + key))   # "#1 - Wurmple"
    return out


def cm_norm_num(s):
    return re.sub(r"^0+(?=\d)", "", re.sub(r"[^A-Z0-9]", "", (s or "").upper()))


def latin(s):
    s = (s or "").replace("&", "and").replace("♂", "m").replace("♀", "f").replace("δ", "deltaspecies")
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower())


# sets before 2010 (TCGdex only: Japanese names): English name and Cardmarket expansion ("code|name" of the catalogue).
# Their cards carry no number (or another one than Cardmarket's): found there by their name.
OLD = {"PMCG1": "EXP|Expansion Pack", "PMCG2": "PJU|Pokémon Jungle", "PMCG3": "MFO|Mystery of the Fossils", "PMCG4": "ROG|Rocket Gang",
       "PMCG5": "G1|Leaders' Stadium", "PMCG6": "G2|Challenge from the Darkness", "neo1": "N1|Gold, Silver, to a New World...",
       "neo2": "N2|Crossing the Ruins...", "neo3": "N3|Awakening Legends", "neo4": "N4|Darkness, and to Light...",
       "VS1": "VS|Pokémon Card VS", "web1": "WEB|Pokémon Card web", "E1": "EC1|Base Expansion Pack", "E2": "EC2|The Town on No Map",
       "E3": "EC3|Wind from the Sea", "E4": "EC4|Split Earth", "E5": "EC5|Mysterious Mountains", "ADV1": "ADV1|ADV Expansion Pack",
       "ADV2": "ADV2|Miracle of the Desert", "ADV3": "ADV3|Rulers of the Heavens", "ADV4": "ADVex1|Magma VS Aqua: Two Ambitions",
       "ADV5": "ADV4|Undone Seal", "PCG1": "PCG1|Flight of Legends", "PCG2": "PCG2|Clash of the Blue Sky", "PCG3": "PCG3|Rocket Gang Strikes Back",
       "PCG4": "PCG4|Golden Sky, Silvery Ocean", "PCG5": "PCG5|Mirage Forest", "PCG6": "PCG6|Holon Research Tower", "PCG7": "PCG7|Holon Phantom",
       "PCG8": "PCG8|Miracle Crystal", "PCG9": "PCG9|Offense and Defense of the Furthest Ends", "PCG10": "WCP|World Champions Pack",
       "DP1a": "DP1|Space-Time Creation", "DP1b": "DP1|Space-Time Creation", "DP2": "DP2|Secret of the Lakes", "DP3": "DP3|Shining Darkness",
       "DP4a": "DP4m|Moonlit Pursuit", "DP4b": "DP4d|Dawn Dash", "DP5a": "DP5c|Cry from the Mysterious", "DP5b": "DP5t|Temple of Anger",
       "DP6": "IFDS|Intense Fight in the Destroyed Sky", "Pt1": "Pt1|Galactic's Conquest", "Pt2": "Pt2|Bonds to the End of Time",
       "Pt3": "Pt3|Beat of the Frontier", "Pt4": "Pt4|Advent of Arceus", "L1a": "L1HG|HeartGold Collection", "L1b": "L1SS|SoulSilver Collection",
       "L2": "L2|Reviving Legends", "L3": "L3|Clash at the Summit", "LL": "LL|Lost Link"}


def similar(a, b):
    a, b = latin(a), latin(b)
    return bool(a and b) and (a == b or (min(len(a), len(b)) >= 4 and (a in b or b in a)) or difflib.SequenceMatcher(None, a, b).ratio() >= 0.75)


OTHER_ASIA = re.compile(r"korean|chinese|thai|indonesian|taiwan|/(?:ID|TH|KR|CN|TW)\b", re.I)


def cardmarket_ids(recs, cat, intl=(), forced=None, intl_ids=frozenset()):
    """Cardmarket product of every card, from the catalogue (tools/pokemon_jp_cm_ids.json, import_pj_catalog.py).
    recs: [(entry, set name, set codes, number, English name or "")]; entry[3] = id (TCGdex's, or 0), or a list of the
    candidate ids when the catalogue has several products under that number and the name does not tell them apart.
    Each set is paired with the Cardmarket expansion(s) whose numbers and names fit its cards best, among those with
    the same code or a close name, those of the TCGdex ids of its cards, and those holding its cards (name + number).
    intl: codes of the international game's expansions (a Japanese set like "151" must not take "151" MEW)."""
    # Chinese editions ("CSV2C|Miracle Journey", "CBB2C|…") are not Japanese ones either
    cat = {k: v for k, v in cat.items() if not OTHER_ASIA.search(k) and not re.match(r"(?:CS|CBB)[^|]*C\|", k)}
    # international expansions (most of their products are in the Pokémon base, app/data/pokemon.json): never Japanese
    if intl_ids:
        cat = {k: v for k, v in cat.items()
               if sum(x[0] in intl_ids for lst in v.values() for x in lst) <= 0.5 * sum(len(lst) for lst in v.values())}
    byid = {i: k for k, cs in cat.items() for lst in cs.values() for i, *_ in lst}
    at, named = collections.defaultdict(set), collections.defaultdict(set)
    for k, cs in cat.items():
        for n, lst in cs.items():
            for _, nm, *_ in lst:
                at[(latin(nm), n)].add(k); named[latin(nm)].add(k)
    by_set = collections.defaultdict(list)
    for r in recs:
        by_set[r[1]].append(r)
    st, pairing = collections.Counter(), {}
    for sname, rs in by_set.items():
        codes = {c.lower().replace("-", "") for c in rs[0][2] if c}
        near = {k for k in cat if k.split("|")[0].lower().replace("-", "") in codes or latin(k.split("|", 1)[1]) == latin(sname)
                or difflib.SequenceMatcher(None, latin(k.split("|", 1)[1]), latin(sname)).ratio() >= 0.85}
        votes = collections.Counter()
        for e, _, _, local, en in rs:
            if e[3] in byid:
                votes[byid[e[3]]] += 2
            if en:
                for k in at.get((latin(en), cm_norm_num(local)), ()):
                    votes[k] += 1
                hits = named.get(latin(en), ())
                if len(hits) <= 40:
                    for k in hits:
                        votes[k] += 0.2
        cand = near | {k for k, _ in votes.most_common(8)}
        n_en = sum(bool(r[4]) for r in rs)

        def score(k):
            cs = cat[k]
            names = {latin(nm) for lst in cs.values() for _, nm, *_ in lst}
            num = sum(cm_norm_num(r[3]) in cs for r in rs)
            nam = sum(any(similar(r[4], x[1]) for x in cs.get(cm_norm_num(r[3]), [])) for r in rs if r[4])
            anyw = sum(latin(r[4]) in names for r in rs if r[4])
            sc = (num + nam + anyw) / (len(rs) + 2 * n_en)
            code = k.split("|")[0]
            same_code = code.lower().replace("-", "") in codes                # the set's own code: a strong sign
            return sc + (0.3 if same_code else 0.15 if k in near else 0) - (0.15 if code.upper() in intl and not re.search(r"[a-z]", code) else 0)
        ranked = sorted(((score(k), k) for k in cand), reverse=True)
        ranked = [k for sc, k in ranked if sc >= 0.35]
        if (forced or {}).get(sname) in cat:
            ranked = [forced[sname]]
        if not ranked:
            st["extension absente du catalogue"] += len(rs); continue
        best, pairing[sname] = cat[ranked[0]], ranked[0]
        for e, _, _, local, en in rs:
            n = cm_norm_num(local)
            for k in ranked:
                lst = cat[k].get(n)
                if lst and k != ranked[0] and not (en and any(similar(en, x[1]) for x in lst)):
                    lst = None                        # another expansion: only with the same name
                if lst and k == ranked[0] and en and not any(similar(en, x[1]) for x in lst):
                    lst = None                        # another card under this number (oldest sets, decks): by the name below
                if not lst and k == ranked[0] and en:  # numbers differ (oldest sets): the name alone
                    lst = [x for l2 in best.values() for x in l2 if latin(x[1]) == latin(en)] or None
                if not lst:
                    continue
                ids = [x[0] for x in lst]
                if e[3] in ids:
                    st["id TCGdex confirmé"] += 1
                elif len(ids) == 1:
                    st["trouvé" if not e[3] else "corrigé"] += 1; e[3] = ids[0]
                else:
                    same = [x[0] for x in lst if en and similar(en, x[1])]
                    if len(same) == 1:
                        st["trouvé par le nom"] += 1; e[3] = same[0]
                    else:
                        st["plusieurs produits"] += 1; e[3] = same or ids
                break
            else:
                st["numéro absent du catalogue"] += 1
    return st, pairing


NOTCARD = re.compile(SEALED.pattern + r"|\b(?:sleeves?|coins?|jumbo|card set|special set|code card|playmat|binder|file|gift|figure|"
                     r"display frame|case|dice|divider|game code|sheet|card holder|damage counters|packs?|starter set|beginning set|anytime, anywhere)\b"
                     r"|\bdecks?\b(?!\s+(?:bounce|search|cleaner))", re.I)


def japanese_key(k, intl_ids, cat, used):
    """Is this catalogue expansion a Japanese one? (Japanese-style code "sv4a", "JP" in its name, or paired with a set)"""
    code, name = k.split("|", 1)
    if OTHER_ASIA.search(k) or re.match(r"(?:CS|CBB)[^|]*C$", code) or re.fullmatch(r"SV\d+s", code) or code.startswith("x"):
        return False                                   # Chinese, Korean…; "x…: Additionals" are handled apart
    prods = [x for lst in cat[k].values() for x in lst]
    if intl_ids and sum(x[0] in intl_ids for x in prods) > 0.5 * len(prods):
        return False
    return bool(re.search(r"[a-z]", code) or re.search(r"\bJP\b|Japanese", name) or k in used)


def complete_from_catalogue(cat, recs, cards, card_idx, prints, setnames, set_idx, set_meta, pairing, owner, intl_ids, species, st):
    """Every Japanese card Cardmarket sells goes into the base:
    1. "Additionals" ("xsv2a|Pokémon Card 151: Additionals"): the same card with a Poké Ball / Master Ball pattern. They
       become versions of the normal card (same picture, same scan): ids [normal, pattern 1, pattern 2], labels in e[5]
       ("normale" first: the export takes it when no version was chosen).
    2. Any other card of a Japanese expansion still missing (basic energies, promos, decks…): added to its set."""
    taken = {i for e, *_ in recs for i in (e[3] if isinstance(e[3], list) else [e[3]])}
    used = set(pairing.values())
    at = collections.defaultdict(list)                 # (set, number) -> entries
    for e, sname, codes, num, en in recs:
        at[(sname, cm_norm_num(num))].append(e)
    for k, cs in cat.items():
        code, name = k.split("|", 1)
        if not (code.startswith("x") and name.endswith(": Additionals")):
            continue
        base = next((b for b in cat if b.split("|", 1)[0].lower() == code[1:].lower()), None)
        sname = owner.get(base) or next((x for x, v in pairing.items() if v == base), None)
        if not sname:
            continue                                   # an international expansion's Additionals
        for num, lst in cs.items():
            ids = [x[0] for x in lst if x[0] not in taken]
            base_ids = {x[0] for x in cat[base].get(num, [])}
            es = list({id(e): e for e in at.get((sname, cm_norm_num(num)), []) if isinstance(e[3], int) and e[3] in base_ids}.values())
            if not ids or not es:
                st["variante sans carte normale" if ids else "-"] += len(ids) if ids else 0
                continue
            for e in es:
                e[3] = [e[3]] + ids
                e[4] = len(e[3])
                labels = ["normale"] + [f"motif {i + 1}" for i in range(len(ids))]
                e[5:] = [labels]
            taken.update(ids); st["variante motif (version)"] += len(ids)
    for k, cs in cat.items():
        if not japanese_key(k, intl_ids, cat, used):
            continue
        code, name = k.split("|", 1)
        sname = owner.get(k) or next((x for x, v in pairing.items() if v == k), None) or name
        codes, official = set_meta.get(sname, ([code], 0))
        llc = codes[1] if len(codes) > 1 and codes[1] else ""
        if sname not in set_idx:
            set_idx[sname] = len(setnames); setnames.append(sname)
        n = 0
        for num, lst in sorted(cs.items(), key=lambda x: (len(x[0]), x[0])):
            for cid, en, *rr in lst:
                if cid in taken or cid in intl_ids or NOTCARD.search(en) or latin(en) == latin(name):
                    continue
                taken.add(cid); n += 1
                en = re.sub(r"\s*\(V\.\d+[^)]*\)$", "", en)
                pic = f"l:{llc}/{llc}_{int(num)}" if llc and num.isdigit() else ""
                ck = (en, pic or f"{k}/{num}/{cid}")
                if ck not in card_idx:
                    card_idx[ck] = len(cards); cards.append([en, en, pic, "", en_to_ja(en, species)])
                e = [card_idx[ck], set_idx[sname], RARITY_FR.get(rr[0], rr[0]) if rr and rr[0] and rr[0] != "Fixed" else "Carte", cid, 1]
                for c in dict.fromkeys(x.upper() for x in codes if x):
                    prints[f"{c}-{int(num):03d}" if num.isdigit() else f"{c}-{num or 'N' + str(n)}"].append(e)
                if num.isdigit() and official:
                    prints[f"{int(num)}/{official}"].append(e)
                recs.append((e, sname, codes, num, en))
                st["ajoutée (catalogue complet)"] += 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "data", "pokemon_jp.json"))
    ap.add_argument("--cache", help="folder to reuse downloaded sources (local dev)")
    ap.add_argument("--pages", help="folder keeping the Limitless set pages between runs (nightly build)")
    ap.add_argument("--fresh-days", type=int, default=90, help="with --pages: sets younger than this are fetched again")
    a = ap.parse_args()

    td = tcgdex_sets(download(DB, a.cache, "pk_db.tgz"))
    with_pic = {x["id"] for x in json.loads(download(API_CARDS, a.cache, "pj_api_cards.json")) if x.get("image")}
    ll = limitless_sets(a.cache, a.pages, a.fresh_days)
    prices_raw = {g["idProduct"]: g for g in json.loads(download(CM_PRICES, a.cache, "pk_pg6.json"))["priceGuides"]}
    try:
        species = species_names(download(SPECIES, a.cache, "pj_species.csv"))
    except Exception as ex:                       # optional: Japanese names only
        print("pokemon jp: noms des espèces indisponibles", ex); species = []

    by_ja = collections.defaultdict(list)
    for st in td.values():
        by_ja[norm(st["name"])].append(st)
    by_code = {k.lower().replace("-", ""): st for k, st in td.items() if st["cards"]}     # "S-P" = Limitless "SP"
    paired, used = {}, set()
    for s in ll:                                  # Limitless set -> TCGdex set: same code, else same Japanese name
        c = by_code.get(s["code"].lower().replace("-", ""))
        if not c or c["id"] in used:
            c = next((x for x in by_ja.get(norm(s["ja"]), []) if x["id"] not in used and x["cards"]), None) if s["ja"] else None
        if c:
            paired[s["code"]] = c; used.add(c["id"])
    for s in ll:                                  # "拡張パック「ラセンフォース」" (Limitless) = "ラセンフォース" (TCGdex)
        if s["code"] in paired or not s["ja"]:
            continue
        # the title between 「」 must be the whole TCGdex name ("ロケット団" is not "「サトシVSロケット団」")
        q = re.search(r"「([^」]+)」", html.unescape(s["ja"]))
        n = norm(q.group(1)) if q else ""
        c = [x for x in td.values() if x["id"] not in used and x["cards"] and n and norm(x["name"]) == n]
        if len(c) == 1:
            paired[s["code"]] = c[0]; used.add(c[0]["id"])

    cards, card_idx, setnames, set_idx, prints, recs, en_names, set_meta = [], {}, [], {}, collections.defaultdict(list), [], {}, {}
    st_count = collections.Counter()

    def add(set_name, codes, official, local, name, rarity, cm, pic, pic2):
        ck = (name, pic or pic2 or f"{codes[0]}/{local}")
        if ck not in card_idx:                    # [English, French, picture, second picture, Japanese name]
            tr = translate(name, species) if species else None
            if not tr and en_names.get(name):
                tr = (en_names[name], en_names[name])
            st_count["nom traduit" if tr else "nom japonais seul"] += 1
            card_idx[ck] = len(cards); cards.append([*(tr or (name, name)), pic, pic2 if pic2 != pic else "", name])
        if set_name not in set_idx:
            set_idx[set_name] = len(setnames); setnames.append(set_name)
        e = [card_idx[ck], set_idx[set_name], RARITY_FR.get(rarity, rarity) or "Carte", cm, 1]
        set_meta.setdefault(set_name, (codes, official))
        c = cards[card_idx[ck]]
        recs.append((e, set_name, codes, local, c[0] if c[0] != c[4] else ""))
        n = num_of(local)
        for c in dict.fromkeys(x.upper() for x in codes if x):
            prints[f"{c}-{n:03d}" if n is not None else f"{c}-{local.upper()}"].append(e)
        if n is not None and official:
            prints[f"{n}/{official}"].append(e)
        elif n is None:
            prints[f"#{local.upper()}"].append(e)

    for s in ll:
        t = paired.get(s["code"])
        tc = {}
        if t:
            for local, c in t["cards"].items():
                n = num_of(local)
                tc[n if n is not None else local.upper()] = (local, c)
        official = t["official"] if t else 0
        for local, name, rar in s["cards"]:
            n = num_of(local)
            hit = tc.pop(n if n is not None else local.upper(), None)
            tl, c = hit if hit else (None, None)
            tpic = f"t:ja/{t['serie']}/{t['id']}/{tl}" if t and tl and f"{t['id']}-{tl}" in with_pic else ""
            add(s["name"], [t["id"] if t else "", s["code"]], official, local, (c or {}).get("name") or name,
                (c or {}).get("rarity") or rar, (c or {}).get("cm", 0), f"l:{s['code']}/{s['code']}_{local}", tpic)
            st_count["limitless+tcgdex" if c else "limitless seul"] += 1
        if t:                                     # cards of the set Limitless does not list
            for local, c in tc.values():
                tpic = f"t:ja/{t['serie']}/{t['id']}/{local}" if f"{t['id']}-{local}" in with_pic else ""
                add(s["name"], [t["id"], s["code"]], official, local, c["name"], c["rarity"], c["cm"], tpic, "")
                st_count["tcgdex seul"] += 1
    forced, pk_st = {}, collections.Counter()
    for t in td.values():                         # sets before 2010 and others Limitless does not have
        if t["id"] in used:
            continue
        # Pokellector: picture (and English name) of each card, by name, else by number when its numbers are TCGdex's
        pl = pokellector(POKELLECTOR[t["id"]], a.cache, a.pages) if t["id"] in POKELLECTOR else []
        by_name = collections.defaultdict(list)
        for x in pl:
            by_name[latin(x[1])].append(x)
        by_num = {cm_norm_num(x[0]): x for x in pl}
        tr_of = {local: translate(c["name"], species) for local, c in t["cards"].items()} if species else {}
        sp_of = {local: latin(species_in(c["name"], species)) for local, c in t["cards"].items()} if species else {}
        fits = lambda local, x: bool(sp_of.get(local)) and sp_of[local] in latin(x[1])   # "Onix" in "Brock's Onix"
        with_sp = [l for l in t["cards"] if sp_of.get(l)]
        agree = sum(cm_norm_num(l) in by_num and fits(l, by_num[cm_norm_num(l)]) for l in with_sp) >= 0.7 * max(1, len(with_sp))
        for local, c in t["cards"].items():
            tpic = f"t:ja/{t['serie']}/{t['id']}/{local}" if f"{t['id']}-{local}" in with_pic else ""
            tr, hit = tr_of.get(local), None
            if pl:
                if tr and len(by_name.get(latin(tr[0]), [])) == 1:
                    hit = by_name[latin(tr[0])][0]
                elif agree and cm_norm_num(local) in by_num and (not tr or latin(by_num[cm_norm_num(local)][1]) == latin(tr[0])):
                    hit = by_num[cm_norm_num(local)]
                elif tr and by_name.get(latin(tr[0])):   # several prints of that name: the one with this number, else the first
                    hit = next((x for x in by_name[latin(tr[0])] if cm_norm_num(x[0]) == cm_norm_num(local)), by_name[latin(tr[0])][0])
                elif cm_norm_num(local) in by_num and fits(local, by_num[cm_norm_num(local)]):
                    hit = by_num[cm_norm_num(local)]
                elif sp_of.get(local):                # "Brock's Onix": the only card of the set with that Pokémon and owner
                    sp = [x for x in pl if fits(local, x)]
                    hit = sp[0] if len(sp) == 1 else None
                pk_st["image Pokellector" if hit else "sans image Pokellector"] += 1
                pk_st[t["id"] + (" ok" if hit else " non")] += 1
            if hit and not tpic:
                tpic = hit[2]
            if hit and not tr:                    # English name from Pokellector ("Brock's Onix", trainers, energies)
                en_names[c["name"]] = hit[1]
            sn = OLD[t["id"]].split("|", 1)[1] if t["id"] in OLD else t["name"] or t["id"]
            if t["id"] in OLD:
                forced[sn] = OLD[t["id"]]
            add(sn, [t["id"]], t["official"], local, c["name"], c["rarity"], c["cm"], tpic, "")
            st_count["tcgdex seul (extension)"] += 1

    print("pokemon jp: " + ", ".join(f"{k} {v}" for k, v in pk_st.most_common()))
    cat_path = os.path.join(HERE, "pokemon_jp_cm_ids.json")
    cat = json.load(open(cat_path, encoding="utf-8")) if os.path.exists(cat_path) else {}
    pairing, owner, intl_ids = {}, {}, set()
    if cat:
        intl = set(json.load(open(os.path.join(HERE, "pokemon_cm_ids.json"), encoding="utf-8")))
        pk_path = os.path.join(HERE, "..", "app", "data", "pokemon.json")   # built just before, each night
        intl_ids = set()
        if os.path.exists(pk_path):
            for lst in json.load(open(pk_path, encoding="utf-8"))["prints"].values():
                for e in lst:
                    intl_ids.update(e[3] if isinstance(e[3], list) else [e[3]])
        cat = {k: v for k, v in cat.items()
               if not intl_ids or sum(x[0] in intl_ids for lst in v.values() for x in lst) <= 0.5 * sum(len(lst) for lst in v.values())}
        st, pairing = cardmarket_ids(recs, cat, intl, forced)
        print("pokemon jp: Cardmarket " + ", ".join(f"{k} {v}" for k, v in st.most_common()))
        info = {x[0]: x for cs in cat.values() for lst in cs.values() for x in lst}
        for e, *_ in recs:                        # English name (trainers…) and rarity from Cardmarket, where ours have none
            x = info.get(e[3]) if isinstance(e[3], int) else None
            if not x:
                continue
            c = cards[e[0]]
            if c[0] == c[4]:                      # untranslated (Japanese name, or a broken one like "Mime Ex")
                c[0] = c[1] = re.sub(r"\s*\(V\.\d+[^)]*\)$", "", x[1])
            if e[2] in ("Carte", "") and len(x) > 2 and x[2] and x[2] != "Fixed":
                e[2] = RARITY_FR.get(x[2], x[2])
        # cards of the Cardmarket expansion that no source listed (basic energies, some secret rares…): added from the
        # catalogue, picture at Limitless by its usual address (the artwork index skips it if there is none)
        taken = {i for e, *_ in recs for i in (e[3] if isinstance(e[3], list) else [e[3]])}
        # an expansion's missing cards go to one set only: the one holding most of its cards, and only if most of
        # that set's cards are in it (a 14-card deck paired with a 350-card expansion does not take its other cards)
        ids_of = {k: {x[0] for lst in cs.values() for x in lst} for k, cs in cat.items()}
        hold = collections.Counter()
        for e, sname, *_ in recs:
            k = pairing.get(sname)
            if k and any(i in ids_of[k] for i in (e[3] if isinstance(e[3], list) else [e[3]])):
                hold[sname] += 1
        size = collections.Counter(r[1] for r in recs)
        owner = {}
        for sname, k in pairing.items():
            if hold[sname] >= 0.5 * size[sname] and hold[sname] > hold.get(owner.get(k), -1):
                owner[k] = sname
        for key, sname in owner.items():
            codes, official = set_meta.get(sname, ([], 0))
            llc = codes[1] if len(codes) > 1 and codes[1] else ""
            for num, lst in cat[key].items():
                for cid, en, *rr in lst:
                    if cid in taken or SEALED.search(en) or not num:
                        continue
                    taken.add(cid)
                    en = re.sub(r"\s*\(V\.\d+[^)]*\)$", "", en)
                    pic = f"l:{llc}/{llc}_{int(num)}" if llc and num.isdigit() else ""
                    ck = (en, pic or f"{key}/{num}/{cid}")
                    if ck not in card_idx:
                        card_idx[ck] = len(cards); cards.append([en, en, pic, "", en_to_ja(en, species)])
                    e = [card_idx[ck], set_idx[sname], RARITY_FR.get(rr[0], rr[0]) if rr and rr[0] and rr[0] != "Fixed" else "Carte", cid, 1]
                    for c in dict.fromkeys(x.upper() for x in codes if x):
                        prints[f"{c}-{int(num):03d}" if num.isdigit() else f"{c}-{num}"].append(e)
                    if num.isdigit() and official:
                        prints[f"{int(num)}/{official}"].append(e)
                    recs.append((e, sname, codes, num, en))
                    st_count["ajoutée du catalogue Cardmarket"] += 1
    taken = {i for e, *_ in recs for i in (e[3] if isinstance(e[3], list) else [e[3]])}
    for key, slug in CM_ONLY.items():              # expansions only Cardmarket lists (with Pokellector pictures)
        cs = cat.get(key)
        if not cs or any(i in taken for lst in cs.values() for i, *_ in lst):
            continue
        code, sname = key.split("|", 1)
        pl = pokellector(slug, a.cache, a.pages) if slug else []
        pnum = {cm_norm_num(x[0]): x for x in pl}
        k = 0
        for num, lst in sorted(cs.items(), key=lambda x: (len(x[0]), x[0])):
            for cid, en, *_ in lst:
                if SEALED.search(en):
                    continue
                k += 1
                hit = pnum.get(num) if num and num in pnum and similar(re.sub(r"\s+Lv\.?\s*\d+$", "", en), pnum[num][1]) else None
                if not hit:
                    same = [x for x in pl if latin(x[1]) == latin(re.sub(r"\s+Lv\.?\s*\d+$", "", en))]
                    hit = same[0] if len(same) == 1 else None
                ja = en_to_ja(en, species)
                ck = (ja, hit[2] if hit else f"{code}/{num or k}/{cid}")
                if ck not in card_idx:
                    card_idx[ck] = len(cards); cards.append([en, en, hit[2] if hit else "", "", ja])
                if sname not in set_idx:
                    set_idx[sname] = len(setnames); setnames.append(sname)
                e = [card_idx[ck], set_idx[sname], "Carte", cid, 1]
                # numbered: "PT1-079"; else (oldest DP sets): no number on the card, a key of its own
                prints[f"{code.upper()}-{int(num):03d}" if num.isdigit() else f"{code.upper()}-{num or 'N' + str(k)}"].append(e)
                recs.append((e, sname, [code], num, en))
                st_count["catalogue Cardmarket" + (" + image Pokellector" if hit else "")] += 1
    if cat:
        complete_from_catalogue(cat, recs, cards, card_idx, prints, setnames, set_idx, set_meta, pairing, owner, intl_ids, species, st_count)
    for e, *_ in recs:
        st_count["cm" if e[3] else "sans cm"] += 1

    # Bulbapedia pictures (tools/import_pj_bulbapedia.py) of the cards with a Cardmarket product: the picture of a card
    # that has none, else its second picture (when the first one is missing on its site, the app and the index use it)
    pics_path = os.path.join(HERE, "pokemon_jp_pictures.json")
    bp = json.load(open(pics_path, encoding="utf-8")) if os.path.exists(pics_path) else {}
    for e, *_ in recs:
        cid = e[3][0] if isinstance(e[3], list) and e[3] else e[3]
        src = bp.get(str(cid)) if isinstance(cid, int) else None
        if not src:
            continue
        c = cards[e[0]]
        key = ("g:" + src.split("images.pokemontcg.io/", 1)[1].rsplit(".", 1)[0] if "images.pokemontcg.io/" in src
               else "b:" + src.split("/media/upload/", 1)[-1])
        if not c[2]:
            c[2] = key; st_count["image Bulbapedia"] += 1
        elif not c[3] and c[2] != key:
            c[3] = key; st_count["image de secours Bulbapedia"] += 1

    prices = {}
    for lst in prints.values():
        for e in lst:
            for i in (e[3] if isinstance(e[3], list) else [e[3]]):
                g = prices_raw.get(i)
                if g:
                    prices[str(i)] = [g.get("trend") or g.get("trend-holo"), g.get("low") or g.get("low-holo"), g.get("avg7") or g.get("avg7-holo"), g.get("avg1") or g.get("avg1-holo")]
    try:
        exp = exp_map(6, prints, a.cache)
    except Exception as ex:
        print("pokemon jp: expansions Cardmarket indisponibles", ex); exp = {}
    out = {"v": datetime.date.today().isoformat(), "img": "", "cards": cards, "sets": setnames, "prints": prints, "prices": prices, "exp": exp}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"pokemon jp: extensions Limitless {len(ll)} (dont {len(paired)} reliées à TCGdex), TCGdex {len(td)} | cartes {len(cards)} | "
          f"clés {len(prints)} | prix {len(prices)} | " + ", ".join(f"{k} {v}" for k, v in st_count.most_common()) +
          f" | {os.path.getsize(a.out) // 1024} Ko")


if __name__ == "__main__":
    sys.exit(main())
