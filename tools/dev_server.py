"""Serveur de test de l'appli avec le mode « annotation ».

    python tools/dev_server.py [--port 8777]

Sert le dossier app/ comme http.server, avec trois différences :
- index.html et les maquettes du site (web/*.html) reçoivent le script tools/annotate.js
  (bouton crayon pour noter ce qu'il faut changer) ;
- les maquettes se rechargent seules dès qu'un de leurs fichiers change (/__mtime) ;
- sw.js est remplacé par un service worker vide : on voit toujours la dernière version des fichiers ;
- /__notes lit / écrit les notes dans feedback/ui-notes.json (+ feedback/ui-notes.md, lisible) ;
- /__phone : aperçu téléphone de la vraie appli (tools/phone.html), rechargé à chaque changement, avec une
  fausse caméra (tools/fake_camera.js, ajoutée seulement aux adresses ?phone=1) qui filme une carte sur une table ;
  /__card/<passcode>.jpg donne l'image de la carte (YGOPRODeck, gardée dans feedback/.cartes/) ;
- /__site : aperçu du site sur ordinateur (tools/site.html), dans une fenêtre à la taille d'un écran, rechargé à chaque changement.
Rien de tout ça n'est publié : l'appli en ligne ne change pas.
"""
import argparse
import json
import re
import time
import urllib.request
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
ANNOTATE = ROOT / "tools" / "annotate.js"
PHONE = ROOT / "tools" / "phone.html"
SITE = ROOT / "tools" / "site.html"
FAKECAM = ROOT / "tools" / "fake_camera.js"
CARDS = ROOT / "feedback" / ".cartes"
# fichiers de l'appli surveillés pour le rechargement automatique (en plus des dossiers web, pc, core)
APP_FILES = ("index.html", "app.js", "style.css", "theme-skanr.css", "offline-games.js", "visual-scan.js")
NOTES = ROOT / "feedback" / "ui-notes.json"
NOTES_MD = ROOT / "feedback" / "ui-notes.md"
LISTEN = ROOT / "feedback" / ".claude-ecoute"   # touché toutes les 2 s par tools/watch_notes.py
EMPTY_SW = b"self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.registration.unregister()));"


def load():
    try:
        return json.loads(NOTES.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def save(notes):
    NOTES.parent.mkdir(exist_ok=True)
    NOTES.write_text(json.dumps(notes, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = ["# Notes d'interface (mode annotation)", ""]
    for n in notes:
        box = "x" if n.get("done") else " "
        where = n.get("viewLabel") or n.get("view") or "?"
        target = n.get("elText") or n.get("selector") or "toute la page"
        lines.append(f"- [{box}] **{where}** · « {target} » — {n.get('comment', '').strip()}")
        ed = n.get("edits") or {}
        if ed.get("text"):
            lines.append(f"  - texte : « {ed['text'].get('from', '')} » → « {ed['text'].get('to', '')} »")
        for prop, v in (ed.get("styles") or {}).items():
            lines.append(f"  - {prop} : {v.get('from', '')} → {v.get('to', '')}")
        if n.get("reply"):
            lines.append(f"  - réponse de Claude : {n['reply']}")
        lines.append(f"  <sub>{n.get('id')} · {n.get('selector', '')} · {time.strftime('%d/%m %H:%M', time.localtime(n.get('ts', 0) / 1000))}</sub>")
    NOTES_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"   # connexion gardée ouverte : plus de nouvelle connexion pour chaque fichier

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(APP), **k)

    def end_headers(self):
        # « no-cache » : le navigateur garde les fichiers mais vérifie qu'ils n'ont pas changé (réponse 304, quasi instantanée)
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_bytes(self, body, ctype, code=200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            html = (APP / "index.html").read_text(encoding="utf-8")
            html = html.replace("</body>", '<script src="/__annotate.js"></script>\n</body>')
            if "phone=1" in self.path:   # aperçu téléphone : fausse caméra avant tout le reste
                html = html.replace("<head>", '<head>\n<script src="/__fakecam.js"></script>', 1)
            return self.send_bytes(html.encode("utf-8"), "text/html; charset=utf-8")
        for sub in ("web", "pc"):                       # maquettes (web) et site en construction (pc)
            if path.startswith(f"/{sub}/") and (path.endswith(".html") or path == f"/{sub}/"):
                f = APP / sub / (path[len(sub) + 2:] or "index.html")
                if f.is_file():
                    html = f.read_text(encoding="utf-8").replace("</body>", '<script src="/__annotate.js"></script>' + chr(10) + '</body>')
                    return self.send_bytes(html.encode("utf-8"), "text/html; charset=utf-8")
        if path == "/__mtime":
            last = max((x.stat().st_mtime for d in ("web", "pc", "core") for x in (APP / d).rglob("*") if x.is_file() and ".git" not in x.parts), default=0)
            last = max([last] + [(APP / f).stat().st_mtime for f in APP_FILES if (APP / f).is_file()] + [x.stat().st_mtime for x in (ANNOTATE, FAKECAM)])
            return self.send_bytes(json.dumps(last).encode(), "application/json")
        if path == "/sw.js":
            return self.send_bytes(EMPTY_SW, "text/javascript")
        if path == "/__phone":
            return self.send_bytes(PHONE.read_bytes(), "text/html; charset=utf-8")
        if path == "/__site":
            return self.send_bytes(SITE.read_bytes(), "text/html; charset=utf-8")
        if path == "/__fakecam.js":
            return self.send_bytes(FAKECAM.read_bytes(), "text/javascript; charset=utf-8")
        m = re.fullmatch(r"/__card/(\d{4,10})\.jpg", path)
        if m:
            f = CARDS / f"{m.group(1)}.jpg"
            if not f.is_file():
                try:
                    req = urllib.request.Request(f"https://images.ygoprodeck.com/images/cards/{m.group(1)}.jpg", headers={"User-Agent": "skanr-dev-preview"})
                    data = urllib.request.urlopen(req, timeout=15).read()
                    CARDS.mkdir(parents=True, exist_ok=True)
                    f.write_bytes(data)
                except OSError:
                    return self.send_error(404)
            return self.send_bytes(f.read_bytes(), "image/jpeg")
        if path == "/__annotate.js":
            return self.send_bytes(ANNOTATE.read_bytes(), "text/javascript; charset=utf-8")
        if path == "/__listen":   # Claude écoute-t-il les notes en direct ? (tools/watch_notes.py)
            try:
                age = time.time() - LISTEN.stat().st_mtime
            except OSError:
                age = 1e9
            return self.send_bytes(json.dumps({"listening": age < 8}).encode(), "application/json")
        if path == "/__notes":
            return self.send_bytes(json.dumps(load(), ensure_ascii=False).encode("utf-8"), "application/json")
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/__notes":
            return self.send_error(404)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self.send_error(400)
        notes = load()
        if data.get("action") == "delete":
            notes = [n for n in notes if n.get("id") != data.get("id")]
        elif data.get("action") == "done":
            for n in notes:
                if n.get("id") == data.get("id"):
                    n["done"] = not n.get("done")
                    n["status"] = "fait" if n["done"] else "envoyée"
        elif data.get("action") == "status":   # suivi par Claude : « vu », « en cours », « fait » + réponse
            for n in notes:
                if n.get("id") == data.get("id"):
                    if data.get("status"):
                        n["status"] = data["status"]
                        n["done"] = data["status"] == "fait"
                    if data.get("reply"):
                        n["reply"] = data["reply"]
        else:
            keep = ("view", "viewLabel", "selector", "elText", "comment", "rect", "vw", "vh", "ts", "drawing", "edits")
            note = {k: data.get(k) for k in keep}
            note["id"] = uuid.uuid4().hex[:8]
            note["done"] = False
            note["status"] = "envoyée"
            notes.append(note)
        save(notes)
        return self.send_bytes(json.dumps(notes, ensure_ascii=False).encode("utf-8"), "application/json")

    def log_message(self, fmt, *args):
        if "/__notes" in (args[0] if args else "") and "GET" not in (args[0] if args else ""):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8777)
    port = ap.parse_args().port
    print(f"Appli + mode annotation : http://localhost:{port}  (notes : {NOTES_MD})")
    print(f"Maquettes du site       : http://localhost:{port}/web/  (rechargement automatique)")
    print(f"Site en construction    : http://localhost:{port}/pc/")
    print(f"Aperçu téléphone        : http://localhost:{port}/__phone  (fausse caméra, rechargement automatique)")
    print(f"Aperçu du site          : http://localhost:{port}/__site  (tailles d'écran, rechargement automatique)")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
