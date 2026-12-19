"""Textes de l'interface (FR / EN) : extraction des chaînes françaises et remplacement par t("clé").

  python tools/i18n.py scan  <fichier.js|.html> --prefix app        liste les textes trouvés (n°, ligne, texte, contexte)
  python tools/i18n.py apply <fichier> --prefix app --dict app/i18n/fr.js [--skip skip.txt]
        remplace les textes (sauf ceux de skip.txt, un texte ou un n° par ligne) et ajoute les clés au dictionnaire
  python tools/i18n.py en <traductions.tsv> --dict app/i18n/en.js    ajoute « clé<TAB>texte anglais »
  python tools/i18n.py check --dict app/i18n/fr.js                   clés françaises sans traduction anglaise
  python tools/i18n.py todo --dict app/i18n/fr.js                    « clé<TAB>français » des clés à traduire

Le français reste identique : t() renvoie le texte français d'origine ; les morceaux ${…} deviennent {0}, {1}…
Dans le HTML, les éléments reçoivent data-i18n (nœuds de texte directs), data-i18n-html (contenu à mise en forme
simple) ou data-i18n-attr (title, aria-label, placeholder, alt) ; la page n'est modifiée qu'en anglais.
"""
import argparse, json, re, sys, unicodedata
from pathlib import Path

ACC = "àâäçéèêëîïôöûùüÿœæÀÂÄÇÉÈÊËÎÏÔÖÛÙÜŸŒÆ"
FR_WORDS = set("""le la les des du un une de et ou pour sur dans pas avec en au aux est sont cette ce ces ton ta tes vos votre
tu te toi ici ni ne plus moins sans par que qui quoi encore déjà aucun aucune rien tout tous toutes nouvelle nouveau""".split())
INLINE = {"b", "strong", "i", "em", "br", "small", "u", "code", "kbd", "sup", "sub", "s"}
VOID = {"br", "img", "input", "meta", "link", "hr", "source", "area", "base", "col", "embed", "param", "track", "wbr", "use", "path", "rect", "circle", "line", "polyline", "polygon", "stop", "ellipse"}
ATTRS = ("title", "aria-label", "placeholder", "alt", "data-tip")


def fold(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def plain(text):
    """Texte sans balises, entités ni marqueurs {n}."""
    t = re.sub(r"<[^>]*>", " ", text)
    t = re.sub(r"&[a-z#0-9]+;", " ", t)
    t = re.sub(r"\x00\d+\x00|\{\d+\}", " ", t)
    return t


DATA = set("""French English German Italian Spanish Portuguese Japanese American Korean Chinese Yu-Gi-Oh YuGiOh Riftbound
OnePiece Pokemon Magic Cardmarket Vinted eBay WebGPU Foil Platinum NoFrames NotAllowedError AbortError Enter Escape Display
Bundle Booster Deck Blister Pokébox Promo Beckett Auto-Pricing PowerTools SkanR Discord Google Supabase PSA BGS CGC PCA""".split()) | {
    "One Piece", "Pokémon", "Pokémon JP", "Naruto Mythos", "NarutoMythos", "fr-FR", "SkanR TCG", "Pokemon japanese"}


def is_french(text, html=False):
    t = plain(text).strip()
    if t in DATA or re.fullmatch(r"(?:\{\d+\}\s*)?(?:One Piece|Pokemon|Riftbound|Magic)(?:\s*\{\d+\})*", plain(text).replace("\x00", "").strip()):
        return False
    if re.search(r"\[[a-z-]+(=|\])|^\s*[a-z-]+=\"|\b(data|aria)-[a-z-]+=\"\{|\.(json|jpg|png|zip|webp|csv)\b|\?w=|^&|\(prefers-|^[a-z]+(,[a-z_]+)+$|^\S+/\S+$", t):
        return False
    if len(re.findall(r"[A-Za-z" + ACC + "]", t)) < 2:
        return False
    if re.search(r"^(https?:|\.?/|#|\.[a-z]|data:)", t) or re.search(r"[{};]\s*$", t) and ":" in t:
        return False
    if t.startswith("sb_publishable_") or re.fullmatch(r"[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+", t):  # clés de traduction, propriétés
        return False
    if re.fullmatch(r"[a-z0-9_\-.:/]+", t):  # identifiants, classes, chemins
        return False
    if re.fullmatch(r"[A-Z0-9_\-]+", t):  # sigles (NM, YCS…)
        return False
    if html:
        return True
    if re.search("[" + ACC + "]", t):
        return True
    words = re.findall(r"[A-Za-zÀ-ÿ']+", t)
    if len(words) >= 2:
        return True
    return bool(words) and words[0][0].isupper() and len(words[0]) >= 3


# ---------------------------------------------------------------- JavaScript
KW_BEFORE_REGEX = {"return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"}


class Lit:
    def __init__(self, kind, start, end, parts, quote):
        self.kind, self.start, self.end, self.parts, self.quote = kind, start, end, parts, quote
        # parts : [("text", raw, s, e) | ("expr", src, s, e)]  (s, e : positions du contenu dans la source)


def lex(src):
    """Toutes les chaînes et gabarits de src (gabarits imbriqués compris)."""
    out = []
    n = len(src)

    def code(i, until_brace):
        depth = 0
        last = ""  # dernier caractère significatif ou mot-clé
        while i < n:
            c = src[i]
            if c in " \t\r\n":
                i += 1
                continue
            if src.startswith("//", i):
                j = src.find("\n", i)
                i = n if j < 0 else j
                continue
            if src.startswith("/*", i):
                j = src.find("*/", i + 2)
                i = n if j < 0 else j + 2
                continue
            if c in "\"'":
                j = i + 1
                while j < n and src[j] != c:
                    if src[j] == "\\":
                        j += 1
                    elif src[j] == "\n":
                        break
                    j += 1
                out.append(Lit("str", i, j + 1, [("text", src[i + 1:j], i + 1, j)], c))
                i = j + 1
                last = "a"
                continue
            if c == "`":
                i = template(i)
                last = "a"
                continue
            if c == "/":
                if last == "" or last in "(,=:[!&|?{};+-*%<>~^" or last in KW_BEFORE_REGEX:
                    j = i + 1
                    cls = False
                    while j < n:
                        d = src[j]
                        if d == "\\":
                            j += 2
                            continue
                        if d == "[":
                            cls = True
                        elif d == "]":
                            cls = False
                        elif d == "/" and not cls:
                            break
                        elif d == "\n":
                            break
                        j += 1
                    j += 1
                    while j < n and src[j].isalpha():
                        j += 1
                    i = j
                    last = "a"
                    continue
                i += 1
                last = "/"
                continue
            if c == "{":
                depth += 1
            elif c == "}":
                if until_brace and depth == 0:
                    return i
                depth -= 1
            if c.isalnum() or c in "_$":
                j = i
                while j < n and (src[j].isalnum() or src[j] in "_$"):
                    j += 1
                w = src[i:j]
                last = w if w in KW_BEFORE_REGEX else "a"
                i = j
                continue
            last = c
            i += 1
        return i

    def template(i):
        parts = []
        j = i + 1
        s = j
        while j < n:
            c = src[j]
            if c == "\\":
                j += 2
                continue
            if c == "`":
                parts.append(("text", src[s:j], s, j))
                out.append(Lit("tpl", i, j + 1, parts, "`"))
                return j + 1
            if src.startswith("${", j):
                parts.append(("text", src[s:j], s, j))
                e = code(j + 2, True)
                parts.append(("expr", src[j + 2:e], j + 2, e))
                j = e + 1
                s = j
                continue
            j += 1
        return n

    code(0, False)
    return out


def unescape_js(raw):
    def rep(m):
        e = m.group(1)
        return {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", "'": "'", '"': '"', "`": "`", "$": "$", "/": "/", "0": "\0"}.get(e[0], None) if len(e) == 1 else (
            chr(int(e[2:-1], 16)) if e.startswith("u{") else chr(int(e[1:], 16)))
    return re.sub(r"\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)", lambda m: rep(m) if rep(m) is not None else m.group(1), raw)


def combined(lit):
    """Texte du littéral avec \x00n\x00 à la place des expressions, et correspondance position -> source."""
    txt, pos, exprs = [], [], []
    for p in lit.parts:
        if p[0] == "text":
            for k, ch in enumerate(p[1]):
                txt.append(ch)
                pos.append(p[2] + k)
        else:
            mark = "\x00%d\x00" % len(exprs)
            exprs.append(p)
            for k, ch in enumerate(mark):
                txt.append(ch)
                pos.append(p[2] - 2 if k == 0 else p[3])  # début : "${", fin : "}"
    return "".join(txt), pos, exprs


def tags_in(s):
    return [m.group(1).lower() for m in re.finditer(r"<\s*/?\s*([a-zA-Z][a-zA-Z0-9-]*)", s)]


def candidates_js(src, prefix):
    """Liste de dict : id, start, end (source), fr (valeur), exprs (sources), kind, line, ctx, nested."""
    lits = lex(src)
    res = []
    for lit in lits:
        txt, pos, exprs = combined(lit)
        if "<" in txt and re.search(r"<\s*/?\s*[a-zA-Z]", txt) and not set(tags_in(txt)) <= INLINE:
            # HTML : morceaux de texte entre balises + attributs
            chunks = []
            # morceaux de texte entre balises « de bloc » (les balises de mise en forme restent dans le texte)
            cuts = [0]
            for m in re.finditer(r"<\s*/?\s*([a-zA-Z][a-zA-Z0-9-]*)[^<>]*>", txt):
                if m.group(1).lower() not in INLINE or re.search(r"\sid=", m.group(0)):
                    cuts += [m.start(), m.end()]
            cuts.append(len(txt))
            for a, b in zip(cuts[0::2], cuts[1::2]):
                seg = txt[a:b]
                if "<" in seg.replace("<b", "").replace("</b", "") and re.search(r"<(?!/?(%s)\b)" % "|".join(INLINE), seg):
                    continue
                if not seg.strip():
                    continue
                # pas de morceau à cheval sur un attribut ouvert : on vérifie qu'on est hors balise
                ls, rs = len(seg) - len(seg.lstrip()), len(seg) - len(seg.rstrip())
                a, b = a + ls, b - rs
                chunks.append((a, b, "text"))
            for m in re.finditer(r"\b(" + "|".join(ATTRS) + r')="([^"]*)"', txt):
                chunks.append((m.start(2), m.end(2), "attr"))
            # un morceau de texte doit être hors balise
            for a, b, k in chunks:
                seg = txt[a:b]
                if k == "text":
                    before = txt[:a]
                    if before.rfind("<") > before.rfind(">"):
                        continue
                if not is_french(seg):
                    continue
                # les marqueurs inclus doivent être complets
                if seg.count("\x00") % 2:
                    continue
                res.append(make(lit, txt, pos, exprs, a, b, src, "chunk"))
        else:
            if not is_french(txt):
                continue
            res.append(make(lit, txt, pos, exprs, 0, len(txt), src, "whole"))
    # contexte et exclusions automatiques
    out = []
    for c in res:
        before = src[max(0, c["lstart"] - 60):c["lstart"]]
        after = src[c["lend"]:c["lend"] + 30]
        line = src.count("\n", 0, c["start"]) + 1
        auto = None
        if c["mode"] == "whole":
            strict = re.search("[" + ACC + "]", c["fr"]) or len(re.findall(r"[A-Za-z]+", c["fr"])) >= 2
            if re.search(r"console\.\w+\(\s*$|(import|from|require\()\s*$|new Error\(\s*$", before):
                auto = "log"
            elif re.search(r"[!=]==?\s*$|\bcase\s*$", before) or re.match(r"\s*[!=]==?", after):
                auto = None if strict else "comparaison"
            elif re.search(r"new RegExp\(\s*$|\bcase\s*$|new RegExp\(\s*$|querySelector(All)?\(\s*$|\.(includes|startsWith|endsWith|indexOf|has|get|set|getItem|setItem|removeItem)\(\s*$", before) or re.match(r"\s*[!=]==?", after):
                auto = "comparaison/log"
            elif re.match(r"\s*:", after) and re.search(r"[{,]\s*$", before):
                auto = "clé d'objet"
            elif re.search(r"\[\s*$", before) and re.match(r"\s*\]", after):
                auto = "accès propriété"
        if auto is None and c["mode"] == "whole" and re.search(r"[!=]==?\s*$|\bcase\s*$", before) or re.match(r"\s*[!=]==?", after):
            c["cmp"] = True
        c.update(line=line, ctx=(before[-40:] + "§" + after[:20]).replace("\n", " "), auto=auto)
        out.append(c)
    out.sort(key=lambda c: c["start"])
    for k, c in enumerate(out):
        c["id"] = k + 1
    return out


def make(lit, txt, pos, exprs, a, b, src, mode):
    seg = txt[a:b]
    used = [int(x) for x in re.findall(r"\x00(\d+)\x00", seg)]
    remap = {old: new for new, old in enumerate(used)}
    fr_raw = re.sub(r"\x00(\d+)\x00", lambda m: "{%d}" % remap[int(m.group(1))], seg)
    fr = unescape_js(fr_raw) if True else fr_raw
    if mode == "whole":
        start, end = lit.start, lit.end
    else:
        start = pos[a]
        end = pos[b - 1] + 1
    return {"start": start, "end": end, "lstart": lit.start, "lend": lit.end, "fr": fr, "exprs": [exprs[i][1] for i in used],
            "kind": lit.kind, "quote": lit.quote, "mode": mode}


def slug(fr):
    t = fold(plain(fr)).lower()
    words = [w for w in re.findall(r"[a-z0-9]+", t) if len(w) > 1 or w.isdigit()][:5]
    if not words:
        words = ["txt"]
    return words[0] + "".join(w.capitalize() for w in words[1:])


# ---------------------------------------------------------------- dictionnaires
def load_dict(path):
    p = Path(path)
    if not p.exists():
        return {}
    s = p.read_text(encoding="utf-8")
    a, b = s.index("{"), s.rindex("}")
    return json.loads(s[a:b + 1]) if s[a:b + 1].strip("{} \n") else {}


def save_dict(path, d):
    p = Path(path)
    head = "/* Textes de l'interface SkanR — généré et complété par tools/i18n.py (une clé par texte). */\nexport default "
    if p.exists():
        s = p.read_text(encoding="utf-8")
        head = s[:s.index("{")]
        tail = s[s.rindex("}") + 1:]
    else:
        tail = ";\n"
    body = "{\n" + ",\n".join("  %s: %s" % (json.dumps(k, ensure_ascii=False), json.dumps(v, ensure_ascii=False)) for k, v in d.items()) + "\n}"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(head + body + tail, encoding="utf-8", newline="\n")


def key_for(d, prefix, fr):
    for k, v in d.items():
        if v == fr and k.startswith(prefix + "."):
            return k
    base = prefix + "." + slug(fr)
    k, n = base, 2
    while k in d:
        k = base + str(n)
        n += 1
    return k


FORCE = set()


def read_skip(path):
    ids, texts = set(), set()
    if path:
        for l in Path(path).read_text(encoding="utf-8").splitlines():
            l = l.rstrip("\n")
            if not l.strip() or l.startswith("##"):
                continue
            if re.fullmatch(r"\s*\+\d+\s*", l):
                FORCE.add(int(l.strip()[1:]))
            elif re.fullmatch(r"\s*\d+(\s*-\s*\d+)?\s*", l):
                a, _, b = l.partition("-")
                ids.update(range(int(a), int(b or a) + 1))
            else:
                texts.add(l)
    return ids, texts


# ---------------------------------------------------------------- HTML
class Node:
    def __init__(self, tag, start, open_end, attrs):
        self.tag, self.start, self.open_end, self.attrs = tag, start, open_end, attrs
        self.children = []  # Node ou ("text", s, e)
        self.end = None


def parse_html(src):
    root = Node("#root", 0, 0, "")
    stack = [root]
    i, n = 0, len(src)
    while i < n:
        if src.startswith("<!--", i):
            j = src.find("-->", i)
            i = n if j < 0 else j + 3
            continue
        if src[i] == "<" and i + 1 < n and (src[i + 1].isalpha() or src[i + 1] in "/!"):
            j = i + 1
            q = None
            while j < n:
                ch = src[j]
                if q:
                    if ch == q:
                        q = None
                elif ch in "\"'":
                    q = ch
                elif ch == ">":
                    break
                j += 1
            tagsrc = src[i:j + 1]
            m = re.match(r"<\s*(/?)\s*([a-zA-Z!][a-zA-Z0-9-]*)", tagsrc)
            name = m.group(2).lower()
            if m.group(1):
                for k in range(len(stack) - 1, 0, -1):
                    if stack[k].tag == name:
                        for x in stack[k:]:
                            x.end = i
                        del stack[k:]
                        break
                i = j + 1
                continue
            node = Node(name, i, j + 1, tagsrc)
            stack[-1].children.append(node)
            if name in ("script", "style"):
                e = src.lower().find("</" + name, j + 1)
                node.end = e
                i = src.find(">", e) + 1
                continue
            if name not in VOID and not tagsrc.endswith("/>") and not name.startswith("!"):
                stack.append(node)
            i = j + 1
            continue
        j = src.find("<", i + 1)
        j = n if j < 0 else j
        stack[-1].children.append(("text", i, j))
        i = j
    return root


def html_simple(node):
    """Seulement du texte et des balises de mise en forme sans attribut id."""
    for ch in node.children:
        if isinstance(ch, Node):
            if ch.tag not in INLINE or re.search(r"\sid=", ch.attrs) or not html_simple(ch):
                return False
    return True


def candidates_html(src, prefix):
    root = parse_html(src)
    res = []

    def walk(node, in_simple):
        if node.tag in ("script", "style", "svg"):
            return
        texts = [ch for ch in node.children if not isinstance(ch, Node)]
        has_fr_text = any(is_french(src[s:e], html=True) for _, s, e in texts)
        kids = [ch for ch in node.children if isinstance(ch, Node)]
        simple = node.tag != "#root" and kids and html_simple(node) and has_fr_text and not in_simple
        for m in re.finditer(r"\s(" + "|".join(ATTRS) + r')="([^"]*)"', node.attrs):
            if is_french(m.group(2), html=True):
                res.append({"kind": "attr", "node": node, "attr": m.group(1), "fr": m.group(2), "line": src.count("\n", 0, node.start) + 1})
        if simple:
            inner = src[node.open_end:node.end].strip()
            res.append({"kind": "html", "node": node, "fr": inner, "line": src.count("\n", 0, node.start) + 1})
        elif node.tag != "#root" and not in_simple:
            slots = []
            for ch in node.children:
                if isinstance(ch, Node):
                    continue
                _, s, e = ch
                t = src[s:e]
                if not t.strip():
                    continue
                slots.append(t.strip() if is_french(t, html=True) else None)
            if any(slots):
                res.append({"kind": "text", "node": node, "slots": slots, "fr": " | ".join(x or "-" for x in slots), "line": src.count("\n", 0, node.start) + 1})
        for k in kids:
            walk(k, in_simple or simple)

    walk(root, False)
    for k, c in enumerate(res):
        c["id"] = k + 1
        c["ctx"] = c["node"].attrs[:60]
    return res


def unescape_html(s):
    import html as h
    return h.unescape(s)


# ---------------------------------------------------------------- commandes
def cmd_scan(a):
    src = Path(a.file).read_text(encoding="utf-8")
    if a.file.endswith(".html"):
        for c in candidates_html(src, a.prefix):
            print("%d\tL%d\t%s\t%s\t%s" % (c["id"], c["line"], c["kind"], c["fr"].replace("\n", " ")[:160], c["ctx"]))
        return
    for c in candidates_js(src, a.prefix):
        flag = ("[auto:%s] " % c["auto"]) if c["auto"] else ""
        print("%d\tL%d\t%s%s\t«%s»" % (c["id"], c["line"], flag, c["fr"].replace("\n", "\\n")[:160], c["ctx"][-70:]))


def cmd_apply(a):
    p = Path(a.file)
    src = p.read_text(encoding="utf-8")
    d = load_dict(a.dict)
    ids, texts = read_skip(a.skip)
    a.force = FORCE
    new = []
    if a.file.endswith(".html"):
        edits = {}
        for c in candidates_html(src, a.prefix):
            if c["id"] in ids or c["fr"] in texts:
                continue
            node = c["node"]
            if c["kind"] == "attr":
                k = key_for(d, a.prefix, unescape_html(c["fr"]))
                edits.setdefault(node.open_end, {}).setdefault("data-i18n-attr", []).append("%s:%s" % (c["attr"], k))
            elif c["kind"] == "html":
                k = key_for(d, a.prefix, c["fr"])
                edits.setdefault(node.open_end, {})["data-i18n-html"] = [k]
                d.setdefault(k, c["fr"])
                if k not in new:
                    new.append(k)
                continue
            else:
                keys = []
                for t in c["slots"]:
                    if t is None or t in texts:
                        keys.append("-")
                        continue
                    k = key_for(d, a.prefix, unescape_html(re.sub(r"\s+", " ", t)))
                    d.setdefault(k, unescape_html(re.sub(r"\s+", " ", t)))
                    if k not in new:
                        new.append(k)
                    keys.append(k)
                while keys and keys[-1] == "-":
                    keys.pop()
                if keys:
                    edits.setdefault(node.open_end, {})["data-i18n"] = ["|".join(keys)]
                continue
            d.setdefault(k, unescape_html(c["fr"]))
            if k not in new:
                new.append(k)
        for at in sorted(edits, reverse=True):
            attrs = "".join(' %s="%s"' % (n, ";".join(v)) for n, v in edits[at].items())
            ins = at - 1
            if src[ins - 1] == "/":
                ins -= 1
            src = src[:ins] + attrs + src[ins:]
        p.write_text(src, encoding="utf-8", newline="")
        save_dict(a.dict, d)
        print("%d clés ajoutées" % len(new))
        for k in new:
            print("%s\t%s" % (k, d[k]))
        return
    # JavaScript : passes successives (les gabarits imbriqués d'abord)
    total = 0
    first = candidates_js(src, a.prefix)
    force = {c["id"] for c in first if c["id"] in a.force}
    # les textes écartés sont masqués (par position) pendant le remplacement, puis remis
    hidden = []
    ranges = []
    for c in first:
        if c["fr"] in texts or c["id"] in ids or (c["auto"] and c["id"] not in force):
            ranges.append((c["start"] + 1, c["end"] - 1) if c["mode"] == "whole" else (c["start"], c["end"]))
    # une zone contenue dans une autre zone masquée est déjà masquée avec elle
    ranges = [r for r in ranges if not any(o != r and o[0] <= r[0] and r[1] <= o[1] for o in ranges)]
    for a0, b0 in sorted(set(ranges), reverse=True):
        hidden.append(src[a0:b0])
        src = src[:a0] + "\ue000%d\ue001" % (len(hidden) - 1) + src[b0:]
    skipped = set()
    for _ in range(6):
        cands = [c for c in candidates_js(src, a.prefix) if "\ue000" not in c["fr"]]
        # garder les plus internes : un candidat qui contient un autre candidat attend la passe suivante
        keep = []
        for c in cands:
            inner = any(o is not c and o["start"] >= c["start"] and o["end"] <= c["end"] and (o["start"], o["end"]) != (c["start"], c["end"]) for o in cands)
            if not inner:
                keep.append(c)
        if not keep:
            break
        for c in sorted(keep, key=lambda c: c["start"], reverse=True):
            k = key_for(d, a.prefix, c["fr"])
            d.setdefault(k, c["fr"])
            if k not in new:
                new.append(k)
            args = "".join(", " + e.strip() for e in c["exprs"])
            call = '_t("%s"%s)' % (k, args)
            if c["mode"] == "whole":
                rep = call
            elif c["kind"] == "tpl":
                rep = "${" + call + "}"
            else:
                q = c["quote"]
                rep = q + " + " + call + " + " + q
            src = src[:c["start"]] + rep + src[c["end"]:]
            total += 1
    src = re.sub("\ue000(\\d+)\ue001", lambda m: hidden[int(m.group(1))], src)
    p.write_text(src, encoding="utf-8", newline="")
    save_dict(a.dict, d)
    print("%d remplacements, %d clés ajoutées" % (total, len(new)))
    for k in new:
        print("%s\t%s" % (k, d[k].replace("\n", "\\n")))


def cmd_en(a):
    d = load_dict(a.dict)
    n = 0
    for l in Path(a.file).read_text(encoding="utf-8").splitlines():
        if "\t" not in l:
            continue
        k, v = l.split("\t", 1)
        d[k.strip()] = v.replace("\\n", "\n")
        n += 1
    save_dict(a.dict, d)
    print("%d traductions" % n)


def cmd_enfr(a):
    """« texte français<TAB>texte anglais » : traduit toutes les clés qui ont ce texte français."""
    fr = load_dict(a.dict)
    en = load_dict(a.dict.replace("fr.js", "en.js"))
    by = {}
    for k, v in fr.items():
        by.setdefault(v, []).append(k)
    n = miss = 0
    for l in Path(a.file).read_text(encoding="utf-8").splitlines():
        if "\t" not in l:
            continue
        f, e = l.split("\t", 1)
        if f.strip().isdigit() and a.todo:
            f = Path(a.todo).read_bytes().decode("utf-8").split("\n")[int(f) - 1].rstrip("\r")
        f, e = f.replace("\\n", "\n"), e.replace("\\n", "\n")
        if f not in by:
            miss += 1
            print("introuvable :", f[:80])
            continue
        for k in by[f]:
            en[k] = e
            n += 1
    save_dict(a.dict.replace("fr.js", "en.js"), en)
    print("%d clés traduites, %d textes introuvables" % (n, miss))


def cmd_check(a):
    fr = load_dict(a.dict)
    en = load_dict(a.dict.replace("fr.js", "en.js"))
    miss = [k for k in fr if k not in en]
    extra = [k for k in en if k not in fr]
    bad = [k for k in fr if k in en and not set(re.findall(r"\{\d+\}", en[k])) <= set(re.findall(r"\{\d+\}", fr[k]))]
    print("%d clés FR, %d sans anglais, %d en trop, %d marqueurs {n} différents" % (len(fr), len(miss), len(extra), len(bad)))
    for k in (miss + bad)[:40]:
        print("  ", k)


def cmd_todo(a):
    fr = load_dict(a.dict)
    en = load_dict(a.dict.replace("fr.js", "en.js"))
    seen = set()
    for k, v in fr.items():
        if k not in en and (not a.prefix or k.startswith(a.prefix + ".")) and v not in seen:
            seen.add(v)
            print(v.replace("\n", "\\n"))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd")
    ap.add_argument("file", nargs="?")
    ap.add_argument("--prefix", default="")
    ap.add_argument("--dict", default="app/i18n/fr.js")
    ap.add_argument("--skip")
    ap.add_argument("--todo")
    ap.add_argument("--include-auto", action="store_true")
    a = ap.parse_args()
    a.passes_ids = None
    {"scan": cmd_scan, "apply": cmd_apply, "en": cmd_en, "enfr": cmd_enfr, "check": cmd_check, "todo": cmd_todo}[a.cmd](a)
