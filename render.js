/* Card Foundry — rendering engine.
   Everything is laid out in millimetres and drawn at whatever pixels-per-mm
   the caller asks for, so the editor preview and a 300 dpi print use the
   same code. Text sizes are in points (1 pt = 25.4/72 mm). */
(function () {
  const CF = (window.CF = window.CF || {});
  const PT_MM = 25.4 / 72;
  CF.PT_MM = PT_MM;

  /* ---------------------------------------------------------------- fonts */
  // Google Fonts families and the variants each one really has.
  CF.FONTS = [
    ['Roboto', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Roboto Condensed', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Open Sans', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Lato', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Montserrat', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Barlow Condensed', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Exo 2', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Oswald', 'wght@400;700'],
    ['Teko', 'wght@400;700'],
    ['Bebas Neue', ''],
    ['Anton', ''],
    ['Bangers', ''],
    ['Orbitron', 'wght@400;700'],
    ['Cinzel', 'wght@400;700'],
    ['Merriweather', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Lora', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Playfair Display', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['EB Garamond', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Crimson Text', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Cormorant Garamond', 'ital,wght@0,400;0,700;1,400;1,700'],
    ['Permanent Marker', ''],
  ];
  CF.SYSTEM_FONTS = ['Arial', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS',
    'Courier New', 'Impact'];
  CF.customFonts = new Set();
  const googleSet = new Map(CF.FONTS);
  const linkState = new Map();       // family -> 'loading' | 'ready'
  const waiting = new Map();         // family -> specs asked for before its stylesheet arrived
  const requested = new Set();
  const inflight = new Set();
  let fontListener = null;
  CF.onFontsChanged = (fn) => (fontListener = fn);

  function ensureFont(family, bold, italic) {
    const spec = `${italic ? 'italic ' : ''}${bold ? 700 : 400} 24px "${family}"`;
    if (googleSet.has(family)) {
      const st = linkState.get(family);
      if (!st) {
        linkState.set(family, 'loading');
        waiting.set(family, new Set([spec]));
        const axes = googleSet.get(family);
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://fonts.googleapis.com/css2?family=' +
          encodeURIComponent(family).replace(/%20/g, '+') + (axes ? ':' + axes : '') + '&display=block';
        const p = new Promise((res) => {
          link.onload = () => { linkState.set(family, 'ready'); for (const s of waiting.get(family)) loadFace(s); waiting.delete(family); res(); };
          link.onerror = () => { linkState.set(family, 'ready'); waiting.delete(family); res(); };
        });
        track(p);
        document.head.appendChild(link);
        return;
      }
      if (st === 'loading') { waiting.get(family).add(spec); return; }
    }
    loadFace(spec);
  }
  function loadFace(spec) {
    if (requested.has(spec)) return;
    requested.add(spec);
    if (!document.fonts || !document.fonts.load) return;
    track(document.fonts.load(spec).then((faces) => {
      if (faces && faces.length && fontListener) fontListener();
    }).catch(() => {}));
  }
  function track(p) { inflight.add(p); p.finally(() => inflight.delete(p)); }
  // Resolves when every font asked for so far has loaded or failed (for exports).
  CF.fontsSettled = async function (timeout = 6000) {
    const end = Date.now() + timeout;
    while (inflight.size && Date.now() < end) {
      await Promise.race([Promise.all(Array.from(inflight)), new Promise((r) => setTimeout(r, 200))]);
    }
  };
  CF.ensureFont = ensureFont;

  // Fonts the user uploads are registered under their own family name.
  CF.addCustomFont = async function (family, buffer) {
    const face = new FontFace(family, buffer);
    await face.load();
    document.fonts.add(face);
    CF.customFonts.add(family);
    if (fontListener) fontListener();
  };

  function fontStr(run, px) {
    const fam = run.font || 'Roboto';
    ensureFont(fam, run.b, run.i);
    return `${run.i ? 'italic ' : ''}${run.b ? 700 : 400} ${px.toFixed(2)}px "${fam}", ` +
      (/(serif|garamond|lora|crimson|cinzel|playfair|merriweather|georgia|times)/i.test(fam)
        ? 'Georgia, serif' : 'Arial, sans-serif');
  }

  /* ------------------------------------------------------- measuring cache */
  const widthCache = new Map();
  const metricCache = new Map();
  function measure(ctx, font, text) {
    const key = font + '\u0001' + text;
    let w = widthCache.get(key);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(text).width;
      if (widthCache.size > 20000) widthCache.clear();
      widthCache.set(key, w);
    }
    return w;
  }
  function metrics(ctx, font, px) {
    let m = metricCache.get(font);
    if (!m) {
      ctx.font = font;
      const t = ctx.measureText('Hg');
      const asc = t.fontBoundingBoxAscent || px * 0.8;
      const desc = t.fontBoundingBoxDescent || px * 0.22;
      m = { asc: asc / px, desc: desc / px };
      metricCache.set(font, m);
    }
    return { asc: m.asc * px, desc: m.desc * px };
  }
  CF.clearFontCache = () => { widthCache.clear(); metricCache.clear(); };

  /* ----------------------------------------------------------- rich text */
  /* The markup:
       **bold**  *italic*  _italic_  ***both***  __underline__  ~~strike~~
       [b] [i] [u] [s] [caps]  … [/b] etc., or [/] to close the last tag
       [size=12] [size=+2] [size=80%]   [font=Cinzel]   [color=#c00]
       {Po} a symbol from the library, {2} a number pip
       {{field}} another field's value
     Line by line:
       blank line = paragraph gap   # / ## heading   > flavour (italic)
       - bullet   --- rule   [center] [right] [left] [justify] at line start */

  const TAG_RE = /^\[(\/?)(b|i|u|s|caps|size|font|colou?r)?(?:=([^\]\n]{1,60}))?\]/i;

  function cloneStyle(st) {
    return { b: st.b, i: st.i, u: st.u, s: st.s, caps: st.caps, font: st.font, size: st.size, color: st.color };
  }

  function applyTag(st, name, value, close) {
    name = name.toLowerCase().replace('colour', 'color');
    if (close) {
      for (let k = st.stack.length - 1; k >= 0; k--) {
        if (!name || st.stack[k].name === name) {
          const e = st.stack.splice(k, 1)[0];
          st[e.prop] = e.prev;
          return;
        }
      }
      return;
    }
    const prop = { b: 'b', i: 'i', u: 'u', s: 's', caps: 'caps', size: 'size', font: 'font', color: 'color' }[name];
    if (!prop) return;
    let v;
    if (prop === 'size') {
      const s = String(value || '').trim();
      const n = parseFloat(s);
      if (isNaN(n)) return;
      if (s.endsWith('%')) v = st.size * n / 100;
      else if (/^[+-]/.test(s)) v = st.size + n;
      else v = n;
      v = Math.max(2, Math.min(200, v));
    } else if (prop === 'font') v = String(value || '').trim() || st.font;
    else if (prop === 'color') v = String(value || '').trim() || st.color;
    else v = true;
    st.stack.push({ name, prop, prev: st[prop] });
    st[prop] = v;
  }

  function parseInline(s, st, runs) {
    let buf = '';
    const push = () => { if (buf) { runs.push(Object.assign({ t: buf }, cloneStyle(st))); buf = ''; } };
    const word = (c) => /[\p{L}\p{N}]/u.test(c || '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length) { buf += s[++i]; continue; }
      if (s.startsWith('***', i)) { push(); st.b = !st.b; st.i = !st.i; i += 2; continue; }
      if (s.startsWith('**', i)) { push(); st.b = !st.b; i += 1; continue; }
      if (s.startsWith('__', i)) { push(); st.u = !st.u; i += 1; continue; }
      if (s.startsWith('~~', i)) { push(); st.s = !st.s; i += 1; continue; }
      if (c === '*') { push(); st.i = !st.i; continue; }
      if (c === '_' && !(word(s[i - 1]) && word(s[i + 1]))) { push(); st.i = !st.i; continue; }
      if (c === '[') {
        const m = s.slice(i).match(TAG_RE);
        if (m && (m[2] || m[1])) {
          push(); applyTag(st, m[2] || '', m[3], !!m[1]); i += m[0].length - 1; continue;
        }
      }
      if (c === '{') {
        const m = s.slice(i).match(/^\{([A-Za-z0-9+\-/.~]{1,16})\}/);
        if (m && m[1] === '-') { buf += '\u2014'; i += m[0].length - 1; continue; } // {-} is an em dash
        if (m) { push(); runs.push(Object.assign({ sym: m[1] }, cloneStyle(st))); i += m[0].length - 1; continue; }
      }
      buf += c;
    }
    push();
  }

  CF.parseRich = function (src, base) {
    const st = { b: !!base.bold, i: !!base.italic, u: false, s: false, caps: false,
      font: base.font, size: base.size, color: base.color, stack: [] };
    const paras = [];
    let gap = 0;
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    for (let line of lines) {
      if (!line.trim()) { gap++; continue; }
      const p = { align: null, runs: [], gap, bullet: false, rule: false, heading: 0, quote: false };
      gap = 0;
      const am = line.match(/^\s*\[(left|center|centre|right|justify)\]\s*/i);
      if (am) {
        p.align = am[1].toLowerCase().replace('centre', 'center');
        line = line.slice(am[0].length).replace(/\s*\[\/(left|center|centre|right|justify)\]\s*$/i, '');
      }
      if (/^\s*(-{3,}|_{3,})\s*$/.test(line)) { p.rule = true; p.size = st.size; p.color = st.color; paras.push(p); continue; }
      let m;
      if ((m = line.match(/^(#{1,3})\s+/))) { p.heading = m[1].length; line = line.slice(m[0].length); }
      else if ((m = line.match(/^>\s?/))) { p.quote = true; line = line.slice(m[0].length); }
      else if ((m = line.match(/^\s*[-•]\s+/))) { p.bullet = true; line = line.slice(m[0].length); }
      const before = cloneStyle(st);
      if (p.heading) { st.b = true; st.size = st.size * [1, 1.45, 1.22, 1.08][p.heading]; }
      if (p.quote) st.i = !st.i;
      parseInline(line, st, p.runs);
      if (p.heading) { st.b = before.b; st.size = before.size; }
      if (p.quote) st.i = before.i;
      p.size = before.size;
      paras.push(p);
    }
    return paras;
  };

  /* -------------------------------------------------------------- symbols */
  CF.symbols = new Map();          // lower-case code -> definition
  CF.setSymbols = function (list) {
    CF.symbols.clear();
    for (const s of list || []) if (s.code) CF.symbols.set(String(s.code).toLowerCase(), s);
  };
  function symbolDef(code) {
    const d = CF.symbols.get(code.toLowerCase());
    if (d) return d;
    if (/^(\d{1,2}|x|y)$/i.test(code)) return { kind: 'badge', shape: 'circle', fill: '#c9c6c0', color: '#1b1b1b', text: code.toUpperCase() };
    return null;
  }
  function symbolWidth(def, px) {
    if (def.kind === 'image') {
      const im = CF.getImage(def.ref);
      const d = px * 0.95;
      return (im ? d * im.width / im.height : d) + px * 0.08;
    }
    return px * 1.02;
  }
  // Draws an image cleanly at any size. Vector (SVG) images are drawn as vectors.
  // Large pictures are shrunk in halving steps, because one big step skips pixels and looks jagged.
  // Small ones are enlarged with the browser's high-quality filter instead of the blocky default.
  function drawImageHQ(ctx, rec, dx, dy, dw, dh) {
    const m = ctx.getTransform ? ctx.getTransform() : null;
    const scale = m ? (Math.hypot(m.a, m.b) || 1) : 1;
    const tw = Math.max(1, Math.round(Math.abs(dw) * scale)), th = Math.max(1, Math.round(Math.abs(dh) * scale));
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const src = !rec.vector && (rec.width > tw * 2 || rec.height > th * 2) ? shrunk(rec, tw, th) : rec.el;
    ctx.drawImage(src, dx, dy, dw, dh);
    ctx.restore();
  }
  function shrunk(rec, tw, th) {
    if (!rec.steps) rec.steps = new Map();
    const key = tw + 'x' + th;
    let out = rec.steps.get(key);
    if (out) { rec.steps.delete(key); rec.steps.set(key, out); return out; }
    let src = rec.el, w = rec.width, h = rec.height;
    while (w > tw * 2 || h > th * 2) {
      const nw = Math.max(tw, Math.ceil(w / 2)), nh = Math.max(th, Math.ceil(h / 2));
      const cv = document.createElement('canvas'); cv.width = nw; cv.height = nh;
      const g = cv.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, nw, nh);
      src = cv; w = nw; h = nh;
    }
    rec.steps.set(key, src);
    if (rec.steps.size > 16) rec.steps.delete(rec.steps.keys().next().value);
    return src;
  }
  CF.drawImageHQ = drawImageHQ;

  function drawSymbol(ctx, def, x, baseline, px) {
    const d = px * 0.92;
    const cy = baseline - px * 0.34;
    if (def.kind === 'image') {
      const im = CF.getImage(def.ref);
      if (im) { const w = d * im.width / im.height; drawImageHQ(ctx, im, x + px * 0.04, cy - d / 2, w, d); }
      return;
    }
    const cx = x + px * 0.51;
    ctx.save();
    ctx.beginPath();
    if (def.shape === 'square') roundRect(ctx, cx - d / 2, cy - d / 2, d, d, d * 0.18);
    else if (def.shape === 'diamond') {
      ctx.moveTo(cx, cy - d * 0.56); ctx.lineTo(cx + d * 0.56, cy); ctx.lineTo(cx, cy + d * 0.56); ctx.lineTo(cx - d * 0.56, cy); ctx.closePath();
    } else ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
    ctx.fillStyle = def.fill || '#888';
    ctx.fill();
    ctx.lineWidth = Math.max(0.5, px * 0.05);
    ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.stroke();
    const t = String(def.text || '');
    if (t) {
      let fs = d * (t.length > 2 ? 0.42 : t.length > 1 ? 0.5 : 0.62);
      const font = (sz) => `700 ${sz}px "${def.font || 'Roboto Condensed'}", Arial, sans-serif`;
      ensureFont(def.font || 'Roboto Condensed', true, false);
      ctx.font = font(fs);
      const w = ctx.measureText(t).width;
      if (w > d * 0.82) { fs *= (d * 0.82) / w; ctx.font = font(fs); }
      ctx.fillStyle = def.color || '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t, cx, cy + fs * 0.04);
    }
    ctx.restore();
  }
  CF.drawSymbol = drawSymbol;

  /* --------------------------------------------------------------- layout */
  // Turns paragraphs into positioned lines for a box `width` pixels wide,
  // with every size multiplied by k (shrink-to-fit). Units: pixels.
  function layout(ctx, paras, opt) {
    const ppt = opt.pxPerMM * PT_MM;           // pixels per point
    const k = opt.k;
    const lines = [];
    let y = 0;
    let firstPara = true;
    for (const p of paras) {
      const basePx = p.size * ppt * k;
      let space = p.gap * basePx * opt.lh * 0.55;
      if (!firstPara) space += basePx * opt.paraGap;
      if (space > 0) lines.push({ spacer: true, h: space, items: [] });
      firstPara = false;
      if (p.rule) {
        lines.push({ rule: true, h: basePx * 0.9, color: p.color, items: [] });
        continue;
      }
      const indent = p.bullet ? basePx * 1.1 : 0;
      const avail = Math.max(1, opt.width - indent);
      // words: runs of segments with no breakable space between them
      const words = [];
      let cur = null, pendingSpace = null;
      const startWord = () => { cur = { segs: [], w: 0, space: pendingSpace }; pendingSpace = null; words.push(cur); };
      for (const run of p.runs) {
        const px = run.size * ppt * k;
        if (run.sym) {
          const def = symbolDef(run.sym);
          if (!def) { addText(run, '{' + run.sym + '}', px); continue; }
          if (!cur || pendingSpace) startWord();
          const w = symbolWidth(def, px);
          cur.segs.push({ run, sym: def, px, w }); cur.w += w;
          continue;
        }
        addText(run, run.caps ? run.t.toUpperCase() : run.t, px);
      }
      function addText(run, text, px) {
        const font = fontStr(run, px);
        const parts = text.split(/(\s+)/);
        for (const part of parts) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            pendingSpace = { w: measure(ctx, font, ' ') * part.length, run, px };
            continue;
          }
          if (!cur || pendingSpace) startWord();
          const w = measure(ctx, font, part);
          cur.segs.push({ run, text: part, font, px, w }); cur.w += w;
        }
      }
      // break into lines
      let line = newLine();
      function newLine() { return { items: [], w: 0, words: 0, indent, avail, align: p.align, bullet: p.bullet, first: true }; }
      const pushLine = (last) => {
        line.last = last;
        lines.push(line);
        const isFirst = lines.filter((l) => l.para === p).length === 0;
        line.para = p;
        line.bulletHere = p.bullet && isFirst;
        line.bulletPx = basePx;
      };
      for (const wd of words) {
        const sp = line.items.length && wd.space ? wd.space.w : 0;
        if (line.items.length && line.w + sp + wd.w > avail + 0.01) {
          pushLine(false);
          line = newLine();
        }
        if (!line.items.length && wd.w > avail) {
          // a single word wider than the box: break it between characters
          for (const seg of wd.segs) {
            if (seg.sym) {
              if (line.w + seg.w > avail && line.items.length) { pushLine(false); line = newLine(); }
              line.items.push({ seg, gap: 0 }); line.w += seg.w; continue;
            }
            let chunk = '';
            for (const ch of seg.text) {
              const w = measure(ctx, seg.font, chunk + ch);
              if (line.w + w > avail && (chunk || line.items.length)) {
                if (chunk) { const cw = measure(ctx, seg.font, chunk); line.items.push({ seg: Object.assign({}, seg, { text: chunk, w: cw }), gap: 0 }); line.w += cw; }
                pushLine(false); line = newLine(); chunk = ch;
              } else chunk += ch;
            }
            if (chunk) { const cw = measure(ctx, seg.font, chunk); line.items.push({ seg: Object.assign({}, seg, { text: chunk, w: cw }), gap: 0 }); line.w += cw; }
          }
          continue;
        }
        const gap = line.items.length && wd.space ? wd.space.w : 0;
        wd.segs.forEach((seg, i) => {
          line.items.push({ seg, gap: i === 0 ? gap : 0, space: i === 0 && gap ? wd.space : null, wordStart: i === 0 });
          line.w += seg.w + (i === 0 ? gap : 0);
        });
        line.words++;
      }
      if (line.items.length || !words.length) {
        if (!line.items.length) { // an empty paragraph still takes a line
          line.emptyPx = basePx;
        }
        pushLine(true);
      }
    }
    // vertical metrics per line
    y = 0;
    for (const ln of lines) {
      if (ln.rule || ln.spacer) { ln.y = y; y += ln.h; continue; }
      let asc = 0, desc = 0, maxPx = 0;
      for (const it of ln.items) {
        const px = it.seg.px;
        maxPx = Math.max(maxPx, px);
        if (it.seg.sym) { asc = Math.max(asc, px * 0.82); desc = Math.max(desc, px * 0.15); continue; }
        const m = metrics(ctx, it.seg.font, px);
        asc = Math.max(asc, m.asc); desc = Math.max(desc, m.desc);
      }
      if (!ln.items.length) { maxPx = ln.emptyPx || 0; asc = maxPx * 0.8; desc = maxPx * 0.2; }
      const h = Math.max(maxPx * opt.lh, asc + desc);
      ln.y = y;
      ln.h = h;
      ln.baseline = y + (h - (asc + desc)) / 2 + asc;
      y += h;
    }
    return { lines, height: y };
  }

  // outline: if given {w, color}, draws only a round-joined stroke behind each word (the outline pass)
  function drawLines(ctx, lay, x0, y0, width, align, outline) {
    for (const ln of lay.lines) {
      if (ln.spacer) continue;
      if (ln.rule) {
        if (outline) continue;
        ctx.fillStyle = ln.color;
        ctx.fillRect(x0, y0 + ln.y + ln.h / 2 - Math.max(0.6, ln.h * 0.04) / 2, width, Math.max(0.6, ln.h * 0.04));
        continue;
      }
      const a = ln.align || align;
      let x = x0 + ln.indent;
      let extra = 0;
      const spare = ln.avail - ln.w;
      if (a === 'center') x += spare / 2;
      else if (a === 'right') x += spare;
      else if (a === 'justify' && !ln.last) {
        const gaps = ln.items.filter((it) => it.gap).length;
        if (gaps) extra = spare / gaps;
      }
      const base = y0 + ln.baseline;
      if (ln.bulletHere && !outline) {
        ctx.fillStyle = (ln.items[0] && ln.items[0].seg.run.color) || '#000';
        ctx.beginPath();
        ctx.arc(x0 + ln.bulletPx * 0.38, base - ln.bulletPx * 0.3, ln.bulletPx * 0.13, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const it of ln.items) {
        const seg = it.seg;
        if (it.gap) {
          const gw = it.gap + (it.gap ? extra : 0);
          const sr = it.space && it.space.run;
          if (sr && (sr.u || sr.s) && !outline) decorate(ctx, sr, x, base, gw, it.space.px);
          x += gw;
        }
        if (outline) {
          if (seg.sym) {
            const d = seg.px * 0.92;
            ctx.beginPath(); ctx.arc(x + seg.w / 2, base - seg.px * 0.34, d / 2 + outline.w / 2, 0, Math.PI * 2);
            ctx.fillStyle = outline.color; ctx.fill();
          } else {
            ctx.font = seg.font; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
            ctx.lineJoin = 'round'; ctx.miterLimit = 2; ctx.lineWidth = outline.w; ctx.strokeStyle = outline.color;
            ctx.strokeText(seg.text, x, base);
          }
        } else if (seg.sym) {
          drawSymbol(ctx, seg.sym, x, base, seg.px);
        } else {
          ctx.font = seg.font;
          ctx.fillStyle = seg.run.color || '#000';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(seg.text, x, base);
          if (seg.run.u || seg.run.s) decorate(ctx, seg.run, x, base, seg.w, seg.px);
        }
        x += seg.w;
      }
    }
  }
  function decorate(ctx, run, x, base, w, px) {
    ctx.fillStyle = run.color || '#000';
    const t = Math.max(0.6, px * 0.065);
    if (run.u) ctx.fillRect(x, base + px * 0.12, w, t);
    if (run.s) ctx.fillRect(x, base - px * 0.3, w, t);
  }

  // Lay out and draw a block of rich text in a box. Returns {overflow, k}.
  CF.drawText = function (ctx, src, box, style, pxPerMM) {
    const base = { font: style.font || 'Roboto', size: +style.size || 9, color: style.color || '#111',
      bold: !!style.bold, italic: !!style.italic };
    const paras = CF.parseRich(src, base);
    const opt = { pxPerMM, k: 1, lh: +style.lh || 1.15, paraGap: +style.paraGap || 0, width: box.w };
    let lay = layout(ctx, paras, opt);
    let k = 1;
    if (style.fit && lay.height > box.h + 0.5) {
      const minK = Math.max(0.2, (+style.min || 4) / base.size);
      let lo = minK, hi = 1, best = null;
      for (let n = 0; n < 9; n++) {
        const mid = (lo + hi) / 2;
        const l = layout(ctx, paras, Object.assign({}, opt, { k: mid }));
        if (l.height <= box.h + 0.5) { best = { l, k: mid }; lo = mid; } else hi = mid;
      }
      if (best) { lay = best.l; k = best.k; }
      else { k = minK; lay = layout(ctx, paras, Object.assign({}, opt, { k })); }
    }
    let y = box.y;
    if (style.valign === 'middle') y += (box.h - lay.height) / 2;
    else if (style.valign === 'bottom') y += box.h - lay.height;
    // text effects: style.effect = shadow | outline | glow, effectColor (hex), effectSize (mm)
    const fx = style.effect && style.effect !== 'none' ? style.effect : null;
    if (fx) {
      const m = ctx.getTransform ? ctx.getTransform() : { a: 1 };
      const sz = Math.max(0, style.effectSize == null ? (fx === 'outline' ? 0.3 : fx === 'glow' ? 0.9 : 0.5) : +style.effectSize) * pxPerMM;
      const col = style.effectColor || (fx === 'outline' ? '#ffffff' : fx === 'glow' ? '#ffffff' : '#000000');
      ctx.save();
      if (fx === 'outline') {
        drawLines(ctx, lay, box.x, y, box.w, style.align || 'left', { w: sz * 2, color: col });
        ctx.restore();
        drawLines(ctx, lay, box.x, y, box.w, style.align || 'left');
      } else {
        ctx.shadowColor = hexA(col, fx === 'glow' ? 0.95 : 0.8);
        ctx.shadowBlur = sz * (m.a || 1) * (fx === 'glow' ? 1.6 : 1.4);
        ctx.shadowOffsetX = fx === 'glow' ? 0 : sz * 0.35 * (m.a || 1);
        ctx.shadowOffsetY = fx === 'glow' ? 0 : sz * 0.55 * (m.a || 1);
        drawLines(ctx, lay, box.x, y, box.w, style.align || 'left');
        if (fx === 'glow') drawLines(ctx, lay, box.x, y, box.w, style.align || 'left');
        ctx.restore();
      }
    } else drawLines(ctx, lay, box.x, y, box.w, style.align || 'left');
    return { overflow: lay.height > box.h + 0.5, k, height: lay.height };
  };

  /* --------------------------------------------------------------- images */
  // ref: {asset: id} (stored by the platform) or {id, data: dataURL}.
  const imgCache = new Map();
  let imgListener = null;
  CF.onImageLoaded = (fn) => (imgListener = fn);
  CF.refKey = (ref) => (ref ? (ref.asset ? 'a:' + ref.asset : ref.local ? 'l:' + ref.local : ref.url ? 'u:' + ref.url : ref.id ? 'd:' + ref.id : ref.data ? 'd:' + ref.data.length + ref.data.slice(-40) : '') : '');
  // Where the bytes of a picture or font live: an uploaded asset, a file next to the page,
  // this browser's own storage (set by the app as CF.localBlob), or inline data.
  CF.localBlob = null;
  CF.refBlob = async function (ref) {
    if (!ref) throw new Error('no reference');
    if (ref.local) {
      const b = CF.localBlob && await CF.localBlob(ref.local);
      if (!b) throw new Error('missing');
      return b;
    }
    const url = ref.asset ? '/_blob/' + encodeURIComponent(ref.asset) : ref.url || ref.data;
    if (!url) throw new Error('no address');
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    return res.blob();
  };
  CF.getImage = function (ref) {
    const key = CF.refKey(ref);
    if (!key) return null;
    const hit = imgCache.get(key);
    if (hit) return hit.status === 'ok' ? hit : null;
    const rec = { status: 'loading' };
    imgCache.set(key, rec);
    const done = (el, w, h, vector) => { Object.assign(rec, { status: 'ok', el, width: w, height: h, vector: !!vector }); if (imgListener) imgListener(); };
    const fail = () => { rec.status = 'error'; };
    const fromUrl = (url, vector) => {
      const im = new Image();
      im.onload = () => {
        const w = im.naturalWidth || 512, h = im.naturalHeight || 512;
        done(im, w, h, vector);
      };
      im.onerror = fail;
      im.src = url;
    };
    const isSvg = (type, head) => /svg/i.test(type || '') || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head || '');
    // An SVG with no width/height of its own is drawn at 300×150 and squashed: give it a size from its viewBox.
    const svgUrl = (text) => {
      try {
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        const el = doc.documentElement;
        if (el && el.nodeName.toLowerCase() === 'svg' && !doc.querySelector('parsererror')) {
          const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
          const hasW = /^\d/.test(el.getAttribute('width') || ''), hasH = /^\d/.test(el.getAttribute('height') || '');
          const pct = /%/.test((el.getAttribute('width') || '') + (el.getAttribute('height') || ''));
          if (vb.length === 4 && vb[2] > 0 && vb[3] > 0 && (!hasW || !hasH || pct)) {
            const k = 512 / Math.max(vb[2], vb[3]);
            el.setAttribute('width', String(Math.round(vb[2] * k)));
            el.setAttribute('height', String(Math.round(vb[3] * k)));
            if (!el.getAttribute('preserveAspectRatio')) el.setAttribute('preserveAspectRatio', 'xMidYMid meet');
          }
          text = new XMLSerializer().serializeToString(doc);
        }
      } catch (_) { /* use it as it is */ }
      return URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    };
    // fetching the bytes ourselves keeps exported canvases untainted
    CF.refBlob(ref).then(async (b) => {
      const head = await b.slice(0, 512).text().catch(() => '');
      if (isSvg(b.type, head)) { fromUrl(svgUrl(await b.text()), true); return; }
      try {
        if (!window.createImageBitmap) throw new Error('no bitmap');
        const bmp = await createImageBitmap(b);
        done(bmp, bmp.width, bmp.height);
      } catch (_) { fromUrl(URL.createObjectURL(b)); }
    }).catch(() => {
      if (ref.asset) fromUrl('/_blob/' + encodeURIComponent(ref.asset));
      else if (ref.url || ref.data) fromUrl(ref.url || ref.data, /svg/i.test(ref.url || ref.data.slice(0, 30)));
      else fail();
    });
    return null;
  };
  CF.imageStatus = (ref) => { const h = imgCache.get(CF.refKey(ref)); return h ? h.status : 'none'; };
  // Resolves once every image a card needs has settled, for exports.
  CF.whenImagesReady = function (refs, timeout = 8000) {
    refs.forEach((r) => CF.getImage(r));
    const start = Date.now();
    return new Promise((res) => {
      const tick = () => {
        const busy = refs.some((r) => CF.imageStatus(r) === 'loading');
        if (!busy || Date.now() - start > timeout) res();
        else setTimeout(tick, 60);
      };
      tick();
    });
  };

  /* ---------------------------------------------------------------- shapes */
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  CF.roundRect = roundRect;
  function shapePath(ctx, r, x, y, w, h, s) {
    ctx.beginPath();
    if (r.shape === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.1, w / 2), Math.max(0.1, h / 2), 0, 0, Math.PI * 2);
    else if (r.shape === 'round') roundRect(ctx, x, y, w, h, (+r.radius || 0) * s);
    else ctx.rect(x, y, w, h);
  }
  function hexA(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m || a >= 1) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }

  /* ------------------------------------------------------------ the card */
  // Layouts: one template, several looks. A layout stores only what differs from the base
  // template: per box (position, shape, colours, text style, fixed text or image, hidden) and the
  // card background. Fields, keys and the set of boxes always come from the base.
  CF.applyLayout = function (t, layoutId) {
    const L = layoutId && t && (t.layouts || []).find((l) => l.id === layoutId);
    if (!L) return t;
    const out = JSON.parse(JSON.stringify(t));
    if (L.tpl) Object.assign(out, L.tpl);
    for (const r of out.regions) {
      const o = L.regions && L.regions[r.id];
      if (!o) continue;
      for (const [k, v] of Object.entries(o)) {
        if ((k === 'text' || k === 'image') && v && typeof v === 'object') r[k] = Object.assign({}, r[k], v);
        else r[k] = v;
      }
    }
    return out;
  };
  CF.isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) ||
    (typeof v === 'object' && !v.asset && !v.data && !v.local && !v.url);

  // What a region shows on a given card (values = the card's field values).
  CF.regionValue = function (r, values, design) {
    if (r.kind === 'shape') return null;
    if (r.kind === 'image') {
      const v = r.source === 'fixed' ? r.image && r.image.ref : values && values[r.key];
      if (!CF.isEmpty(v)) return v;
      return r.source === 'field' && r.image && r.image.ref ? r.image.ref : null;
    }
    let v = r.source === 'fixed' ? r.text.content : values && values[r.key];
    if (CF.isEmpty(v) && r.source === 'field') v = r.text.def || (design ? r.text.sample : '');
    if (typeof v === 'string' && values) v = v.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_, k) => (values[k] != null && typeof values[k] === 'string' ? values[k] : ''));
    return v || '';
  };

  // Draws a whole card. opts: {pxPerMM, design, values}. Returns per-region info.
  CF.renderCard = function (ctx, tpl, opts) {
    const s = opts.pxPerMM;
    const W = tpl.w * s, H = tpl.h * s;
    const info = {};
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, 0, 0, W, H, (+tpl.radius || 0) * s);
    ctx.clip();
    ctx.fillStyle = tpl.bg || '#fff';
    ctx.fillRect(0, 0, W, H);
    for (const r of tpl.regions) {
      if (r.hidden) continue;
      const val = CF.regionValue(r, opts.values, opts.design);
      const empty = r.kind !== 'shape' && CF.isEmpty(val);
      if (r.hideEmpty && empty && !(opts.design && r.source === 'field')) continue;
      const x = r.x * s, y = r.y * s, w = r.w * s, h = r.h * s;
      const im = r.kind === 'image' && val ? CF.getImage(val) : null;
      const fx = boxEffects(r);
      // per-card extras stored with the card's values: a tint and a picture position for this box
      const vals = opts.values || {};
      const ex = r.kind === 'image' ? { s, tint: r.tintable ? vals['@tint:' + r.key] : null, pos: r.movable ? vals['@pos:' + r.key] : null, mode: r.tintMode } : null;
      if (fx) {
        // fill, border, frosted backdrop (and an image box's picture) on one layer, faded together
        drawBoxLayer(ctx, r, x, y, w, h, s, fx, im ? (g) => drawPicture(g, r, im, x, y, w, h, ex) : null);
        ctx.save();
        shapePath(ctx, r, x, y, w, h, s);
        ctx.clip();
        if (r.kind === 'image' && !im && (opts.design || opts.placeholders)) drawPlaceholder(ctx, x, y, w, h, r.label || 'Image', s);
        if (r.kind === 'text' && val) info[r.id] = drawBoxText(ctx, r, val, x, y, w, h, s);
        ctx.restore();
        continue;
      }
      ctx.save();
      shapePath(ctx, r, x, y, w, h, s);
      if (r.fill) { ctx.fillStyle = hexA(r.fill, r.fillA == null ? 1 : +r.fillA); ctx.fill(); }
      ctx.save();
      ctx.clip();
      if (r.kind === 'image') {
        if (im) drawPicture(ctx, r, im, x, y, w, h, ex);
        else if (opts.design || opts.placeholders) drawPlaceholder(ctx, x, y, w, h, r.label || 'Image', s);
      } else if (r.kind === 'text' && val) {
        info[r.id] = drawBoxText(ctx, r, val, x, y, w, h, s);
      }
      ctx.restore();
      strokeBox(ctx, r, x, y, w, h, s);
      ctx.restore();
    }
    ctx.restore();
    return info;
  };

  // ex (optional): { s: px per mm, pos: {x, y, s} card's own offset (mm) and zoom, tint: {color, amount}, mode: blend }
  function drawPicture(g, r, im, x, y, w, h, ex) {
    const fit = (r.image && r.image.fit) || 'cover';
    let dw = w, dh = h;
    if (fit !== 'stretch') {
      const sc = fit === 'cover' ? Math.max(w / im.width, h / im.height) : Math.min(w / im.width, h / im.height);
      dw = im.width * sc; dh = im.height * sc;
    }
    const pos = ex && ex.pos;
    const zoom = pos && +pos.s > 0 ? +pos.s : 1;
    dw *= zoom; dh *= zoom;
    // where the picture sits when it doesn't fill the box exactly (or which part shows when it overflows)
    const ax = { left: 0, center: 0.5, right: 1 }[(r.image && r.image.align) || 'center'] ?? 0.5;
    const ay = { top: 0, middle: 0.5, bottom: 1 }[(r.image && r.image.valign) || 'middle'] ?? 0.5;
    const u = (ex && ex.s) || 1;
    const dx = x + (w - dw) * ax + (pos ? (+pos.x || 0) * u : 0);
    const dy = y + (h - dh) * ay + (pos ? (+pos.y || 0) * u : 0);
    const tint = ex && ex.tint;
    if (!tint || !tint.color || !(+tint.amount > 0)) { drawImageHQ(g, im, dx, dy, dw, dh); return; }
    // tinted: picture on its own layer, colour blended over it, then trimmed back to the picture's own shape
    const m = g.getTransform ? g.getTransform() : { a: 1, d: 1, e: 0, f: 0 };
    const X0 = Math.floor(m.a * x + m.e), Y0 = Math.floor(m.d * y + m.f);
    const W = Math.max(1, Math.ceil(m.a * (x + w) + m.e) - X0), H = Math.max(1, Math.ceil(m.d * (y + h) + m.f) - Y0);
    const oc = document.createElement('canvas'); oc.width = W; oc.height = H;
    const o = oc.getContext('2d');
    o.setTransform(m.a, 0, 0, m.d, m.e - X0, m.f - Y0);
    drawImageHQ(o, im, dx, dy, dw, dh);
    o.globalCompositeOperation = ({ color: 'color', soft: 'soft-light', overlay: 'overlay', multiply: 'multiply', screen: 'screen' })[ex.mode || 'soft'] || 'soft-light';
    o.globalAlpha = Math.min(1, Math.max(0, +tint.amount));
    o.fillStyle = tint.color;
    o.fillRect(x - 1, y - 1, w + 2, h + 2);
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'destination-in';
    drawImageHQ(o, im, dx, dy, dw, dh);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(oc, X0, Y0);
    g.restore();
  }
  function drawBoxText(ctx, r, val, x, y, w, h, s) {
    const t = r.text, pad = (+t.pad || 0) * s;
    return CF.drawText(ctx, val, { x: x + pad, y: y + pad, w: Math.max(1, w - 2 * pad), h: Math.max(1, h - 2 * pad) }, t, s);
  }
  function strokeBox(g, r, x, y, w, h, s) {
    if (!r.stroke || !(+r.strokeW > 0)) return;
    g.lineWidth = +r.strokeW * s;
    g.strokeStyle = r.stroke;
    // keep the line inside the box, the way print layouts expect
    const inset = (+r.strokeW * s) / 2;
    const rr = Object.assign({}, r, { radius: Math.max(0, (+r.radius || 0) - +r.strokeW / 2) });
    shapePath(g, rr, x + inset, y + inset, Math.max(0.1, w - 2 * inset), Math.max(0.1, h - 2 * inset), s);
    g.stroke();
  }

  /* -------------------------------------------- fades and frosted glass */
  // r.fade = { type, to, start, end }: type is none | down | up | right | left | vband | hband | radial.
  // The box is fully opaque until `start` (0-1 along the fade), then eases to opacity `to` by `end`.
  // r.blur: frosted glass, in mm, blurring whatever is already drawn behind the box.
  CF.FADES = ['none', 'down', 'up', 'right', 'left', 'vband', 'hband', 'radial'];
  function boxEffects(r) {
    const f = r.fade && r.fade.type && r.fade.type !== 'none' ? r.fade : null;
    const blur = Math.max(0, +r.blur || 0);
    if (!f && !blur) return null;
    return { fade: f, blur };
  }
  CF.fadeAlpha = function (f, u) {
    const to = Math.min(1, Math.max(0, f.to == null ? 0 : +f.to));
    const a = f.start == null ? 0 : +f.start, b = f.end == null ? 1 : +f.end;
    if (u <= a) return 1;
    if (u >= b || b <= a) return to;
    const t = (u - a) / (b - a), e = t * t * (3 - 2 * t);
    return 1 + (to - 1) * e;
  };
  function paintMask(g, f, x, y, w, h) {
    const N = 32, stops = (grad, at) => { for (let i = 0; i <= N; i++) grad.addColorStop(i / N, `rgba(0,0,0,${CF.fadeAlpha(f, at(i / N)).toFixed(4)})`); };
    if (f.type === 'radial') {
      g.save();
      g.translate(x + w / 2, y + h / 2);
      g.scale(w / 2, h / 2);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
      stops(grad, (p) => p);
      g.fillStyle = grad;
      g.fillRect(-1.01, -1.01, 2.02, 2.02);
      g.restore();
      return;
    }
    const v = f.type === 'down' || f.type === 'up' || f.type === 'vband';
    const grad = v ? g.createLinearGradient(0, y, 0, y + h) : g.createLinearGradient(x, 0, x + w, 0);
    const at = f.type === 'up' || f.type === 'left' ? (p) => 1 - p : f.type === 'vband' || f.type === 'hband' ? (p) => Math.abs(2 * p - 1) : (p) => p;
    stops(grad, at);
    g.fillStyle = grad;
    g.fillRect(x - 1, y - 1, w + 2, h + 2);
  }
  let filterOK = null;
  function canvasFilterWorks() {
    if (filterOK !== null) return filterOK;
    try {
      const a = document.createElement('canvas'); a.width = a.height = 9;
      const ac = a.getContext('2d'); ac.fillStyle = '#000'; ac.fillRect(4, 4, 1, 1);
      const b = document.createElement('canvas'); b.width = b.height = 9;
      const bc = b.getContext('2d'); bc.filter = 'blur(2px)'; bc.drawImage(a, 0, 0);
      filterOK = bc.getImageData(1, 4, 1, 1).data[3] > 0;
    } catch (_) { filterOK = false; }
    return filterOK;
  }
  function blurCopy(g, src, sx, sy, W, H, rad) {
    const m = Math.ceil(rad * 2);
    if (canvasFilterWorks()) {
      g.filter = `blur(${rad}px)`;
      g.drawImage(src, sx - m, sy - m, W + 2 * m, H + 2 * m, -m, -m, W + 2 * m, H + 2 * m);
      g.filter = 'none';
      return;
    }
    // browsers without canvas filters: shrink, then enlarge smoothly
    const k = Math.max(1, rad / 1.5), tw = Math.max(1, Math.round((W + 2 * m) / k)), th = Math.max(1, Math.round((H + 2 * m) / k));
    const t = document.createElement('canvas'); t.width = tw; t.height = th;
    const tc = t.getContext('2d'); tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
    tc.drawImage(src, sx - m, sy - m, W + 2 * m, H + 2 * m, 0, 0, tw, th);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(t, 0, 0, tw, th, -m, -m, W + 2 * m, H + 2 * m);
  }
  function drawBoxLayer(ctx, r, x, y, w, h, s, fx, paintContent) {
    const hasFill = !!r.fill, hasStroke = !!(r.stroke && +r.strokeW > 0);
    if (!hasFill && !hasStroke && !fx.blur && !paintContent) return;
    const m = ctx.getTransform ? ctx.getTransform() : { a: 1, d: 1, e: 0, f: 0 };
    const dx0 = Math.floor(m.a * x + m.e), dy0 = Math.floor(m.d * y + m.f);
    const W = Math.max(1, Math.ceil(m.a * (x + w) + m.e) - dx0), H = Math.max(1, Math.ceil(m.d * (y + h) + m.f) - dy0);
    const oc = document.createElement('canvas'); oc.width = W; oc.height = H;
    const g = oc.getContext('2d');
    const user = () => g.setTransform(m.a, 0, 0, m.d, m.e - dx0, m.f - dy0);
    if (fx.blur) {
      user(); g.save(); shapePath(g, r, x, y, w, h, s); g.clip();
      g.setTransform(1, 0, 0, 1, 0, 0);
      blurCopy(g, ctx.canvas, dx0, dy0, W, H, fx.blur * s * m.a);
      g.restore();
    }
    user();
    g.save();
    shapePath(g, r, x, y, w, h, s);
    if (hasFill) { g.fillStyle = hexA(r.fill, r.fillA == null ? 1 : +r.fillA); g.fill(); }
    if (paintContent) { g.clip(); paintContent(g); }
    g.restore();
    strokeBox(g, r, x, y, w, h, s);
    if (fx.fade) { g.globalCompositeOperation = 'destination-in'; paintMask(g, fx.fade, x, y, w, h); g.globalCompositeOperation = 'source-over'; }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(oc, dx0, dy0);
    ctx.restore();
  }

  function drawPlaceholder(ctx, x, y, w, h, label, s) {
    ctx.save();
    ctx.fillStyle = 'rgba(120,120,130,.12)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(120,120,130,.28)';
    ctx.lineWidth = Math.max(1, s * 0.15);
    ctx.beginPath();
    const step = 3 * s;
    for (let d = -h; d < w; d += step) { ctx.moveTo(x + d, y + h); ctx.lineTo(x + d + h, y); }
    ctx.stroke();
    const fs = Math.min(h * 0.18, w * 0.12, 4.5 * s);
    ctx.font = `600 ${fs}px Inter, Arial, sans-serif`;
    ctx.fillStyle = 'rgba(80,80,90,.75)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2);
    ctx.restore();
  }

  // Every image a card needs (for waiting before export).
  CF.cardImageRefs = function (tpl, values) {
    const refs = [];
    for (const r of tpl.regions) {
      if (r.kind === 'image') { const v = CF.regionValue(r, values, false); if (v && !CF.isEmpty(v)) refs.push(v); }
      if (r.kind === 'text') {
        const t = String(CF.regionValue(r, values, false) || '');
        for (const m of t.matchAll(/\{([A-Za-z0-9+\-/.~]{1,16})\}/g)) {
          const d = CF.symbols.get(m[1].toLowerCase());
          if (d && d.kind === 'image' && d.ref) refs.push(d.ref);
        }
      }
    }
    return refs;
  };

  // Render a card to a new canvas at a given dpi.
  // Two-colour cards: the card drawn with layout A, then again with layout B, and B faded in
  // from left to right across the middle of the card, the way multicolour cards blend.
  // Whatever both layouts share (text, art) lines up exactly, so only the differences blend.
  CF.BLEND = { from: 0.28, to: 0.72 };
  CF.renderBlend = function (ctx, base, layA, layB, opts) {
    const ta = CF.applyLayout(base, layA);
    if (!layB || layB === layA || !(base.layouts || []).some((l) => l.id === layB)) return CF.renderCard(ctx, ta, opts);
    const info = CF.renderCard(ctx, ta, opts);
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const m = ctx.getTransform ? ctx.getTransform() : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    const oc = document.createElement('canvas'); oc.width = W; oc.height = H;
    const o = oc.getContext('2d');
    o.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    CF.renderCard(o, CF.applyLayout(base, layB), opts);
    o.setTransform(1, 0, 0, 1, 0, 0);
    const x0 = m.e, span = base.w * opts.pxPerMM * m.a;
    const bl = Object.assign({}, CF.BLEND, base.blend || {});
    const g = o.createLinearGradient(x0 + span * bl.from, 0, x0 + span * Math.max(bl.to, bl.from + 0.01), 0);
    for (let i = 0; i <= 16; i++) { const t = i / 16; g.addColorStop(t, `rgba(0,0,0,${(t * t * (3 - 2 * t)).toFixed(4)})`); }
    o.globalCompositeOperation = 'destination-in';
    o.fillStyle = g; o.fillRect(0, 0, W, H);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(oc, 0, 0); ctx.restore();
    return info;
  };
  CF.cardCanvas = function (tpl, values, dpi) {
    const ppm = dpi / 25.4;
    const c = document.createElement('canvas');
    c.width = Math.round(tpl.w * ppm);
    c.height = Math.round(tpl.h * ppm);
    CF.renderCard(c.getContext('2d'), tpl, { pxPerMM: ppm, values, design: false });
    return c;
  };
})();
