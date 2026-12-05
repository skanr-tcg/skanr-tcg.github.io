"""Build the NARUTO Mythos TCG card database used by the web app.

Source: the official card gallery (narutotcgmythos.com/card-gallery), which reads
https://cards.narutotcgmythos.com/api/cards?lang=xx through a proxy. English and French are read
(the cards are only printed in these two languages).

Output: app/data/mythos.json, same shape as onepiece.json:
  {"v", "img": picture address prefix, "cards": [[name, nameFR, picture, subtitleEN, subtitleFR, pictureFR]],
   "sets": ["Konoha Shidō · 1re édition", ...],
   "prints": {"S1-112": [[cardIdx, setIdx, rarity, cmId]]}, "totals": {"130": "S1", ...}, "prices": {}}
One card entry per picture (each print has its own). The code is the set (S1, S2) and the number printed
on the card (112/130 -> 112): 1st / 2nd edition and the Rare / Rare Art of a number share it.
No Cardmarket ids yet (cmId 0): no prices.

Usage: python tools/build_mythos.py [--out app/data/mythos.json]
"""
import argparse, datetime, json, os, re, sys, time, urllib.request

APIS = ["https://services.agenziamarketingcarpi.it/proxy/naruto/proxy.php?lang={}",
        "https://cards.narutotcgmythos.com/api/cards?lang={}"]
IMG = "https://cards.narutotcgmythos.com/storage/cards/"
UA = {"User-Agent": "card-scanner-data/1.0", "Accept": "application/json"}
EDITION = {"1st edition": "1re édition", "2nd edition": "2e édition", "": "Promo Mythos"}


def fetch(lang):
    for url in APIS:
        for i in range(3):
            try:
                with urllib.request.urlopen(urllib.request.Request(url.format(lang), headers=UA), timeout=60) as r:
                    return json.loads(r.read())[0]["Cards"]
            except Exception as e:  # noqa: BLE001
                print("mythos:", lang, url.split("?")[0], e)
                time.sleep(2 * (i + 1))
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="app/data/mythos.json")
    a = ap.parse_args()
    en, fr = fetch("en"), {c["Uid"]: c for c in fetch("fr")}
    if not en:
        sys.exit("mythos: API unreachable")
    cards, sets, prints = [], [], {}
    for c in sorted(en, key=lambda c: (c.get("SKU") or "", c["Uid"])):
        img = c.get("Image") or ""
        m = re.match(r"Set (\d+):\s*(.+)", c.get("Set") or "")
        num = re.match(r"(\d+)", c.get("ID") or "")
        if not img.startswith(IMG) or not m or not num:
            continue
        f = fr.get(c["Uid"], {})
        name = c.get("Title") or f.get("Title", "")      # a few cards lack their English title
        sub, subfr = c.get("Version", ""), f.get("Version", "")
        imgfr = f.get("Image") or ""
        cards.append([name, f.get("Title", "") if f.get("Title") != name else "", img[len(IMG):], sub,
                      subfr if subfr != sub else "",
                      # French picture, when it differs: used for the artwork index if the English one is missing
                      imgfr[len(IMG):] if imgfr.startswith(IMG) and imgfr != img else ""])
        sname = f"{m.group(2)} · {EDITION.get(c.get('Edition', ''), c.get('Edition', ''))}"
        if sname not in sets:
            sets.append(sname)
        prints.setdefault(f"S{m.group(1)}-{int(num.group(1)):03d}", []).append(
            [len(cards) - 1, sets.index(sname), c.get("Rarity", ""), 0])
    # number after the slash -> set ("108/130" typed by hand -> S1-108)
    totals = {}
    for c in en:
        t, m = re.match(r"\d+/(\d+)", c.get("ID") or ""), re.match(r"Set (\d+)", c.get("Set") or "")
        if t and m:
            totals.setdefault(t.group(1), f"S{m.group(1)}")
    out = {"v": datetime.date.today().isoformat(), "img": IMG, "cards": cards, "sets": sets, "prints": prints,
           "totals": totals, "prices": {}}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"mythos: cards {len(cards)} | codes {len(prints)} | sets {sets}")


if __name__ == "__main__":
    main()
