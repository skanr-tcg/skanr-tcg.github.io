"""Turn a Cardmarket Pokémon catalogue CSV (one line per product: cardmarketId, name, collectorNumber, rarity,
expansion, expansionCode, ...) into tools/pokemon_cm_ids.json, used by build_pokemon.py to check the Cardmarket
product id given by TCGdex for each card, and to find the right one when it is wrong or missing.

  python tools/import_pk_catalog.py path/to/export-Pokemon.csv

Only the international card game: Japanese, Korean, Chinese, Thai and Indonesian expansions are left out
(named as such, or with a Japanese-style code: lower-case letters such as "sv2a", "s8b", "sm12a", "CS3aC").
build_pokemon.py then only uses the expansions that match a TCGdex set (French / English cards).

Output: {"SS": {"1": [[275778, "Armaldo"]], ...}, ...}   (expansion code -> collector number -> [id, name])
Only catalogue facts: no quantities, prices or account data.
"""
import csv, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ASIA = re.compile(r"japan|chinese|korean|thai|indonesian|taiwan|\bJP\b|\bCN\b|\bKR\b", re.I)


def norm_num(s):
    s = re.sub(r"[^A-Z0-9]", "", (s or "").upper())
    return re.sub(r"^0+(?=\d)", "", s)


def asian(expansion, code):
    return bool(ASIA.search(expansion) or re.search(r"[a-z]", code) or re.fullmatch(r"CS.*C", code))


def main(path):
    out, kept, skipped = {}, 0, 0
    for r in csv.DictReader(open(path, encoding="utf-8-sig")):
        code, num = (r.get("expansionCode") or "").strip(), norm_num(r.get("collectorNumber"))
        if not (r.get("cardmarketId") or "").isdigit() or not code:
            continue
        if asian(r.get("expansion", ""), code):
            skipped += 1; continue
        out.setdefault(code.upper(), {}).setdefault(num, []).append([int(r["cardmarketId"]), (r.get("name") or "").strip()])
        kept += 1
    dst = os.path.join(HERE, "pokemon_cm_ids.json")
    with open(dst, "w", encoding="utf-8") as f:   # one expansion per line: readable diffs when the file is updated
        f.write("{\n" + ",\n".join(f"{json.dumps(k)}:{json.dumps(v, separators=(',', ':'), sort_keys=True)}" for k, v in sorted(out.items())) + "\n}\n")
    print(f"{kept} produits gardés ({len(out)} extensions), {skipped} éditions asiatiques écartées -> {dst} ({os.path.getsize(dst) // 1024} Ko)")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
