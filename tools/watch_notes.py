"""Écoute les notes du mode annotation en direct (pour Claude, lancé avec l'outil Monitor).

    python tools/watch_notes.py [--port 8777]

Toutes les 2 s : signale au serveur que Claude écoute (feedback/.claude-ecoute, voyant vert dans /__phone),
affiche une ligne par nouvelle note pas encore faite, et la passe en « vu » côté téléphone.
Au démarrage, les notes en attente sont affichées une fois.
"""
import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NOTES = ROOT / "feedback" / "ui-notes.json"
LISTEN = ROOT / "feedback" / ".claude-ecoute"


def summary(n):
    parts = [f"[{n.get('id')}] {n.get('viewLabel') or n.get('view')} · « {n.get('elText') or 'toute la page'} »"]
    if n.get("comment"):
        parts.append(f"note : {n['comment']}")
    ed = n.get("edits") or {}
    if ed.get("text"):
        parts.append(f"texte « {ed['text'].get('from')} » → « {ed['text'].get('to')} »")
    for k, v in (ed.get("styles") or {}).items():
        parts.append(f"{k} {v.get('from')} → {v.get('to')}")
    if n.get("selector"):
        parts.append(f"sélecteur {n['selector']}")
    return " | ".join(parts)


def mark_seen(port, nid):
    body = json.dumps({"action": "status", "id": nid, "status": "vu"}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/__notes", data=body, headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=5).read()
    except OSError:
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8777)
    port = ap.parse_args().port
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
    seen = set()
    while True:
        LISTEN.parent.mkdir(exist_ok=True)
        LISTEN.touch()
        try:
            notes = json.loads(NOTES.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            notes = []
        for n in notes:
            nid = n.get("id")
            if nid in seen:
                continue
            seen.add(nid)
            if n.get("done"):
                continue
            print("NOTE " + summary(n), flush=True)
            if n.get("status", "envoyée") == "envoyée":
                mark_seen(port, nid)
        time.sleep(2)


if __name__ == "__main__":
    main()
