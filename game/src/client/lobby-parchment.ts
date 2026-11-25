// Matches the main site’s seeded paper texture in src/page.html.

export function applyLobbyParchment(book: HTMLElement) {
  // Drawn once into an offscreen canvas, then laid over the book as its background (repeating down the page).
  const cv = document.createElement("canvas");
  const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
  let grain: HTMLCanvasElement | null = null, grainKey = "";
  function grainTile(dark: boolean) {
    const key = dark ? "d" : "l"; if (grain && grainKey === key) return grain;
    const t = document.createElement("canvas"); t.width = t.height = 220;
    const c = t.getContext("2d")!, img = c.createImageData(220, 220), r = rng(97);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = r(), light = v > .5;
      const base = light ? (dark ? 255 : 255) : (dark ? 0 : 70);
      img.data[i] = base; img.data[i + 1] = light ? base - 8 : base * .8; img.data[i + 2] = light ? base - 30 : base * .5;
      img.data[i + 3] = Math.floor(r() * (dark ? 14 : 12));
    }
    c.putImageData(img, 0, 0); grain = t; grainKey = key; return t;
  }
  function draw() {
    if (!book) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = book.clientWidth || 860, H = 1320; // a multiple of the 220px grain tile, so the texture repeats without a seam
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext("2d")!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = getComputedStyle(book).backgroundColor; g.fillRect(0, 0, W, H);
    
    const dark = false;
    const stain = dark ? "0,0,0" : "120,78,30", hi = dark ? "255,236,200" : "255,250,236";
    const r = rng(23), M = Math.max(W, H);
    // mottled stains
    for (let i = 0; i < 22; i++) {
      const x = r() * W, y = r() * H, rad = M * (.12 + r() * .3), a = (dark ? .10 : .035) * (.4 + r());
      for (const dy of [-H, 0, H]) { // wrapped top to bottom, so the tile repeats seamlessly
        const gr = g.createRadialGradient(x, y + dy, 0, x, y + dy, rad);
        gr.addColorStop(0, `rgba(${stain},${a})`); gr.addColorStop(1, `rgba(${stain},0)`);
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
      }
    }
    // a few lighter worn patches
    for (let i = 0; i < 6; i++) {
      const x = r() * W, y = r() * H, rad = M * (.08 + r() * .18);
      for (const dy of [-H, 0, H]) {
        const gr = g.createRadialGradient(x, y + dy, 0, x, y + dy, rad);
        gr.addColorStop(0, `rgba(${hi},${dark ? .025 : .18})`); gr.addColorStop(1, `rgba(${hi},0)`);
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
      }
    }
    // foxing spots
    for (let i = 0; i < 40; i++) {
      const x = r() * W, y = r() * H, rad = 1 + r() * 4;
      g.fillStyle = `rgba(${stain},${(dark ? .18 : .1) * r()})`;
      g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
    // paper fibres
    g.lineWidth = .6;
    for (let i = 0; i < 260; i++) {
      const x = r() * W, y = r() * H, a = r() * Math.PI, l = 4 + r() * 14;
      g.strokeStyle = `rgba(${r() > .5 ? stain : hi},${dark ? .08 : .09})`;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * .5 + (r() - .5) * 4, y + Math.sin(a) * l * .5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    // fine grain
    g.fillStyle = g.createPattern(grainTile(dark), "repeat")!; g.fillRect(0, 0, W, H);
    book.style.backgroundImage = `url(${cv.toDataURL("image/jpeg", .85)})`;
  }
  let t: ReturnType<typeof setTimeout>;
  const redraw = () => { clearTimeout(t); t = setTimeout(draw, 150); };
  addEventListener("resize", redraw);
  draw();
  return () => { clearTimeout(t); removeEventListener("resize", redraw); };
}
