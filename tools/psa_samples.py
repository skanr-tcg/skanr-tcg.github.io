"""Échantillons de cartes Pokémon notées par PSA, pour calibrer le pré-grading (app/grade-*.js).

API publique PSA (https://www.psacard.com/publicapi) : jeton personnel du compte PSA, 100 appels par jour
en gratuit. Le jeton se met dans `psa-token.txt` à la racine du projet (ignoré par git, ne jamais le commiter).

Chaque certificat coûte 2 appels (fiche + images) : environ 50 certificats par jour. Les numéros viennent
d'un fichier (`--certs liste.txt`, un numéro par ligne) ou sont tirés au hasard autour d'un numéro récent
(`--around 120000000 --spread 3000000`). Seules les cartes Pokémon sont gardées.

Sortie (privée, hors dépôt) : feedback/psa-samples/<cert>.json + <cert>-front.jpg / -back.jpg, et
feedback/psa-samples/index.jsonl (une ligne par certificat lu, Pokémon ou non, pour ne jamais le relire).

  python tools/psa_samples.py --around 120000000 --budget 100
  python tools/psa_samples.py --certs mes_certs.txt
"""
import argparse, json, random, sys, time, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "feedback" / "psa-samples"
API = "https://api.psacard.com/publicapi/"


def call(path, token):
    req = urllib.request.Request(API + path, headers={"Authorization": "bearer " + token, "User-Agent": "skanr-pregrading"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, None


def fetch(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "skanr-pregrading"})
    with urllib.request.urlopen(req, timeout=60) as r:
        dest.write_bytes(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--certs", help="fichier de numéros de certificat")
    ap.add_argument("--around", type=int, help="numéro de certificat récent autour duquel tirer au hasard")
    ap.add_argument("--spread", type=int, default=3_000_000)
    ap.add_argument("--budget", type=int, default=100, help="appels API au plus (100 par jour en gratuit)")
    a = ap.parse_args()
    tok_file = ROOT / "psa-token.txt"
    if not tok_file.exists():
        sys.exit("Mets ton jeton PSA dans psa-token.txt (psacard.com/publicapi › connexion › générer un jeton).")
    token = tok_file.read_text(encoding="utf-8").strip()
    OUT.mkdir(parents=True, exist_ok=True)
    seen_file = OUT / "index.jsonl"
    seen = set()
    if seen_file.exists():
        for line in seen_file.read_text(encoding="utf-8").splitlines():
            if line.strip():
                seen.add(str(json.loads(line)["cert"]))
    if a.certs:
        todo = [l.strip() for l in Path(a.certs).read_text(encoding="utf-8").splitlines() if l.strip().isdigit()]
    elif a.around:
        todo = [str(random.randint(a.around - a.spread, a.around + a.spread)) for _ in range(a.budget * 3)]
    else:
        sys.exit("Donne --certs ou --around.")
    calls = kept = 0
    with seen_file.open("a", encoding="utf-8") as idx:
        for cert in todo:
            if cert in seen or calls >= a.budget:
                continue
            seen.add(cert)
            st, data = call("cert/GetByCertNumber/" + cert, token)
            calls += 1
            if st == 429:
                print("Limite du jour atteinte (429)."); break
            if st in (401, 403):
                sys.exit("Accès refusé par PSA (%d) : jeton invalide, ou compte pas encore approuvé pour l'API publique." % st)
            c = (data or {}).get("PSACert") or {}
            text = " ".join(str(c.get(k, "")) for k in ("Brand", "Category", "Subject", "Variety")).upper()
            poke = "POKEMON" in text or "POKÉMON" in text
            rec = {"cert": cert, "status": st, "pokemon": poke, "grade": c.get("CardGrade"), "brand": c.get("Brand"),
                   "subject": c.get("Subject"), "year": c.get("Year"), "number": c.get("CardNumber")}
            if poke and calls < a.budget:
                st2, imgs = call("cert/GetImagesByCertNumber/" + cert, token)
                calls += 1
                rec["images"] = 0
                for im in imgs or []:
                    url = im.get("ImageURL")
                    if not url:
                        continue
                    side = "front" if im.get("IsFrontImage") else "back"
                    try:
                        fetch(url, OUT / f"{cert}-{side}.jpg"); rec["images"] += 1
                    except Exception as e:  # image absente ou lien expiré
                        print(cert, side, "image :", e)
                (OUT / f"{cert}.json").write_text(json.dumps({"cert": c, "images": imgs}, ensure_ascii=False, indent=1), encoding="utf-8")
                kept += 1
                print(f"{cert}  {rec['grade']}  {rec['subject']}  ({rec['images']} images)")
            idx.write(json.dumps(rec, ensure_ascii=False) + "\n"); idx.flush()
            time.sleep(0.4)
    print(f"{calls} appels, {kept} cartes Pokémon gardées dans {OUT}")


if __name__ == "__main__":
    main()
