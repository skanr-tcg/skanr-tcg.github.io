/* Fausse caméra pour l'aperçu téléphone (tools/dev_server.py, /__phone) : remplace la caméra arrière par une vidéo
   dessinée (une carte posée sur une table) et simule les bords d'un iPhone (encoche, barre du bas).
   Chargée seulement dans l'aperçu (adresse avec ?phone=1) : jamais dans l'appli publiée. */
(() => {
  const W = 1080, H = 1920;                       // vidéo portrait, comme un iPhone
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  const img = new Image();
  const st = { card: null, angle: -2, scale: 0.56, dx: 0, dy: -0.04 };
  function draw() {
    // table : bois sombre légèrement texturé
    const grd = g.createRadialGradient(W / 2, H * 0.45, 80, W / 2, H * 0.45, H * 0.75);
    grd.addColorStop(0, "#4a3a2a"); grd.addColorStop(1, "#1b140e");
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.06; g.fillStyle = "#000";
    for (let y = 0; y < H; y += 9) g.fillRect(0, y + Math.sin(y * 0.05) * 3, W, 3);
    g.globalAlpha = 1;
    if (st.card && img.complete && img.naturalWidth) {
      const cw = W * st.scale, ch = cw * 86 / 59;
      g.save(); g.translate(W / 2 + st.dx * W, H * 0.46 + st.dy * H); g.rotate(st.angle * Math.PI / 180);
      g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 40; g.shadowOffsetY = 14;
      g.drawImage(img, -cw / 2, -ch / 2, cw, ch); g.restore();
    }
    // léger bruit de capteur : l'image bouge un peu, comme une vraie caméra
    g.fillStyle = `rgba(255,255,255,${0.01 + Math.random() * 0.01})`; g.fillRect(0, 0, W, H);
  }
  setInterval(draw, 66);
  window.__fakeCam = {
    set(card) { st.card = card || null; if (card) img.src = `/__card/${card}.jpg`; draw(); },
    get card() { return st.card; },
  };
  const stream = () => {
    const s = cv.captureStream(15), tr = s.getVideoTracks()[0];
    // la vraie caméra annonce la mise au point continue ; ici rien (le flash répond « pas disponible »)
    tr.getCapabilities = () => ({});
    tr.applyConstraints = (c) => (c?.advanced?.some((x) => "torch" in x) ? Promise.reject(new Error("pas de flash")) : Promise.resolve());
    return s;
  };
  const md = navigator.mediaDevices || (navigator.mediaDevices = {});
  md.getUserMedia = async (c) => { if (c && c.audio && !c.video) throw new DOMException("Pas de micro", "NotFoundError"); return stream(); };
  md.enumerateDevices = async () => [{ kind: "videoinput", deviceId: "fake", label: "Caméra arrière (aperçu)", groupId: "fake" }];
  // bords de l'iPhone : les env(safe-area-inset-*) valent 0 dans une page normale
  const css = document.createElement("style");
  // haut seulement : sur un vrai iPhone, le contenu commence sous le dock et les icônes du haut (env(safe-area-inset-top)) ;
  // le bas n'est pas touché
  css.textContent = `:root{--safe-top:47px!important;--safe-t:47px!important;--safe-b:34px!important}
    .binder-cam-top{padding-top:57px!important} .viewer{padding-top:47px!important}
    html::before{content:"";position:fixed;z-index:2147483646;left:50%;top:11px;width:124px;height:36px;transform:translateX(-50%);background:#000;border-radius:20px;pointer-events:none}
    html::after{content:"";position:fixed;z-index:2147483646;left:50%;bottom:8px;width:136px;height:5px;transform:translateX(-50%);background:rgba(255,255,255,.85);border-radius:3px;pointer-events:none}`;
  document.documentElement.appendChild(css);
})();
