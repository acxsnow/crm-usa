"""Reducir la foto antes de subirla (4 dic 2026), en el navegador real (Chromium):

1. Una foto grande (6000 x 4000, como una cámara de 24 MP) sale en JPEG de
   lado máximo 2560 y mucho más liviana.
2. Una foto pequeña y liviana va tal cual.
3. Un PDF va tal cual.
4. Lo que el navegador no abre (HEIC en Chromium) va tal cual: lo convierte el servidor.
"""
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, ESCRITORIO, Sesion, chk, esc, guardar, limpiar

PRUEBA = """
async () => {
  const { shrinkImage } = await import('/src/lib/shrinkImage.ts');
  const foto = async (w, h, calidad) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = (i * 7) % 255; img.data[i + 1] = (i * 13) % 255; img.data[i + 2] = Math.random() * 255; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', calidad));
    return new File([b], 'IMG_20261204.jpeg', { type: 'image/jpeg' });
  };
  const dims = async (f) => { const b = await createImageBitmap(f); const d = [b.width, b.height]; b.close(); return d; };
  const grande = await foto(6000, 4000, 0.95);
  const g = await shrinkImage(grande);
  const chica = await foto(800, 600, 0.8);
  const c = await shrinkImage(chica);
  const pdf = new File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'acta.pdf', { type: 'application/pdf' });
  const p = await shrinkImage(pdf);
  const heic = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 0, 0, 0, 0])], 'IMG.heic', { type: 'image/heic' });
  const h = await shrinkImage(heic);
  return {
    grandeAntes: grande.size, grandeDespues: g.size, grandeDims: await dims(g), grandeTipo: g.type, grandeNombre: g.name,
    chicaIgual: c === chica, pdfIgual: p === pdf, heicIgual: h === heic,
  };
}
"""

limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"REDUCIR-FOTOS-{etiqueta.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        s.pg.goto(f"{B}/")
        s.pg.wait_for_timeout(2000)
        r = s.pg.evaluate(PRUEBA)
        mb = lambda n: f"{n / 1024 / 1024:.1f} MB"
        chk(f"[{etiqueta}] La foto grande queda de lado máximo 2560", max(r["grandeDims"]) == 2560, str(r["grandeDims"]))
        chk(f"[{etiqueta}] La foto grande pesa mucho menos", r["grandeDespues"] < r["grandeAntes"] / 2,
            f"{mb(r['grandeAntes'])} → {mb(r['grandeDespues'])}")
        chk(f"[{etiqueta}] Sale en JPEG con nombre .jpg", r["grandeTipo"] == "image/jpeg" and r["grandeNombre"].endswith(".jpg"))
        chk(f"[{etiqueta}] La foto pequeña va tal cual", r["chicaIgual"])
        chk(f"[{etiqueta}] El PDF va tal cual", r["pdfIgual"])
        chk(f"[{etiqueta}] Lo que el navegador no abre (HEIC) va tal cual", r["heicIgual"])
        s.cerrar()
    nav.close()

guardar("reducir_fotos")
