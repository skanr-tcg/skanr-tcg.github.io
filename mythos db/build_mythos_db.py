"""Base locale NARUTO Mythos TCG, tirée de la galerie officielle (narutotcgmythos.com/card-gallery).

La galerie lit l'API https://cards.narutotcgmythos.com/api/cards?lang=xx via un proxy ;
on lit les 4 langues, on fusionne par Uid et on télécharge les images.

Usage :
    python "mythos db/build_mythos_db.py"                 # données + images toutes langues
    python "mythos db/build_mythos_db.py" --langs en fr   # images de certaines langues seulement
    python "mythos db/build_mythos_db.py" --no-images

Sorties (dans le dossier du script) :
    cards.json   une entrée par carte (Uid), champs traduits dans "i18n", images par langue
    cards.csv    vue à plat (anglais + titre français)
    images/<lang>/<SKU>.webp
"""
import argparse
import csv
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
API = "https://services.agenziamarketingcarpi.it/proxy/naruto/proxy.php?lang={}"
API_DIRECT = "https://cards.narutotcgmythos.com/api/cards?lang={}"
LANGS = ["en", "fr", "it", "es"]
LOCALIZED = ["Title", "Version", "Text", "Obtain", "Edition", "Set", "Group", "Keyword1", "Keyword2", "CardType"]
UA = {"User-Agent": "Mozilla/5.0 (card-scanner data build)", "Accept": "application/json"}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1 or getattr(e, "code", None) == 404:
                raise
            print("  nouvel essai", url, e)
            time.sleep(2 * (i + 1))


def fetch_lang(lang):
    for base in (API, API_DIRECT):
        try:
            data = json.loads(get(base.format(lang)))
            return data[0]["Cards"]
        except Exception as e:  # noqa: BLE001
            print(f"  {lang} : échec sur {base.split('?')[0]} ({e})")
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--langs", nargs="*", default=LANGS, help="langues dont on télécharge les images")
    ap.add_argument("--no-images", action="store_true")
    args = ap.parse_args()

    by_lang = {}
    for lang in LANGS:
        by_lang[lang] = fetch_lang(lang)
        print(f"{lang} : {len(by_lang[lang])} cartes")
    if not by_lang["en"]:
        sys.exit("Impossible de lire l'API en anglais.")

    cards = {}
    for lang in LANGS:
        for c in by_lang[lang]:
            uid = c["Uid"]
            e = cards.get(uid)
            if e is None:
                e = {k: v for k, v in c.items() if k and k not in LOCALIZED and k != "Image"}
                e["i18n"] = {}
                e["images"] = {}
                cards[uid] = e
            e["i18n"][lang] = {k: c.get(k, "") for k in LOCALIZED}
            if c.get("Image"):
                e["images"][lang] = {"url": c["Image"]}

    out = sorted(cards.values(), key=lambda c: (c.get("SKU") or "", c["Uid"]))

    # Images
    if not args.no_images:
        jobs = []
        for c in out:
            for lang, im in c["images"].items():
                if lang not in args.langs:
                    continue
                name = (c.get("SKU") or f"uid{c['Uid']}").replace("/", "-") + ".webp"
                src = lang
                en = c["images"].get("en")
                if lang != "en" and en and en["url"] == im["url"]:
                    src = "en"  # même image que l'anglais (carte non imprimée dans cette langue)
                rel = f"images/{src}/{name}"
                im["file"] = rel
                if src == lang:  # une seule tâche par fichier
                    jobs.append((im, os.path.join(HERE, rel)))

        def dl(job):
            im, path = job
            if os.path.exists(path) and os.path.getsize(path) > 0:
                return 0
            os.makedirs(os.path.dirname(path), exist_ok=True)
            try:
                data = get(im["url"])
            except Exception as e:  # noqa: BLE001
                print("  image manquante :", im["url"], e)
                im.pop("file", None)
                im["missing"] = True
                return 0
            with open(path + ".part", "wb") as f:
                f.write(data)
            os.replace(path + ".part", path)
            return 1

        print(f"Images : {len(jobs)} à vérifier")
        done = 0
        with ThreadPoolExecutor(6) as ex:
            for i, n in enumerate(ex.map(dl, jobs), 1):
                done += n
                if i % 200 == 0:
                    print(f"  {i}/{len(jobs)}")
        print(f"Images : {done} téléchargées")
        for c in out:  # langues qui renvoient à une image anglaise absente
            for im in c["images"].values():
                if "file" in im and not os.path.exists(os.path.join(HERE, im["file"])):
                    im.pop("file")
                    im["missing"] = True

    with open(os.path.join(HERE, "cards.json"), "w", encoding="utf-8") as f:
        json.dump({"source": "narutotcgmythos.com/card-gallery", "built": time.strftime("%Y-%m-%d"),
                   "count": len(out), "cards": out}, f, ensure_ascii=False, indent=1)

    cols = ["Uid", "SKU", "ID", "Set", "Edition", "Rarity", "CardType", "Title", "Version", "Title_fr",
            "Chakra", "Power", "Points", "Group", "Keyword1", "Keyword2", "Illustration", "Stamp",
            "Variant", "CardVersion", "Langs", "image_en"]
    with open(os.path.join(HERE, "cards.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(cols)
        for c in out:
            en = c["i18n"].get("en", {})
            fr = c["i18n"].get("fr", {})
            row = dict(c, **{k: en.get(k, "") for k in LOCALIZED})
            row["Title_fr"] = fr.get("Title", "")
            row["Langs"] = ",".join(c.get("Langs") or [])
            row["image_en"] = c["images"].get("en", {}).get("file", "")
            w.writerow([row.get(k, "") for k in cols])
    print(f"cards.json / cards.csv : {len(out)} cartes")


if __name__ == "__main__":
    main()
