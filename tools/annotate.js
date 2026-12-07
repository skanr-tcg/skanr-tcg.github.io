/* Mode annotation (servi seulement par tools/dev_server.py, jamais publié).
   Crayon à droite de l'écran → viser un élément de la page → écrire ce qu'il faut changer.
   Les notes vont dans feedback/ui-notes.json / .md, que Claude lit. */
(() => {
  const VIEW_NAMES = { "view-auth": "Connexion", "view-home": "Accueil (hub)", "view-scan": "Scanner", "view-list": "Listes", "view-card": "Fiche carte", "view-settings": "Réglages", "view-photos": "Mes photos" };
  const DEMO = ["LOB-FR005", "LOB-FR001", "SDK-FR001", "MACR-FR036", "MRD-FR071", "RA01-FR001", "MP20-FR167", "PHNI-FR001"];
  const svg = (d, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>', target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    page: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>', list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    cards: '<rect x="7" y="3" width="12" height="16" rx="2"/><path d="M4 6v13a2 2 0 0 0 2 2h9"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>', lasso: '<path d="M7 18c-3-1.5-4-4-3-7 1.5-4.5 8-7 13-5s5 7 1 9.5c-3 2-8 2-10 .5"/><path d="M7 18l-1.5 3"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>' };
  const css = `
  [data-annot]{font:14px/1.4 Inter,system-ui,sans-serif;color:#eef3fa;box-sizing:border-box}
  [data-annot] *{box-sizing:border-box}
  [data-annot] button{font:600 13px Inter,system-ui,sans-serif;color:inherit;background:#152033;border:0;border-radius:4px;min-height:36px;padding:0 10px;display:inline-flex;align-items:center;gap:6px;cursor:pointer}
  [data-annot] button.pri{background:#2fd3ff;color:#03141c}
  .an-handle{position:fixed;right:0;top:38%;z-index:100000;width:46px;height:54px;border-radius:6px 0 0 6px!important;background:#ff5b3a!important;color:#1e0802!important;justify-content:center;box-shadow:0 6px 20px rgba(0,0,0,.5)}
  .an-count{position:absolute;top:-6px;left:-6px;min-width:20px;height:20px;border-radius:10px;background:#2fd3ff;color:#03141c;font:700 11px Inter,sans-serif;display:grid;place-items:center;padding:0 5px}
  .an-bar{position:fixed;left:8px;right:8px;top:8px;z-index:100001;background:#0b111c;border:1px solid #2e3f5c;border-top:2px solid #ff5b3a;border-radius:8px;padding:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;box-shadow:0 12px 40px rgba(0,0,0,.6)}
  .an-bar .an-where{flex:1 1 100%;font-size:12px;color:#8a9ab5}
  .an-bar.an-low{top:auto;bottom:8px}
  .an-bar .an-where b{color:#eef3fa}
  .an-hl{position:fixed;z-index:99998;pointer-events:none;border:2px solid #ff5b3a;background:rgba(255,91,58,.12);border-radius:3px;transition:all .06s}
  .an-hint{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);white-space:nowrap;font-size:13px;z-index:100001;background:#ff5b3a;color:#1e0802;font-weight:700;padding:8px 14px;border-radius:4px;pointer-events:none}
  .an-edit{position:fixed;left:8px;right:8px;z-index:100002;background:#0b111c;border:1px solid #2e3f5c;border-top:2px solid #2fd3ff;border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
  .an-edit .an-target{font-size:12px;color:#8a9ab5}
  .an-edit textarea{width:100%;min-height:90px;resize:vertical;background:#0e1522;color:#eef3fa;border:1px solid #2e3f5c;border-radius:4px;padding:8px;font:15px Inter,system-ui,sans-serif}
  .an-row{display:flex;gap:6px;justify-content:flex-end}
  .an-pin{position:fixed;z-index:99999;width:24px;height:24px;border-radius:12px!important;padding:0!important;min-height:0!important;justify-content:center;background:#ff5b3a!important;color:#1e0802!important;font:800 12px Inter,sans-serif!important;box-shadow:0 2px 8px rgba(0,0,0,.6)}
  .an-list{position:fixed;left:8px;right:8px;top:8px;bottom:8px;z-index:100003;background:#0b111c;border:1px solid #2e3f5c;border-top:2px solid #ff5b3a;border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;overflow:auto}
  .an-list h2{margin:0;font:800 italic 22px Saira,Inter,sans-serif;flex:1}
  .an-note{border-bottom:1px solid #1d2a40;padding:8px 0;display:flex;gap:8px;align-items:flex-start}
  .an-note.done{opacity:.45}
  .an-note .an-n{flex:none;width:24px;height:24px;border-radius:12px;background:#ff5b3a;color:#1e0802;display:grid;place-items:center;font:800 12px Inter,sans-serif}
  .an-note .an-txt{flex:1;min-width:0}.an-note small{display:block;color:#8a9ab5;font-size:12px}
  .an-note button{min-height:32px;padding:0 8px}
  .an-draw{position:fixed;inset:0;z-index:99997;cursor:crosshair;background:rgba(3,6,12,.12)}
  .an-draw svg,.an-shape{position:fixed;left:0;top:0;overflow:visible;pointer-events:none}
  .an-draw svg{width:100%;height:100%}
  .an-shape{z-index:99996}
  .an-draw path,.an-shape path,.an-temp path{fill:rgba(255,91,58,.08);stroke:#ff5b3a;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
  .an-temp{position:fixed;left:0;top:0;width:100%;height:100%;z-index:99997;pointer-events:none}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  let notes = [], aiming = false, hl = null, hint = null, bar = null, edit = null, list = null;
  const api = (body) => fetch("/__notes", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}).then((r) => r.json()).then((n) => { notes = n; refresh(); });
  const el = (html) => { const d = document.createElement("div"); d.innerHTML = html.trim(); const e = d.firstElementChild; e.dataset.annot = "1"; document.body.appendChild(e); return e; };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* where am I: visible page + open window */
  const MAQ = /^\/(web|pc)\//.test(location.pathname);   // maquettes et site en construction
  function where() {
    const w = whereIn();
    // page de l'appli affichée dans une maquette (maquette-appli-*.html) : la note dit de quelle maquette il s'agit
    return window.__annotPrefix ? { key: "maquette:" + window.__annotPrefix + ":" + w.key, label: window.__annotPrefix + " › " + w.label } : w;
  }
  function whereIn() {
    if (MAQ) {   // maquettes du site : page + onglet ouvert + fenêtre / fiche ouverte
      const file = location.pathname.split("/").pop() || "index.html", h1 = document.querySelector(".head h1, h1")?.textContent.trim() || file;
      const tab = document.querySelector(".status-tabs .on"), tabT = tab ? tab.childNodes[0].textContent.trim() : "";
      let key = "maquette:" + file + (tabT ? ":" + tabT : ""), label = `Maquette « ${h1} »` + (tabT ? ` › onglet ${tabT}` : "");
      const step = document.querySelector(".step.on span");
      if (step && document.querySelector("#p-imp.on")) { label += ` › étape ${step.textContent}`; key += ":" + step.textContent; }
      const win = document.querySelector(".modal.show h3, .drawer.show h2");
      if (win) { label += ` › fenêtre « ${win.textContent.trim()} »`; key += "|" + win.textContent.trim(); }
      return { key, label };
    }
    const v = [...document.querySelectorAll("main > .view")].find((x) => !x.hidden);
    let key = v?.id || "?", label = VIEW_NAMES[key] || key;
    if (key === "view-list") {
      const hub = v.classList.contains("hub"), mode = document.getElementById("listModeName")?.textContent;
      label += hub ? " › choix" : mode ? ` › ${mode}` : "";
      key += hub ? ":hub" : ":" + (mode || "");
    }
    const sheet = [...document.querySelectorAll(".sheet,.viewer,[role=dialog]")].find((s) => !s.hidden && s.offsetParent !== null);
    if (sheet) { const t = sheet.querySelector("h2")?.textContent?.trim() || sheet.id; label += ` › fenêtre « ${t} »`; key += "|" + (sheet.id || t); }
    return { key, label };
  }
  function selectorOf(e) {
    const parts = [];
    while (e && e.nodeType === 1 && e !== document.body) {
      if (e.id) { parts.unshift("#" + CSS.escape(e.id)); break; }
      let i = 1, s = e; while ((s = s.previousElementSibling)) if (s.tagName === e.tagName) i++;
      parts.unshift(`${e.tagName.toLowerCase()}:nth-of-type(${i})`); e = e.parentElement;
    }
    return parts.join(" > ");
  }
  const pickable = (t) => t.closest("button,a,input,select,textarea,label,summary,h1,h2,h3,p,li,img,.row,.band,.tile,.stat,.panel,.seg,.chip,.stage,.status,header,nav,.pk,.grp,.box,.btn,.st,.cmc,.fld,.check,.acct,.fcard,.optc,.cand,.sellb,.mkb,.radio,.kpis>div,.adv,.pht,td,th") || t;
  const textOf = (t) => (t.getAttribute("aria-label") || t.innerText || t.placeholder || t.alt || t.tagName.toLowerCase()).trim().replace(/\s+/g, " ").slice(0, 80);

  /* handle + toolbar */
  const handle = el(`<button class="an-handle" title="Noter un changement">${svg(I.pen, 22)}<span class="an-count">0</span></button>`);
  handle.onclick = () => (bar ? closeBar() : openBar());
  function openBar() {
    bar = el(`<div class="an-bar"><div class="an-where"></div>
      <button class="pri" data-a="aim">${svg(I.target)} Viser un élément</button>
      <button data-a="draw">${svg(I.lasso)} Entourer</button>
      <button data-a="page">${svg(I.page)} Note sur la page</button>
      <button data-a="list">${svg(I.list)} Mes notes</button>
      <button data-a="move" title="Mettre la barre en haut ou en bas de l'écran">⇅ ${localStorage.getItem("an-bar-low") ? "En haut" : "En bas"}</button>
      ${MAQ ? "" : `<button data-a="demo">${svg(I.cards)} Cartes de démo</button>`}
      <button data-a="close" aria-label="Fermer">${svg(I.x)}</button></div>`);
    bar.onclick = (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (a === "aim") startAim();
      if (a === "page") openEdit(null);
      if (a === "draw") startDraw();
      if (a === "list") openList();
      if (a === "demo") demo();
      if (a === "close") closeBar();
      if (a === "move") { const low = !localStorage.getItem("an-bar-low"); low ? localStorage.setItem("an-bar-low", "1") : localStorage.removeItem("an-bar-low"); closeBar(); openBar(); }
    };
    bar.classList.toggle("an-low", !!localStorage.getItem("an-bar-low"));
    refresh();
  }
  function closeBar() { stopAim(); bar?.remove(); bar = null; }

  /* aiming */
  function startAim() {
    aiming = true; barHide(true); hl ??= el('<div class="an-hl"></div>'); hint ??= el('<div class="an-hint">Clique sur l\'élément à changer · Échap = annuler</div>');
    hl.style.display = "block"; hint.style.display = "block";
  }
  const barHide = (on) => { if (bar) bar.style.display = on ? "none" : ""; };
  function stopAim() { aiming = false; barHide(false); if (hl) hl.style.display = "none"; if (hint) hint.style.display = "none"; }
  document.addEventListener("mousemove", (e) => {
    if (!aiming || e.target.closest("[data-annot]")) return;
    const r = pickable(e.target).getBoundingClientRect();
    Object.assign(hl.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  }, true);
  const swallow = (e) => { if (aiming && !e.target.closest("[data-annot]")) { e.preventDefault(); e.stopPropagation(); } };
  ["pointerdown", "mousedown", "pointerup", "mouseup", "touchstart"].forEach((t) => document.addEventListener(t, swallow, true));
  document.addEventListener("click", (e) => {
    if (!aiming || e.target.closest("[data-annot]")) return;
    e.preventDefault(); e.stopPropagation(); stopAim(); openEdit(pickable(e.target));
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { stopAim(); drawLayer?.remove(); drawLayer = null; tempShape?.remove(); tempShape = null; if (hint) hint.style.display = "none"; edit?.remove(); edit = null; list?.remove(); list = null; } }, true);

  /* entourer à la souris : un trait à main levée, puis la note */
  let drawLayer = null, tempShape = null;
  const pathOf = (pts) => pts.map((p, i) => (i ? "L" : "M") + p[0] + "," + p[1]).join(" ") + " Z";
  function startDraw() {
    stopAim(); barHide(true); drawLayer?.remove();
    drawLayer = el('<div class="an-draw"><svg><path d=""/></svg></div>');
    hint ??= el('<div class="an-hint"></div>'); hint.textContent = "Entoure la zone à changer (clic maintenu) · Échap = annuler"; hint.style.display = "block";
    const path = drawLayer.querySelector("path"); let pts = null;
    drawLayer.addEventListener("pointerdown", (e) => { pts = [[e.clientX, e.clientY]]; try { drawLayer.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
    drawLayer.addEventListener("pointermove", (e) => { if (!pts) return; const l = pts[pts.length - 1]; if (Math.hypot(e.clientX - l[0], e.clientY - l[1]) < 3) return; pts.push([e.clientX, e.clientY]); path.setAttribute("d", pathOf(pts)); });
    drawLayer.addEventListener("pointerup", () => {
      if (!pts || pts.length < 4) { pts = null; return; }
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const B = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
      drawLayer.remove(); drawLayer = null; hint.style.display = "none"; barHide(false);
      // élément qui contient toute la zone : sert d'ancre pour reposer le dessin au bon endroit plus tard
      const cx = (B.left + B.right) / 2, cy = (B.top + B.bottom) / 2;
      let a = document.elementsFromPoint(cx, cy).find((x) => !x.closest("[data-annot]"));
      while (a && a !== document.body) { const r = a.getBoundingClientRect(); if (r.left <= B.left + 4 && r.top <= B.top + 4 && r.right >= B.right - 4 && r.bottom >= B.bottom - 4) break; a = a.parentElement; }
      const ar = a && a !== document.body ? a.getBoundingClientRect() : { left: 0, top: 0 };
      // ce qu'il y a dans la zone (pour que Claude sache de quoi tu parles)
      const inBox = (r) => r.width && r.height && r.left >= B.left - 2 && r.top >= B.top - 2 && r.right <= B.right + 2 && r.bottom <= B.bottom + 2;
      const cand = [...(a || document.body).querySelectorAll("button,a,h1,h2,h3,h4,b,strong,img,input,select,label,td,th,.st,.cmc,.stat,.chip,.tag,small,span")].filter((x) => !x.closest("[data-annot]") && inBox(x.getBoundingClientRect()));
      const top = cand.filter((x) => !cand.some((y) => y !== x && y.contains(x)));
      const text = [...new Set(top.map(textOf).filter(Boolean))].slice(0, 6).join(" · ") || "zone sans texte";
      tempShape = el(`<svg class="an-temp"><path d="${pathOf(pts)}"/></svg>`);
      openEdit(null, { sel: a && a !== document.body ? selectorOf(a) : "", text, rect: { left: B.left, top: B.top, bottom: B.bottom, width: B.right - B.left, height: B.bottom - B.top },
        pts: pts.map((p) => [Math.round(p[0] - ar.left), Math.round(p[1] - ar.top)]) });
    });
  }

  /* note editor */
  function openEdit(target, drw) {
    edit?.remove();
    const w = where(), r = drw ? drw.rect : target?.getBoundingClientRect();
    edit = el(`<div class="an-edit"><div class="an-target"><b>${esc(w.label)}</b> · ${drw ? "zone entourée : « " + esc(drw.text) + " »" : target ? "« " + esc(textOf(target)) + " »" : "toute la page"}</div>
      <textarea placeholder="Qu'est-ce qu'il faut changer ici ?"></textarea>
      <div class="an-row"><button data-e="cancel">Annuler</button><button class="pri" data-e="save">${svg(I.check)} Enregistrer</button></div></div>`);
    const below = r && r.bottom + 220 < innerHeight;
    edit.style.top = r ? (below ? r.bottom + 8 : Math.max(8, r.top - 230)) + "px" : "80px";
    if (target && hl) { hl.style.display = "block"; Object.assign(hl.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" }); }
    const ta = edit.querySelector("textarea"); ta.focus();
    edit.onclick = (e) => {
      const a = e.target.closest("[data-e]")?.dataset.e; if (!a) return;
      if (a === "save" && ta.value.trim()) api({ view: w.key, viewLabel: w.label, selector: drw ? drw.sel : target ? selectorOf(target) : "", elText: drw ? "zone entourée : " + drw.text : target ? textOf(target) : "", drawing: drw ? { pts: drw.pts } : null, comment: ta.value.trim(), rect: r ? [r.left, r.top, r.width, r.height].map(Math.round) : null, vw: innerWidth, vh: innerHeight, ts: Date.now() });
      if (a === "save" && !ta.value.trim()) return;
      edit.remove(); edit = null; if (hl) hl.style.display = "none"; tempShape?.remove(); tempShape = null;
    };
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) edit.querySelector('[data-e="save"]').click(); });
  }

  /* list of notes */
  function openList() {
    list?.remove();
    list = el(`<div class="an-list"><div style="display:flex;align-items:center;gap:8px"><h2>Mes notes</h2><button data-l="close" aria-label="Fermer">${svg(I.x)}</button></div>
      ${notes.length ? notes.map((n, i) => `<div class="an-note${n.done ? " done" : ""}"><span class="an-n">${i + 1}</span><div class="an-txt">${esc(n.comment)}<small>${esc(n.viewLabel)} · ${esc(n.elText || "toute la page")}</small></div>
        <button data-l="done" data-id="${n.id}" title="Fait / pas fait">${svg(I.check)}</button><button data-l="del" data-id="${n.id}" title="Supprimer">${svg(I.trash)}</button></div>`).join("") : "<p>Pas encore de note.</p>"}</div>`);
    list.onclick = (e) => {
      const b = e.target.closest("[data-l]"); if (!b) return;
      if (b.dataset.l === "close") { list.remove(); list = null; return; }
      api({ action: b.dataset.l === "del" ? "delete" : "done", id: b.dataset.id }).then(openList);
    };
  }

  /* pins on the elements of the current page */
  let pins = [];
  function refresh() {
    handle.querySelector(".an-count").textContent = notes.filter((n) => !n.done).length;
    if (bar) bar.querySelector(".an-where").innerHTML = `Page : <b>${esc(where().label)}</b> · ${notes.filter((n) => !n.done).length} note(s) en cours · dans le fichier feedback/ui-notes.md`;
  }
  function placePins() {
    pins.forEach((p) => p.remove()); pins = [];
    const w = where();
    notes.forEach((n, i) => {
      if (n.done || n.view !== w.key || (!n.selector && !n.drawing)) return;
      let t = null; if (n.selector) { try { t = document.querySelector(n.selector); } catch { return; } if (!t || !t.offsetParent) return; }
      let r = t ? t.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      if (n.drawing?.pts?.length) {   // tracé entouré : reposé sur son élément d'ancrage
        const pts = n.drawing.pts.map((q) => [q[0] + r.left, q[1] + r.top]), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        pins.push(el(`<svg class="an-shape" width="${innerWidth}" height="${innerHeight}"><path d="${pathOf(pts)}"/></svg>`));
        r = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
      }
      if (r.bottom < 0 || r.top > innerHeight) return;
      const p = el(`<button class="an-pin" title="${esc(n.comment)}">${i + 1}</button>`);
      p.style.left = Math.min(innerWidth - 28, r.right - 12) + "px"; p.style.top = Math.max(4, r.top - 10) + "px";
      p.onclick = () => { alert(`${i + 1}. ${n.comment}`); };
      pins.push(p);
    });
    if (bar) refresh();
  }
  setInterval(placePins, 500);

  /* demo cards so the lists are not empty */
  function demo() {
    const cs = window.__cs; if (!cs?.commit) { alert("L'appli n'est pas encore prête."); return; }
    if (!cs.DATA) { alert("Les données Yu-Gi-Oh chargent encore, réessaie dans un instant."); return; }
    let n = 0; for (const c of DEMO) { const m = cs.matchManual(c); if (m) { cs.commit(cs.makeItem(m), "manual"); n++; } }
    alert(n ? `${n} cartes de démo ajoutées à la session en cours.` : "Passe le scanner sur Yu-Gi-Oh puis réessaie.");
  }

  api();

  /* maquettes : rechargement automatique quand Claude modifie un fichier, en gardant l'onglet et le défilement */
  if (MAQ) {
    const KEY = "an-restore:" + location.pathname;
    try {
      const st = JSON.parse(sessionStorage.getItem(KEY) || "null");
      if (st) { sessionStorage.removeItem(KEY);
        setTimeout(() => {
          if (st.tab) document.querySelector(`.status-tabs [data-p="${st.tab}"]`)?.click();
          setTimeout(() => { document.querySelector(".content")?.scrollTo(0, st.y || 0); scrollTo(0, st.wy || 0); }, 120);
          const t = el('<div class="an-hint" style="display:block;bottom:auto;top:14px;background:#2fd3ff;color:#03141c">Maquette mise à jour ✓</div>'); setTimeout(() => t.remove(), 1800);
        }, 350); }
    } catch {}
    let stamp = null;
    setInterval(() => {
      if (edit || document.hidden) return;   // pas de rechargement pendant que tu écris une note
      fetch("/__mtime").then((r) => r.json()).then((m) => {
        if (stamp === null) { stamp = m; return; }
        if (m !== stamp) {
          sessionStorage.setItem(KEY, JSON.stringify({ tab: document.querySelector(".status-tabs .on")?.dataset.p || "", y: document.querySelector(".content")?.scrollTop || 0, wy: scrollY }));
          location.reload();
        }
      }).catch(() => {});
    }, 1200);
  }
})();
