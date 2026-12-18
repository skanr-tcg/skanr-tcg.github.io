"""Turn a Cardmarket Pokémon catalogue CSV (same file as import_pk_catalog.py: cardmarketId, name, collectorNumber,
rarity, expansion, expansionCode, ...) into tools/pokemon_jp_cm_ids.json, used by build_pokemon_jp.py to give every
Japanese card its Cardmarket product (the CSV export and the prices need it).

  python tools/import_pj_catalog.py path/to/export-Pokemon.csv

Every expansion is kept (Japanese ones can have the code of an international one: "BW2" Red Collection / Emerging
Powers): build_pokemon_jp.py pairs each Japanese set with the expansion whose numbers and names fit its cards.
Output: {"sv4a|Shiny Treasure ex": {"360": [[747714, "Koraidon ex", "Secret Rare"]]}, ...}   (code|expansion -> number -> [id, name, rarity])
Only catalogue facts: no quantities, prices or account data.
"""
import csv, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def norm_num(s):
    s = re.sub(r"[^A-Z0-9]", "", (s or "").upper())
    return re.sub(r"^0+(?=\d)", "", s)


def main(path):
    out, kept = {}, 0
    for r in csv.DictReader(open(path, encoding="utf-8-sig")):
        code = (r.get("expansionCode") or "").strip()
        if not (r.get("cardmarketId") or "").isdigit():
            continue
        x = out.setdefault(code + "|" + (r.get("expansion") or "").strip(), {})
        x.setdefault(norm_num(r.get("collectorNumber")), []).append([int(r["cardmarketId"]), (r.get("name") or "").strip(), (r.get("rarity") or "").strip()])
        kept += 1
    dst = os.path.join(HERE, "pokemon_jp_cm_ids.json")
    with open(dst, "w", encoding="utf-8") as f:   # one expansion per line: readable diffs when the file is updated
        f.write("{\n" + ",\n".join(json.dumps(k, ensure_ascii=False) + ":" + json.dumps(v, ensure_ascii=False, separators=(",", ":"))
                                   for k, v in sorted(out.items())) + "\n}\n")
    print(f"{kept} produits, {len(out)} extensions -> {dst} ({os.path.getsize(dst) // 1024} Ko)")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
