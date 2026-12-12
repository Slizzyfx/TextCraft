/*
 ============================================================================
  TextCraft  -  text toolkit for EffectCraft (ScriptUI panel)
 ============================================================================
  Install : EffectCraft > File > Scripts > Install ScriptUI Panel...  (pick this file)
            then open it from the bottom of the Window menu.
            (or File > Scripts > Run Script File... for a floating window)

  How it works (built on what EffectCraft documents as supported)
   - UI: only controls EffectCraft lists: panel, group, button, statictext,
     edittext, checkbox, slider, dropdownlist, listbox. Fixed sizes, no overlap.
   - Animation: text is split into separate Character / Word / Line layers and
     each one is driven by layer-transform expressions (Position, Scale,
     Rotation, Opacity).  Nothing depends on text-animator expression selectors.
   - 3D: every unit becomes a real Classic-3D layer (Rotate X/Y/Z, Position Z)
     so depth, rotation and camera perspective come from EffectCraft's own 3D
     renderer.  Cameras, lights, extrusion and materials use the layer options.
   - Every scene change is inside app.beginUndoGroup() / app.endUndoGroup().
   - Re-applying a preset replaces the previous TextCraft setup on that text.
 ============================================================================
*/
(function TextCraftMain(thisObj) {

    var TC = { NAME: "TextCraft", MARK: "// TextCraft", HELPER: "TC Helper", STORE: "TextCraft" };
    var EASE_KEYS = { "Linear": "linear", "Smooth": "smooth", "Expo Out": "expo", "Back / Overshoot": "back", "Bounce": "bounce", "Elastic": "elastic", "Spring": "spring" };
    var CH = { pos: "ADBE Position", scale: "ADBE Scale", rot: "ADBE Rotate Z", opa: "ADBE Opacity", rotX: "ADBE Rotate X", rotY: "ADBE Rotate Y", skew: "ADBE Skew" };
    var CL = "Math.max(0,Math.min(1,P))";
    var COL = { create: [0.25, 0.82, 1.0], d2: [1.0, 0.62, 0.2], d3: [0.76, 0.5, 1.0], pre: [0.4, 0.9, 0.55], dim: [0.62, 0.64, 0.7] };
    var REG = {};
    var win = null;

    /* ======================================================================
       1.  GENERIC HELPERS
       ====================================================================== */
    function msg(m) { alert(m, TC.NAME); }
    function trim(s) { return String(s).replace(/^\s+|\s+$/g, ""); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function rnd(v, d) { var m = Math.pow(10, d || 0); return Math.round(v * m) / m; }
    function nf(x) { x = Number(x); if (!isFinite(x)) x = 0; return String(Math.round(x * 100000) / 100000); }
    function startsWith(s, p) { return String(s).indexOf(p) === 0; }
    function copyObj(o) { var r = {}, k; for (k in o) { if (o.hasOwnProperty(k)) r[k] = o[k]; } return r; }
    function V(k) { return REG[k] ? REG[k].get() : undefined; }
    function rgba(c) { return [c[0], c[1], c[2], 1]; }

    /* ---- tiny JSON (ExtendScript has none) ---- */
    function jq(s) {
        return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t")
            .replace(/[\u0000-\u001f]/g, function (c) { return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4); }) + '"';
    }
    function jstr(v) {
        var t = typeof v, i, a, k;
        if (v === null || v === undefined) return "null";
        if (t === "number") return isFinite(v) ? String(v) : "null";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "string") return jq(v);
        if (v instanceof Array) { a = []; for (i = 0; i < v.length; i++) a.push(jstr(v[i])); return "[" + a.join(",") + "]"; }
        a = [];
        for (k in v) { if (v.hasOwnProperty(k)) a.push(jq(k) + ":" + jstr(v[k])); }
        return "{" + a.join(",") + "}";
    }
    function jparse(s) {
        var i = 0;
        function fail() { throw new Error("Invalid JSON near character " + i); }
        function ws() { while (i < s.length && /\s/.test(s.charAt(i))) i++; }
        function expect(c) { if (s.charAt(i) !== c) fail(); i++; }
        function str() {
            expect('"'); var r = "", c, e;
            while (i < s.length) {
                c = s.charAt(i++);
                if (c === '"') return r;
                if (c === "\\") {
                    e = s.charAt(i++);
                    if (e === "n") r += "\n"; else if (e === "r") r += "\r"; else if (e === "t") r += "\t";
                    else if (e === "u") { r += String.fromCharCode(parseInt(s.substr(i, 4), 16)); i += 4; }
                    else r += e;
                } else r += c;
            }
            fail();
        }
        function val() {
            ws(); var c = s.charAt(i), o, a, k, m;
            if (c === "{") {
                i++; o = {}; ws();
                if (s.charAt(i) === "}") { i++; return o; }
                while (true) { ws(); k = str(); ws(); expect(":"); o[k] = val(); ws(); if (s.charAt(i) === ",") { i++; continue; } expect("}"); return o; }
            }
            if (c === "[") {
                i++; a = []; ws();
                if (s.charAt(i) === "]") { i++; return a; }
                while (true) { a.push(val()); ws(); if (s.charAt(i) === ",") { i++; continue; } expect("]"); return a; }
            }
            if (c === '"') return str();
            if (s.substr(i, 4) === "true") { i += 4; return true; }
            if (s.substr(i, 5) === "false") { i += 5; return false; }
            if (s.substr(i, 4) === "null") { i += 4; return null; }
            m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(s.substr(i));
            if (!m) fail();
            i += m[0].length; return parseFloat(m[0]);
        }
        var out = val(); ws(); if (i < s.length) fail(); return out;
    }

    /* ---- composition / selection / undo ---- */
    function getComp(silent) {
        var c = null;
        try { c = app.project ? app.project.activeItem : null; } catch (e) { c = null; }
        if (!(c && c instanceof CompItem)) { if (!silent) msg("Open (or select) a composition first."); return null; }
        return c;
    }
    function selectedTextLayers(comp, silent) {
        var out = [], s = comp.selectedLayers, i;
        for (i = 0; i < s.length; i++) { if (s[i] instanceof TextLayer) out.push(s[i]); }
        if (!out.length && !silent) msg("Select at least one text layer first.");
        return out;
    }
    function selectedAVLayers(comp) {
        var out = [], s = comp.selectedLayers, i;
        for (i = 0; i < s.length; i++) { if (s[i] instanceof TextLayer || s[i] instanceof ShapeLayer || s[i] instanceof AVLayer) out.push(s[i]); }
        if (!out.length) msg("Select at least one layer first.");
        return out;
    }
    function selectOnly(comp, list) {
        var i;
        for (i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e) {} }
        for (i = 0; i < list.length; i++) { try { list[i].selected = true; } catch (e2) {} }
    }
    function run(label, needText, fn) {
        var comp = getComp(); if (!comp) return;
        var layers = [];
        if (needText) { layers = selectedTextLayers(comp); if (!layers.length) return; }
        app.beginUndoGroup(TC.NAME + ": " + label);
        try { fn(comp, layers); }
        catch (e) { msg(label + " failed:\n" + e.toString() + (e.line ? "\n(line " + e.line + ")" : "")); }
        finally { app.endUndoGroup(); }
        if (RUN_NOTE) { var rn = RUN_NOTE; RUN_NOTE = ""; msg(rn); }
        if (FONT_WARN) { var fw = FONT_WARN; FONT_WARN = ""; msg("The font \"" + fw + "\" was not found on this system, so a fallback may be used.\nInstall it, or pick another font."); }
    }

    /* ---- property helpers ---- */
    function xform(l) { return l.property("ADBE Transform Group"); }
    function textGroup(l) { return l.property("ADBE Text Properties"); }
    function srcProp(l) { return textGroup(l).property("ADBE Text Document"); }
    function getDoc(l) { return srcProp(l).value; }
    function setSrcExpr(l, expr) { srcProp(l).expression = expr; }
    function setOpt(l, group, prop, v) {
        try { var g = l.property(group); if (!g) return false; var p = g.property(prop); if (!p) return false; p.setValue(v); return true; } catch (e) { return false; }
    }
    function walkProps(g, fn) {
        var i, p;
        for (i = 1; i <= g.numProperties; i++) {
            try {
                p = g.property(i);
                if (p.propertyType === PropertyType.PROPERTY) fn(p); else walkProps(p, fn);
            } catch (e) {}
        }
    }
    function setTag(l, s) { try { l.comment = s; } catch (e) {} }
    function getTag(l) { try { return l.comment ? String(l.comment) : ""; } catch (e) { return ""; } }
    function findByTag(comp, tag) {
        var i; for (i = 1; i <= comp.numLayers; i++) { if (getTag(comp.layer(i)) === tag) return comp.layer(i); }
        return null;
    }
    function addEffect(l, names, label) {
        var fxp = l.property("ADBE Effect Parade"), i, f;
        for (i = 0; i < names.length; i++) {
            try { f = fxp.addProperty(names[i]); if (f) { f.name = "TextCraft " + label; return f; } } catch (e) {}
        }
        return null;
    }

    /* ======================================================================
       2.  TEXT STYLE
       ====================================================================== */
    // Exact PostScript names for fonts that don't follow the Family-Weight pattern
    var FONT_SPECIAL = {
        "Arial": { Regular: "ArialMT", Bold: "Arial-BoldMT" },
        "Arial Black": { Regular: "Arial-Black" },
        "Times New Roman": { Regular: "TimesNewRomanPSMT", Bold: "TimesNewRomanPS-BoldMT" },
        "Courier New": { Regular: "CourierNewPSMT", Bold: "CourierNewPS-BoldMT" },
        "Georgia": { Regular: "Georgia", Bold: "Georgia-Bold" },
        "Verdana": { Regular: "Verdana", Bold: "Verdana-Bold" },
        "Tahoma": { Regular: "Tahoma", Bold: "Tahoma-Bold" },
        "Trebuchet MS": { Regular: "TrebuchetMS", Bold: "TrebuchetMS-Bold" },
        "Segoe UI": { Regular: "SegoeUI", Light: "SegoeUI-Light", Medium: "SegoeUI-Semibold", Bold: "SegoeUI-Bold", Black: "SegoeUI-Black" },
        "Calibri": { Regular: "Calibri", Light: "Calibri-Light", Bold: "Calibri-Bold" },
        "Cambria": { Regular: "Cambria", Bold: "Cambria-Bold" },
        "Consolas": { Regular: "Consolas", Bold: "Consolas-Bold" },
        "Impact": { Regular: "Impact" },
        "Comic Sans MS": { Regular: "ComicSansMS", Bold: "ComicSansMS-Bold" },
        "Century Gothic": { Regular: "CenturyGothic", Bold: "CenturyGothic-Bold" },
        "Palatino Linotype": { Regular: "PalatinoLinotype-Roman", Bold: "PalatinoLinotype-Bold" },
        "Lucida Console": { Regular: "LucidaConsole" },
        "Garamond": { Regular: "Garamond", Bold: "Garamond-Bold" },
        "Franklin Gothic": { Regular: "FranklinGothic-Book", Medium: "FranklinGothic-Medium", Bold: "FranklinGothic-Demi" },
        "Bahnschrift": { Regular: "Bahnschrift" },
        "Candara": { Regular: "Candara", Bold: "Candara-Bold" },
        "Constantia": { Regular: "Constantia", Bold: "Constantia-Bold" },
        "Book Antiqua": { Regular: "BookAntiqua", Bold: "BookAntiqua-Bold" },
        "Bodoni MT": { Regular: "BodoniMT", Bold: "BodoniMT-Bold" },
        "Rockwell": { Regular: "Rockwell", Bold: "Rockwell-Bold" },
        "Helvetica": { Regular: "Helvetica", Light: "Helvetica-Light", Bold: "Helvetica-Bold" },
        "Helvetica Neue": { Regular: "HelveticaNeue", Light: "HelveticaNeue-Light", Medium: "HelveticaNeue-Medium", Bold: "HelveticaNeue-Bold" },
        "Futura": { Regular: "Futura-Medium", Medium: "Futura-Medium", Bold: "Futura-Bold" },
        "Gill Sans": { Regular: "GillSans", Light: "GillSans-Light", Bold: "GillSans-Bold" },
        "Avenir": { Regular: "Avenir-Book", Light: "Avenir-Light", Medium: "Avenir-Medium", Bold: "Avenir-Heavy", Black: "Avenir-Black" },
        "Optima": { Regular: "Optima-Regular", Bold: "Optima-Bold" },
        "Menlo": { Regular: "Menlo-Regular", Bold: "Menlo-Bold" },
        "Brush Script MT": { Regular: "BrushScriptMT" },
        "Segoe Script": { Regular: "SegoeScript", Bold: "SegoeScript-Bold" },
        "Chalkduster": { Regular: "Chalkduster" }
    };
    var FONT_CATS = [
        ["Sans", ["Arial", "Helvetica", "Helvetica Neue", "Verdana", "Tahoma", "Trebuchet MS", "Segoe UI", "Calibri", "Century Gothic", "Franklin Gothic", "Bahnschrift", "Candara", "Gill Sans", "Futura", "Avenir",
                  "Montserrat", "Poppins", "Roboto", "Open Sans", "Lato", "Raleway", "Inter", "Nunito", "Work Sans", "Rubik", "Quicksand", "Josefin Sans"]],
        ["Display", ["Impact", "Arial Black", "Anton", "Bebas Neue", "Oswald", "Teko", "Archivo Black", "Russo One", "Righteous", "Bangers", "Luckiest Guy", "Fredoka", "Orbitron", "Audiowide",
                     "Press Start 2P", "Black Ops One", "Bungee", "Monoton"]],
        ["Serif", ["Times New Roman", "Georgia", "Garamond", "Palatino Linotype", "Cambria", "Constantia", "Book Antiqua", "Bodoni MT", "Rockwell", "Playfair Display", "Merriweather", "Lora",
                   "Cormorant Garamond", "Cinzel", "Abril Fatface", "DM Serif Display", "Libre Baskerville"]],
        ["Mono", ["Courier New", "Consolas", "Lucida Console", "Menlo", "Roboto Mono", "Fira Code", "Space Mono", "JetBrains Mono", "Source Code Pro"]],
        ["Script", ["Lobster", "Pacifico", "Dancing Script", "Permanent Marker", "Satisfy", "Caveat", "Kaushan Script", "Great Vibes", "Brush Script MT", "Comic Sans MS", "Segoe Script", "Chalkduster"]]
    ];
    var FONT_WARN = "";
    function fontExists(ps) {
        try { if (app.fonts && app.fonts.getFontsByPostScriptName) return app.fonts.getFontsByPostScriptName(ps).length > 0; } catch (e) {}
        return null;
    }
    // Font name field: a family from the list ("Montserrat"), or "=ExactPostScriptName" to force one.
    function resolveFont(base, weight) {
        base = trim(base || "Arial");
        if (base.charAt(0) === "=") return { name: base.substr(1), found: fontExists(base.substr(1)), faux: false };
        var sp = FONT_SPECIAL[base], i, ex, c = [];
        if (sp) {
            var nm = sp[weight] || sp.Regular;
            return { name: nm, found: fontExists(nm), faux: (weight === "Bold" || weight === "Black") && !sp[weight] };
        }
        if (base.indexOf("-") >= 0) return { name: base, found: fontExists(base), faux: false };
        var fam = base.replace(/\s+/g, "");
        var map = { "Light": ["Light"], "Regular": ["Regular"], "Medium": ["Medium"], "Bold": ["Bold"], "Black": ["Black", "Heavy", "ExtraBold"] };
        var w = map[weight] || ["Regular"];
        for (i = 0; i < w.length; i++) {
            if (w[i] === "Regular") c.push(fam + "-Regular", fam, fam + "MT");
            else c.push(fam + "-" + w[i], fam + "-" + w[i] + "MT", fam + w[i]);
        }
        for (i = 0; i < c.length; i++) { ex = fontExists(c[i]); if (ex === true) return { name: c[i], found: true, faux: false }; }
        if (fontExists(c[0]) === null) return { name: c[0], found: null, faux: false };
        return { name: fam + "-Regular", found: false, faux: (weight === "Bold" || weight === "Black") };
    }

    function applyStyleToDoc(td, st) {
        var f = resolveFont(st.font, st.weight);
        try { td.font = f.name; } catch (e1) {}
        try { td.fontSize = st.size; } catch (e2) {}
        try { td.fauxBold = !!f.faux || ((f.found === false) && (st.weight === "Bold" || st.weight === "Black")); } catch (e3) {}
        if (f.found === false) FONT_WARN = f.name;
        try { td.tracking = st.tracking; } catch (e4) {}
        try { td.applyFill = true; td.fillColor = st.fill; } catch (e5) {}
        try {
            if (st.strokeW > 0) { td.applyStroke = true; td.strokeColor = st.stroke; td.strokeWidth = st.strokeW; }
            else td.applyStroke = false;
        } catch (e6) {}
        try {
            var J = { "Left": ParagraphJustification.LEFT_JUSTIFY, "Center": ParagraphJustification.CENTER_JUSTIFY, "Right": ParagraphJustification.RIGHT_JUSTIFY };
            td.justification = J[st.align];
        } catch (e7) {}
        try { if (st.leading > 0) { td.autoLeading = false; td.leading = st.leading; } else td.autoLeading = true; } catch (e8) {}
    }
    function getStyle() {
        return { font: V("st_font"), weight: V("st_weight"), size: V("st_size"), tracking: V("st_tracking"), leading: V("st_leading"),
                 align: V("st_align"), fill: V("st_fill"), stroke: V("st_stroke"), strokeW: V("st_strokeW") };
    }
    function styleLayer(l, st) { var sp = srcProp(l), td = sp.value; applyStyleToDoc(td, st); sp.setValue(td); }
    function lineHeightOf(td) {
        var lead = 0;
        try { if (td.autoLeading === false) lead = td.leading; } catch (e) {}
        return lead > 0 ? lead : td.fontSize * 1.2;
    }

    /* ---- geometry ---- */
    function layerToParent(l, q) {
        var tg = xform(l), a = tg.property("ADBE Anchor Point").value, p = tg.property("ADBE Position").value, s = tg.property("ADBE Scale").value, rot = 0;
        try { rot = tg.property("ADBE Rotate Z").value; } catch (e) {}
        var dx = (q[0] - a[0]) * s[0] / 100, dy = (q[1] - a[1]) * s[1] / 100, r = rot * Math.PI / 180;
        return [p[0] + dx * Math.cos(r) - dy * Math.sin(r), p[1] + dx * Math.sin(r) + dy * Math.cos(r)];
    }
    function centerAnchor(l) {
        var comp = l.containingComp, r = l.sourceRectAtTime(comp.time, false);
        var tg = xform(l), an = tg.property("ADBE Anchor Point"), po = tg.property("ADBE Position");
        if (an.numKeys > 0 || po.numKeys > 0 || po.expressionEnabled) return false;
        var c = [r.left + r.width / 2, r.top + r.height / 2], a0 = an.value, p0 = po.value;
        var sc = tg.property("ADBE Scale").value, rot = 0;
        try { rot = tg.property("ADBE Rotate Z").value; } catch (e) {}
        var dx = (c[0] - a0[0]) * sc[0] / 100, dy = (c[1] - a0[1]) * sc[1] / 100, rd = rot * Math.PI / 180;
        var nx = dx * Math.cos(rd) - dy * Math.sin(rd), ny = dx * Math.sin(rd) + dy * Math.cos(rd);
        an.setValue(a0.length === 3 ? [c[0], c[1], a0[2]] : c);
        po.setValue(p0.length === 3 ? [p0[0] + nx, p0[1] + ny, p0[2]] : [p0[0] + nx, p0[1] + ny]);
        return true;
    }
    function parentLocal(child, parent, pos) {
        child.parent = parent;
        if (parent.threeDLayer) { try { child.threeDLayer = true; } catch (e) {} }
        var tg = xform(child), is3 = child.threeDLayer;
        tg.property("ADBE Position").setValue(is3 ? [pos[0], pos[1], pos.length > 2 ? pos[2] : 0] : [pos[0], pos[1]]);
        tg.property("ADBE Scale").setValue(is3 ? [100, 100, 100] : [100, 100]);
        try { tg.property("ADBE Rotate Z").setValue(0); } catch (e2) {}
        if (is3) { try { tg.property("ADBE Rotate X").setValue(0); tg.property("ADBE Rotate Y").setValue(0); } catch (e3) {} }
    }
    function matchTimes(child, l) { try { child.inPoint = l.inPoint; child.outPoint = l.outPoint; } catch (e) {} }

    function createTextLayer(comp, str, st) {
        var l = comp.layers.addText(String(str).replace(/\r\n|\n/g, "\r"));
        try { l.startTime = comp.time; if (comp.time < comp.duration) l.outPoint = comp.duration; } catch (e) {}
        var sp = srcProp(l), td = sp.value; applyStyleToDoc(td, st); sp.setValue(td);
        l.name = trim(String(str).split(/\r|\n/)[0]).substr(0, 32) || "Text";
        centerAnchor(l);
        var po = xform(l).property("ADBE Position"), pv = po.value;
        po.setValue(pv.length === 3 ? [comp.width / 2, comp.height / 2, pv[2]] : [comp.width / 2, comp.height / 2]);
        return l;
    }

    /* ======================================================================
       3.  MEASURING + SPLITTING INTO UNIT LAYERS
       ====================================================================== */
    function Measurer(l) {
        this.comp = l.containingComp; this.t = this.comp.time;
        this.tmp = l.duplicate(); this.tmp.name = "TC temp measure";
        this.sp = srcProp(this.tmp);
        try { this.sp.expression = ""; } catch (e) {}
        this.td = this.sp.value;
        try { this.td.justification = ParagraphJustification.LEFT_JUSTIFY; } catch (e2) {}
        this.cache = {};
        this.bar = this.endX("|");
    }
    Measurer.prototype.endX = function (s) {
        this.td.text = s; this.sp.setValue(this.td);
        var r = this.tmp.sourceRectAtTime(this.t, false);
        return r.left + r.width;
    };
    Measurer.prototype.adv = function (s) {
        if (s === "") return 0;
        if (this.cache[s] === undefined) this.cache[s] = this.endX(s + "|") - this.bar;
        return this.cache[s];
    };
    Measurer.prototype.dispose = function () { try { this.tmp.remove(); } catch (e) {} };

    function measureSegments(l, mode) {
        var td0 = getDoc(l), lines = td0.text.split(/\r\n|\r|\n|\u0003/), lh = lineHeightOf(td0), just = td0.justification;
        var m = new Measurer(l), segs = [], li, line, lw, left, y, re, mt, pre, x0, x1, ci;
        try {
            for (li = 0; li < lines.length; li++) {
                line = lines[li]; lw = m.adv(line);
                left = 0;
                if (just == ParagraphJustification.CENTER_JUSTIFY) left = -lw / 2;
                else if (just == ParagraphJustification.RIGHT_JUSTIFY) left = -lw;
                y = li * lh;
                if (mode === "Line") { if (trim(line) !== "") segs.push({ text: line, x: left, y: y, w: lw, line: li }); continue; }
                if (mode === "Word") {
                    re = /\S+/g;
                    while ((mt = re.exec(line)) !== null) {
                        pre = line.substr(0, mt.index); x0 = m.adv(pre); x1 = m.adv(pre + mt[0]);
                        segs.push({ text: mt[0], x: left + x0, y: y, w: x1 - x0, line: li });
                    }
                } else {
                    for (ci = 0; ci < line.length; ci++) {
                        if (/\s/.test(line.charAt(ci))) continue;
                        pre = line.substr(0, ci); x0 = m.adv(pre); x1 = m.adv(pre + line.charAt(ci));
                        segs.push({ text: line.charAt(ci), x: left + x0, y: y, w: x1 - x0, line: li });
                    }
                }
            }
        } finally { m.dispose(); }
        return { segs: segs, lh: lh, fs: td0.fontSize };
    }

    // Group bookkeeping: source = disabled original, units = split layers, nul = parent of the units.
    function removeGroup(comp, gid) {
        var i, l, t, src = null;
        for (i = comp.numLayers; i >= 1; i--) {
            l = comp.layer(i); t = getTag(l);
            if (t === "TC:src:" + gid) src = l;
            else if (t === "TC:unit:" + gid || t === "TC:nul:" + gid || t === "TC:help:" + gid) { try { l.remove(); } catch (e) {} }
        }
        if (src) { try { src.enabled = true; setTag(src, ""); } catch (e2) {} }
        return src;
    }
    function clearTC(comp, l) {
        var n = 0, i, a;
        try {
            var an = textGroup(l).property("ADBE Text Animators");
            for (i = an.numProperties; i >= 1; i--) { a = an.property(i); if (startsWith(a.name, "TextCraft")) { a.remove(); n++; } }
        } catch (e) {}
        walkProps(l, function (p) { try { if (p.expression && startsWith(p.expression, TC.MARK)) { p.expression = ""; n++; } } catch (e2) {} });
        try { var mk = l.property("ADBE Mask Parade"); for (i = mk.numProperties; i >= 1; i--) { if (startsWith(mk.property(i).name, "TextCraft")) { mk.property(i).remove(); n++; } } } catch (e3) {}
        try { var fx = l.property("ADBE Effect Parade"); for (i = fx.numProperties; i >= 1; i--) { if (startsWith(fx.property(i).name, "TextCraft")) { fx.property(i).remove(); n++; } } } catch (e4) {}
        for (i = comp.numLayers; i >= 1; i--) {
            try { var h = comp.layer(i); if (h.parent && h.parent.index === l.index && startsWith(h.name, TC.HELPER)) { h.remove(); n++; } } catch (e5) {}
        }
        return n;
    }
    function groupIdOf(l) {
        var t = getTag(l), m = /^TC:(unit|nul|src|help):(.+)$/.exec(t);
        return m ? m[2] : null;
    }
    function buildUnits(comp, src, by, is3D) {
        var gid = String(new Date().getTime()) + String(Math.floor(Math.random() * 1000));
        var info = measureSegments(src, by), n = info.segs.length, i;
        if (!n) { msg("There is no text to split."); return null; }
        if (n > 150 && !confirm("This will create " + n + " layers. Continue?")) return null;
        setTag(src, "TC:src:" + gid);
        var r0 = src.sourceRectAtTime(comp.time, false);
        var center = layerToParent(src, [r0.left + r0.width / 2, r0.top + r0.height / 2]);
        var nul = comp.layers.addNull();
        nul.name = src.name + " [" + by + " Group]"; setTag(nul, "TC:nul:" + gid); matchTimes(nul, src);
        try { if (src.parent) nul.parent = src.parent; } catch (e) {}
        if (is3D) { try { nul.threeDLayer = true; } catch (e2) {} }
        var ntg = xform(nul);
        ntg.property("ADBE Anchor Point").setValue(is3D ? [50, 50, 0] : [50, 50]);
        ntg.property("ADBE Position").setValue(is3D ? [center[0], center[1], 0] : center);
        var units = [];
        for (i = 0; i < n; i++) {
            var sg = info.segs[i], d = src.duplicate();
            setTag(d, "TC:unit:" + gid); d.name = sg.text.substr(0, 24);
            var sp = srcProp(d), td = sp.value;
            td.text = sg.text;
            try { td.justification = ParagraphJustification.LEFT_JUSTIFY; } catch (e3) {}
            sp.setValue(td);
            if (is3D) { try { d.threeDLayer = true; } catch (e4) {} }
            d.parent = nul;
            var P = layerToParent(src, [sg.x, sg.y]), dt = xform(d), av = dt.property("ADBE Anchor Point");
            av.setValue(av.value.length === 3 ? [0, 0, 0] : [0, 0]);
            dt.property("ADBE Position").setValue(is3D ? [P[0] - center[0] + 50, P[1] - center[1] + 50, 0] : [P[0] - center[0] + 50, P[1] - center[1] + 50]);
            centerAnchor(d);                       // pivot in the middle so rotation / scale look right
            units.push({ l: d, idx: i, n: n, text: sg.text, line: sg.line });
        }
        src.enabled = false;
        return { gid: gid, src: src, units: units, nul: nul, rect: r0, fs: info.fs };
    }
    // returns { src, units[], nul, gid, rect, fs, whole }
    function prepareTarget(comp, layer, by, is3D) {
        var src = layer, gid = groupIdOf(layer);
        if (gid) { var s2 = findByTag(comp, "TC:src:" + gid); if (s2) src = s2; }
        gid = groupIdOf(src);
        if (gid) removeGroup(comp, gid);
        clearTC(comp, src);
        if (by === "Whole") {
            if (is3D) { try { src.threeDLayer = true; } catch (e) {} }
            var td = getDoc(src);
            return { gid: null, src: src, nul: null, whole: true, rect: src.sourceRectAtTime(comp.time, false), fs: td.fontSize,
                     units: [{ l: src, idx: 0, n: 1, text: td.text, line: 0 }] };
        }
        return buildUnits(comp, src, by, is3D);
    }
    // selected text layers (units resolve to their source). Creates new text when nothing usable is selected.
    function resolveTargets(comp) {
        var sel = comp.selectedLayers, out = [], seen = {}, i;
        for (i = 0; i < sel.length; i++) {
            var l = sel[i], g = groupIdOf(l), s = l;
            if (g) { s = findByTag(comp, "TC:src:" + g); if (!s) continue; }
            if (!(s instanceof TextLayer)) continue;
            var key = getTag(s) + "|" + s.name + "|" + s.index;
            if (!seen[key]) { seen[key] = 1; out.push(s); }
        }
        if (!out.length) {
            var str = V("tx_text") || "Your text here";
            out.push(createTextLayer(comp, str, getStyle()));
        }
        return out;
    }
    function ensureCamera(comp) {
        var i;
        for (i = 1; i <= comp.numLayers; i++) { if (comp.layer(i) instanceof CameraLayer) return false; }
        try { comp.layers.addCamera("TextCraft Camera", [comp.width / 2, comp.height / 2]); return true; } catch (e) { return false; }
    }

    /* ======================================================================
       4.  BACKGROUND BOX / FIND-REPLACE / CASE / COUNTER
       ====================================================================== */
    function addBox(comp, txt, o) {
        var r = txt.sourceRectAtTime(comp.time, false);
        var w = r.width + o.padX * 2, h = r.height + o.padY * 2;
        var box = comp.layers.addShape(); box.name = txt.name + " Box";
        var g = box.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); g.name = "Plate";
        var gc = g.property("ADBE Vectors Group");
        var rc = gc.addProperty("ADBE Vector Shape - Rect");
        rc.property("ADBE Vector Rect Size").setValue([w, h]);
        rc.property("ADBE Vector Rect Roundness").setValue(o.radius);
        gc.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color").setValue(rgba(o.color));
        box.property("ADBE Transform Group").property("ADBE Opacity").setValue(o.opacity);
        box.moveAfter(txt);
        matchTimes(box, txt);
        parentLocal(box, txt, [r.left + r.width / 2, r.top + r.height / 2]);
        if (o.live) {
            var fx = box.property("ADBE Effect Parade"), s1 = fx.addProperty("ADBE Slider Control"), s2 = fx.addProperty("ADBE Slider Control"), s3 = fx.addProperty("ADBE Slider Control");
            s1.name = "Padding X"; s1.property(1).setValue(o.padX);
            s2.name = "Padding Y"; s2.property(1).setValue(o.padY);
            s3.name = "Corner Radius"; s3.property(1).setValue(o.radius);
            rc.property("ADBE Vector Rect Size").expression =
                "var r=thisLayer.parent.sourceRectAtTime(time,false);\n[r.width+effect('Padding X')('Slider')*2,r.height+effect('Padding Y')('Slider')*2]";
            rc.property("ADBE Vector Rect Roundness").expression = "effect('Corner Radius')('Slider')";
            box.property("ADBE Transform Group").property("ADBE Position").expression =
                "var r=thisLayer.parent.sourceRectAtTime(time,false);\n[r.left+r.width/2,r.top+r.height/2" + (txt.threeDLayer ? ",0" : "") + "]";
        }
        return box;
    }
    function transformText(l, fn) {
        var sp = srcProp(l), td = sp.value, t = fn(td.text);
        if (t !== td.text) { td.text = t; sp.setValue(td); return true; }
        return false;
    }
    function titleCase(s) {
        return s.toLowerCase().replace(/(^|[\s\-\(\[\u0003\r\n"'])([a-z\u00e0-\u00ff])/g, function (m, p, c) { return p + c.toUpperCase(); });
    }
    function counterExpr(c) {
        var ez = EASE_KEYS[c.ease] || "linear";
        var e = [TC.MARK,
            "var S=" + nf(c.start) + ",E2=" + nf(c.end) + ",D=" + nf(Math.max(c.dur, 0.01)) + ",DEC=" + Math.round(c.dec) + ",EZ='" + ez + "',THOU=" + (c.thou ? 1 : 0) + ",PRE=" + jq(c.pre) + ",SUF=" + jq(c.suf) + ";",
            "function pad(n){return (n<10?'0':'')+n;}",
            "var x=Math.max(0,Math.min(1,(time-thisLayer.inPoint)/D));",
            "if(EZ=='smooth')x=x*x*(3-2*x);else if(EZ=='expo')x=(x>=1)?1:1-Math.pow(2,-10*x);",
            "var v=S+(E2-S)*x;"];
        if (c.mode === "Number") {
            e.push("var s=Math.abs(v).toFixed(DEC);",
                   "if(THOU){var p=s.split('.');p[0]=p[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g,',');s=p.join('.');}",
                   "PRE+(v<0?'-':'')+s+SUF");
        } else if (c.mode === "Timer (mm:ss)") {
            e.push("var sec=Math.max(0,Math.round(v));PRE+pad(Math.floor(sec/60))+':'+pad(sec%60)+SUF");
        } else {
            e.push("var sec=Math.max(0,Math.round(v));PRE+pad(Math.floor(sec/3600))+':'+pad(Math.floor(sec/60)%60)+':'+pad(sec%60)+SUF");
        }
        return e.join("\n");
    }

    /* ======================================================================
       5.  ANIMATION ENGINE  (per-unit layer expressions)
       ====================================================================== */
    // JS source that defines  P  (0 = start pose, 1 = settled)  for unit idx of n.
    function progressCode(o, idx, n) {
        var doIn = !!o.doIn, doOut = !!o.doOut, loop = !!o.loop;
        if (!doIn && !doOut && !loop) doIn = true;
        var ez = EASE_KEYS[o.ease] || "smooth", c = [];
        c.push("var REV=0;");
        c.push("var D=" + nf(Math.max(o.dur, 0.01)) + ",S=" + nf(Math.max(o.stag, 0)) + ",HOLD=" + nf(o.hold === undefined ? 0.5 : o.hold) + ",EZ='" + ez + "',SF=" + nf(o.sf || 2.4) + ",SD=" + nf(o.sd || 6) + ";");
        c.push("function E(x){if(x<=0)return 0;if(EZ=='spring'){var q=x*D;return 1-Math.exp(-SD*q)*Math.cos(SF*6.2832*q);}if(x>1)x=1;" +
               "if(EZ=='smooth')return x*x*(3-2*x);if(EZ=='expo')return x==1?1:1-Math.pow(2,-10*x);" +
               "if(EZ=='back'){var a=1.70158,b=a+1;return 1+b*Math.pow(x-1,3)+a*Math.pow(x-1,2);}" +
               "if(EZ=='bounce'){var n=7.5625,d=2.75;if(x<1/d)return n*x*x;if(x<2/d){x-=1.5/d;return n*x*x+0.75;}if(x<2.5/d){x-=2.25/d;return n*x*x+0.9375;}x-=2.625/d;return n*x*x+0.984375;}" +
               "if(EZ=='elastic'){if(x==1)return 1;return Math.pow(2,-10*x)*Math.sin((x*10-0.75)*2.0944)+1;}return x;}");
        c.push("var idx=" + idx + ",n=" + n + ";");
        c.push("var t=Math.max(0,time-thisLayer.inPoint),span=D+Math.max(0,n-1)*S,P;");
        if (loop) {
            c.push("var half=span+HOLD,cy=t%(2*half);P=cy<half?E((cy-idx*S)/D):1-E((cy-half-idx*S)/D);");
        } else {
            c.push("var Pin=E((t-idx*S)/D),Pout=1-E((time-(thisLayer.outPoint-span)-idx*S)/D);");
            c.push("P=" + ((doIn && doOut) ? "Math.min(Pin,Pout)" : (doIn ? "Pin" : "Pout")) + ";");
        }
        c.push("if(REV)P=1-P;");
        return c.join("\n");
    }
    function body(c, u, expr) { return TC.MARK + "\n" + progressCode(c.o, u.idx, u.n) + "\n" + expr; }
    function chanU(c, u, key, expr) { emitExpr(u.l, key, u.idx + ":" + key, body(c, u, expr)); }
    function chanSrc(c, expr) { emitExpr(c.src, "src", "src", expr); }
    function eachU(c, fn) { var i; for (i = 0; i < c.units.length; i++) fn(c.units[i], i); }
    function VEC(c, x, y, z) { return c.is3 ? "[" + x + "," + y + "," + (z === undefined ? "0" : z) + "]" : "[" + x + "," + y + "]"; }

    function typewriterExpr(o) {
        var doIn = !!o.doIn, doOut = !!o.doOut, loop = !!o.loop;
        if (!doIn && !doOut && !loop) doIn = true;
        return [TC.MARK,
            "var REV=0,S=" + nf(Math.max(o.stag, 0.01)) + ",HOLD=0.5,DOIN=" + (doIn ? 1 : 0) + ",DOUT=" + (doOut ? 1 : 0) + ",LOOP=" + (loop ? 1 : 0) + ";",
            "var full=value.toString(),n=full.length,t=Math.max(0,time-thisLayer.inPoint),c=n;",
            "var cin=Math.max(0,Math.min(n,Math.floor(t/S)));",
            "var cout=Math.max(0,Math.min(n,Math.floor(((thisLayer.outPoint-thisLayer.inPoint)-t)/S)));",
            "if(LOOP){var half=n*S+HOLD,cy=t%(2*half);c=cy<half?Math.max(0,Math.min(n,Math.floor(cy/S))):Math.max(0,n-Math.floor((cy-half)/S));}",
            "else{if(DOIN)c=Math.min(c,cin);if(DOUT)c=Math.min(c,cout);}",
            "if(REV)c=n-c;",
            "var cur=(Math.floor(time*2)%2==0)?'|':' ';",
            "full.substr(0,c)+cur"].join("\n");
    }
    function scrambleExpr(o) {
        var doIn = !!o.doIn, doOut = !!o.doOut, loop = !!o.loop;
        if (!doIn && !doOut && !loop) doIn = true;
        return [TC.MARK,
            "var REV=0,D=" + nf(Math.max(o.dur, 0.05)) + ",S=" + nf(Math.max(o.stag, 0.005)) + ",HOLD=0.6,DOIN=" + (doIn ? 1 : 0) + ",DOUT=" + (doOut ? 1 : 0) + ",LOOP=" + (loop ? 1 : 0) + ";",
            "var SET='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&@$*+=<>?/';",
            "var full=value.toString(),n=full.length,te=time-thisLayer.inPoint,tot=thisLayer.outPoint-thisLayer.inPoint,t=Math.max(0,te),res='';",
            "if(LOOP)t=t%(D+n*S+HOLD);",
            "for(var i=0;i<n;i++){var ch=full.charAt(i);",
            "if(ch==' '||ch=='\\r'||ch=='\\n'||ch=='\\u0003'){res+=ch;continue;}",
            "var st=2;",
            "if(REV){st=t<i*S?2:(t<i*S+D?1:0);}",
            "else{if((DOIN||LOOP)&&t<i*S+D)st=1;",
            "if(DOUT&&!LOOP){var ob=tot-(D+(n-1)*S)+i*S;if(te>=ob+D)st=0;else if(te>=ob)st=1;}}",
            "if(st==2)res+=ch;else if(st==1){seedRandom(i*37+Math.floor(time*20),true);res+=SET.charAt(Math.floor(random(SET.length)));}else res+=' ';}",
            "res"].join("\n");
    }

    /* ---- helper layers ---- */
    function helperRect(c, below, parent, name, size, fill, pos, anchorLeft) {
        var comp = c.comp, s = comp.layers.addShape(); s.name = TC.HELPER + " " + name;
        if (c.gid) setTag(s, "TC:help:" + c.gid);
        var g = s.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"), gc = g.property("ADBE Vectors Group");
        var rc = gc.addProperty("ADBE Vector Shape - Rect");
        rc.property("ADBE Vector Rect Size").setValue(size);
        if (anchorLeft) rc.property("ADBE Vector Rect Position").setValue([size[0] / 2, 0]);
        gc.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color").setValue(rgba(fill));
        s.moveAfter(below); matchTimes(s, c.src);
        parentLocal(s, parent, pos);
        return { layer: s, rect: rc };
    }
    function buildHighlight(c) {
        var fs = c.fs;
        eachU(c, function (u) { chanU(c, u, "opa", "value*" + CL); });
        eachU(c, function (u) {
            var r = u.l.sourceRectAtTime(c.comp.time, false), pad = fs * 0.14, w = r.width + pad * 2, h = r.height + pad * 1.2;
            var pos = xform(u.l).property("ADBE Position").value;
            var hb = helperRect(c, u.l, c.nul, "Box " + (u.idx + 1), [w, h], c.accent, [pos[0] - w / 2, pos[1]], true);
            hb.rect.property("ADBE Vector Rect Roundness").setValue(h * 0.2);
            xform(hb.layer).property("ADBE Scale").expression = body(c, u, "[100*" + CL + ",100]");
        });
    }
    function buildKaraoke(c) {
        var base = copyObj(c.o); if (base.stag < base.dur) base.stag = base.dur; c.o = base;
        eachU(c, function (u) {
            var d = u.l.duplicate(); d.name = TC.HELPER + " Fill " + (u.idx + 1); if (c.gid) setTag(d, "TC:help:" + c.gid);
            var sp = srcProp(d), td = sp.value; td.applyFill = true; td.fillColor = c.accent; sp.setValue(td);
            var fx = addEffect(d, ["ADBE Linear Wipe", "Linear Wipe"], "Karaoke Wipe");
            if (fx) {
                fx.property(1).expression = body(c, u, "100*(1-" + CL + ")");
                try { fx.property(2).setValue(270); } catch (e) {}
            }
            try { xform(u.l).property("ADBE Opacity").setValue(45); } catch (e2) {}
        });
    }
    function buildGlitch(c) {
        var l = c.src, cols = [[1, 0, 0], [0, 1, 1]], names = ["R", "C"], j, amp = c.fs * 0.18, u = c.units[0];
        for (j = 0; j < 2; j++) {
            var d = l.duplicate(); d.name = TC.HELPER + " Glitch " + names[j];
            var sp = srcProp(d), td = sp.value; td.applyFill = true; td.fillColor = cols[j]; sp.setValue(td);
            try { d.blendingMode = BlendingMode.ADD; } catch (e) {}
            parentLocal(d, l, xform(l).property("ADBE Anchor Point").value);
            var code = progressCode(c.o, 0, 1);
            xform(d).property("ADBE Position").expression = TC.MARK + "\n" + code + "\nvar A=1-" + CL + ";seedRandom(Math.floor(time*14)+" + (j * 7 + 3) + ",true);\n" +
                "var jt=[random(-1,1)*" + nf(amp) + "*A,random(-1,1)*" + nf(amp * 0.35) + "*A];\nvalue.length==3?value+[jt[0],jt[1],0]:value+jt";
            xform(d).property("ADBE Opacity").expression = TC.MARK + "\n" + code + "\nvar A=1-" + CL + ";seedRandom(Math.floor(time*20)+" + (j * 11 + 5) + ",true);\n100*A*(random()<0.75?1:0.3)";
        }
    }

    // like chanU, but each unit gets a random (seeded) slot in the stagger order
    function chanR(c, u, key, expr) {
        emitExpr(u.l, key, u.idx + ":" + key, TC.MARK + "\n" +
            progressCode(c.o, "(seedRandom(" + (u.idx * 13 + 7) + ",true),Math.floor(random()*" + u.n + "))", u.n) + "\n" + expr);
    }
    function buildRules(c, marker) {
        eachU(c, function (u) {
            var r = u.l.sourceRectAtTime(c.comp.time, false), pos = xform(u.l).property("ADBE Position").value;
            var w = r.width + c.fs * 0.1, h, y;
            if (marker) { h = Math.max(6, r.height * 0.5); y = pos[1] + r.height * 0.18; }
            else { h = Math.max(3, c.fs * 0.06); y = pos[1] + r.height / 2 + c.fs * 0.14; }
            var hb = helperRect(c, u.l, c.nul, (marker ? "Marker " : "Rule ") + (u.idx + 1), [w, h], c.accent, [pos[0] - w / 2, y], true);
            if (marker) hb.rect.property("ADBE Vector Rect Roundness").setValue(h * 0.3);
            xform(hb.layer).property("ADBE Scale").expression = body(c, u, "[100*" + CL + ",100]");
        });
    }

    /* ---- 2D PRESETS  (names / categories follow EffectCraft + After Effects' Animation Presets) ---- */
    var PRESETS_2D = [
        // EffectCraft's own text-animator preset names
        { name: "Typewriter", cat: "Text", by: "Whole", build: function (c) { chanSrc(c, typewriterExpr(c.o)); } },
        { name: "Fade Up Characters", cat: "Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, nf(c.fs * 0.9) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Bounce In Words", cat: "Text", by: "Word", ease: "Bounce", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 2.2) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Tracking In", cat: "Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, "(value[0]-50)*1.6*(1-P)", 0)); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Scramble", cat: "Text", by: "Whole", build: function (c) { chanSrc(c, scrambleExpr(c.o)); } },
        { name: "Blur In", cat: "Text", by: "Word", ease: "Smooth", build: function (c) {
            eachU(c, function (u) {
                var fx = addEffect(u.l, ["ADBE Gaussian Blur 2", "Gaussian Blur"], "Blur");
                if (fx) fx.property(1).expression = body(c, u, "Math.max(0,1-P)*" + nf(c.fs * 0.5));
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Jitter", cat: "Text", by: "Character", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "pos", "seedRandom(idx*13+Math.floor(time*16),true);value+" + VEC(c, "random(-1,1)*" + nf(c.fs * 0.05), "random(-1,1)*" + nf(c.fs * 0.05)));
                chanU(c, u, "rot", "seedRandom(idx*7+Math.floor(time*16),true);value+random(-3,3)");
            }); } },
        { name: "Drop In Lines", cat: "Text", by: "Line", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 2.5) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        // Animate In
        { name: "Pop Scale", cat: "Animate In", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "scale", "value*Math.max(0,P)"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*2))"); }); } },
        { name: "Slam & Shake", cat: "Animate In", by: "Word", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "scale", "value*(1+2.6*(1-" + CL + "))");
                chanU(c, u, "opa", "value*" + CL);
                chanU(c, u, "pos", "var tt=time-thisLayer.inPoint-(idx*S+D*0.35),k=tt>=0?Math.max(0,1-tt/0.5):0;seedRandom(Math.floor(time*30),true);value+" +
                    VEC(c, "random(-1,1)*k*" + nf(c.fs * 0.18), "random(-1,1)*k*" + nf(c.fs * 0.18)));
            }); } },
        { name: "Elastic Drop", cat: "Animate In", by: "Character", ease: "Elastic", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 3) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Directional Wipe", cat: "Animate In", by: "Line", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                var fx = addEffect(u.l, ["ADBE Linear Wipe", "Linear Wipe"], "Wipe");
                if (fx) { fx.property(1).expression = body(c, u, "100*(1-" + CL + ")"); try { fx.property(2).setValue(c.angle); } catch (e) {} }
            }); } },
        // Highlights & fills
        { name: "Word Highlight Box", cat: "Highlights", by: "Word", ease: "Expo Out", build: buildHighlight },
        { name: "Karaoke Fill", cat: "Highlights", by: "Word", ease: "Smooth", build: buildKaraoke },
        // Effects
        { name: "Neon Flicker", cat: "Effects", by: "Whole", ease: "Smooth", build: function (c) {
            var sp = srcProp(c.src), td = sp.value; td.applyFill = true; td.fillColor = c.accent; sp.setValue(td);
            chanU(c, c.units[0], "opa", "seedRandom(Math.floor(time*20),true);var on=random()<Math.pow(" + CL + ",0.6);value*(on?1:0.08)");
            var fx = addEffect(c.src, ["ADBE Glo2", "Glow"], "Glow");
            if (fx) { try { fx.property(2).setValue(40); fx.property(3).setValue(30); fx.property(4).setValue(1.5); } catch (e) {} }
        } },
        { name: "RGB Glitch Jitter", cat: "Effects", by: "Whole", ease: "Smooth", build: buildGlitch },
        { name: "Wave Bounce", cat: "Effects", by: "Character", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "var W=6.2832/D;value+" + VEC(c, 0, "-" + nf(c.fs * 0.5) + "*Math.abs(Math.sin((time-idx*S)*W*0.5))")); });
        } },
        { name: "Slide In", cat: "Animate In", by: "Word", ease: "Expo Out", build: function (c) {
            var d = nf(c.fs * 3);
            eachU(c, function (u) {
                chanU(c, u, "pos", "value+" + VEC(c, nf(c.dirv[0]) + "*" + d + "*(1-P)", nf(c.dirv[1]) + "*" + d + "*(1-P)"));
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Cascade Down", cat: "Animate In", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 4) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Zoom In Words", cat: "Animate In", by: "Word", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "scale", "value*(1+3*(1-" + CL + "))"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Rotate In Words", cat: "Animate In", by: "Word", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rot", "value-90*(1-P)"); chanU(c, u, "scale", "value*Math.max(0,P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Skew Slide", cat: "Animate In", by: "Line", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "skew", "value+35*(1-P)");
                chanU(c, u, "pos", "value+" + VEC(c, "-" + nf(c.fs * 3) + "*(1-P)", 0));
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Spin Reveal", cat: "Animate In", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rot", "value-180*(1-P)"); chanU(c, u, "scale", "value*Math.max(0,P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Rubber Stretch", cat: "Animate In", by: "Character", ease: "Elastic", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "scale", "[value[0]*(0.3+0.7*P),value[1]*(3.2-2.2*P)]"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Flip Characters", cat: "Animate In", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "scale", "[value[0]*(2*" + CL + "-1),value[1]]"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*3))"); }); } },
        { name: "Fade In Characters", cat: "Animate In", by: "Character", ease: "Smooth", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Random Fade", cat: "Animate In", by: "Character", ease: "Smooth", build: function (c) {
            eachU(c, function (u) { chanR(c, u, "opa", "value*" + CL); }); } },
        { name: "Scatter In", cat: "Animate In", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "pos", "seedRandom(idx*11+3,true);value+" + VEC(c, "random(-1,1)*" + nf(c.fs * 6) + "*(1-P)", "random(-1,1)*" + nf(c.fs * 4) + "*(1-P)"));
                chanU(c, u, "rot", "seedRandom(idx*5+1,true);value+random(-90,90)*(1-P)");
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Flash In", cat: "Animate In", by: "Character", ease: "Smooth", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "opa", "seedRandom(idx*19+Math.floor(time*24),true);value*(P>=1?1:(random()<P?1:0))"); }); } },
        { name: "Stamp Slam", cat: "Animate In", by: "Whole", ease: "Expo Out", build: function (c) {
            var u = c.units[0];
            chanU(c, u, "scale", "value*(1+3*(1-" + CL + "))");
            chanU(c, u, "rot", "value-8*(1-" + CL + ")");
            chanU(c, u, "opa", "value*" + CL);
            chanU(c, u, "pos", "var tt=time-thisLayer.inPoint-D*0.4,k=tt>=0?Math.max(0,1-tt/0.5):0;seedRandom(Math.floor(time*30),true);value+" +
                VEC(c, "random(-1,1)*k*" + nf(c.fs * 0.2), "random(-1,1)*k*" + nf(c.fs * 0.2))); } },
        { name: "Underline Draw", cat: "Highlights", by: "Line", ease: "Expo Out", build: function (c) { buildRules(c, false); } },
        { name: "Marker Sweep", cat: "Highlights", by: "Word", ease: "Expo Out", build: function (c) { buildRules(c, true); } },
        { name: "Glow Pulse", cat: "Effects", by: "Whole", build: function (c) {
            var fx = addEffect(c.src, ["ADBE Glo2", "Glow"], "Glow");
            if (fx) {
                try { fx.property(2).setValue(30); fx.property(3).setValue(35); } catch (e) {}
                fx.property(4).expression = body(c, c.units[0], "1.1+0.9*Math.sin(time*6.2832/Math.max(D,0.3))");
            } } },
        { name: "Earthquake", cat: "Effects", by: "Whole", build: function (c) {
            chanU(c, c.units[0], "pos", "seedRandom(Math.floor(time*30),true);value+" + VEC(c, "random(-1,1)*" + nf(c.fs * 0.08), "random(-1,1)*" + nf(c.fs * 0.08))); } },
        { name: "Broken Neon", cat: "Effects", by: "Character", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "opa", "seedRandom(idx*9+Math.floor(time*12),true);value*(random()<0.88?1:0.08)"); }); } },
        { name: "Float Drift", cat: "Effects", by: "Character", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "var a=idx*0.9;value+" + VEC(c, "Math.sin(time*1.7+a)*" + nf(c.fs * 0.06), "Math.cos(time*1.3+a)*" + nf(c.fs * 0.08))); }); } },
        { name: "Heartbeat", cat: "Effects", by: "Word", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "scale", "var k=1+0.12*Math.max(0,Math.sin((time-idx*S)*6.2832/Math.max(D,0.3)));value*k"); }); } }
    ];

    /* ---- 3D PRESETS (true Classic-3D layers: rotation X/Y/Z + Z position) ---- */
    var PRESETS_3D = [
        { name: "3D Flip In (X Axis)", cat: "3D Text", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotX", "value-90*(1-P)"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*2))"); }); } },
        { name: "3D Flip In (Y Axis)", cat: "3D Text", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotY", "value+90*(1-P)"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*2))"); }); } },
        { name: "Cinema Z Fly-Through", cat: "3D Text", by: "Word", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "-1200*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "3D Orbit Carousel", cat: "3D Text", by: "Character", ease: "Smooth", build: function (c) {
            var R = Math.max(c.fs * 1.5, c.rect.width / (2 * Math.PI)), per = Math.max(2.4, c.o.dur * 6);
            eachU(c, function (u) {
                var ph = "var R=" + nf(R) + ",phi=6.2832*idx/n+(time-thisLayer.inPoint)*6.2832/" + nf(per) + ";";
                chanU(c, u, "pos", ph + "[50+R*" + CL + "*Math.sin(phi),value[1],-R*" + CL + "*Math.cos(phi)]");
                chanU(c, u, "rotY", ph + "-phi*57.2958");
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Extrude & Pop", cat: "3D Text", by: "Whole", ease: "Back / Overshoot", build: function (c) {
            var u = c.units[0];
            chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "-220*(1-P)"));
            chanU(c, u, "scale", "value*(0.55+0.45*P)");
            var dp = c.src.property("ADBE Extrsn Options Group"), pd = dp ? dp.property("ADBE Extrusion Depth") : null;
            if (pd) pd.expression = body(c, u, nf(V("d3_depth")) + "*Math.max(0,P)");
        } },
        { name: "3D Tumble Bounce", cat: "3D Text", by: "Character", ease: "Bounce", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "rotX", "value+720*(1-P)");
                chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 2) + "*(1-P)"));
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Perspective Swing", cat: "3D Text", by: "Line", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotY", "value+75*(1-P)"); chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "300*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Spiral Vortex", cat: "3D Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "rot", "value+540*(1-P)"); chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "900*(1-P)"));
                chanU(c, u, "scale", "value*Math.max(0,P)"); chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Origami Fold-Out", cat: "3D Text", by: "Line", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "rotX", "value-95*(1-P)");
                chanU(c, u, "scale", "[value[0],value[1]*(0.3+0.7*Math.max(0,P)),value[2]]");
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Depth Cascade", cat: "3D Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "600*(1-P)")); chanU(c, u, "rotY", "value+25*(1-P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Rise & Rotate", cat: "3D Text", by: "Word", ease: "Smooth", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, nf(c.fs * 1.2) + "*(1-P)", "400*(1-P)")); chanU(c, u, "rotY", "value-45*(1-P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Wobble Twist (Loop)", cat: "3D Text", by: "Character", build: function (c) {
            eachU(c, function (u) {
                var ph = "var W2=6.2832/Math.max(D,0.2),ph=(time-idx*S)*W2;";
                chanU(c, u, "rotY", ph + "value+38*Math.sin(ph)");
                chanU(c, u, "pos", ph + "value+" + VEC(c, 0, 0, "120*(0.5+0.5*Math.sin(ph))"));
            }); } },
        { name: "Carousel Flip (Words)", cat: "3D Text", by: "Word", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotY", "value+180*(1-P)"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*2))"); }); } },
        { name: "3D Drop & Spin", cat: "3D Text", by: "Character", ease: "Bounce", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, "-" + nf(c.fs * 3) + "*(1-P)")); chanU(c, u, "rotY", "value+360*(1-P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Distance Fly-In", cat: "3D Text", by: "Word", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "pos", "value+" + VEC(c, 0, 0, "2500*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "3D Slot Roll", cat: "3D Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotX", "value+540*(1-P)"); chanU(c, u, "opa", "value*Math.max(0,Math.min(1,P*3))"); }); } },
        { name: "Helix Rise", cat: "3D Text", by: "Character", ease: "Smooth", build: function (c) {
            var RR = nf(c.fs * 2);
            eachU(c, function (u) {
                var ph = "var RR=" + RR + ",ph2=idx*0.7+(1-P)*6;";
                chanU(c, u, "pos", ph + "value+" + VEC(c, "RR*Math.sin(ph2)*(1-P)", "-" + nf(c.fs * 3) + "*(1-P)", "RR*(1-Math.cos(ph2))*(1-P)"));
                chanU(c, u, "rotY", ph + "value-ph2*57.2958*(1-P)");
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "3D Scatter Assemble", cat: "3D Text", by: "Character", ease: "Expo Out", build: function (c) {
            eachU(c, function (u) {
                chanU(c, u, "pos", "seedRandom(idx*11+3,true);value+" + VEC(c, "random(-1,1)*" + nf(c.fs * 6) + "*(1-P)", "random(-1,1)*" + nf(c.fs * 4) + "*(1-P)", "random(-1,1)*1500*(1-P)"));
                chanU(c, u, "rotX", "seedRandom(idx*5+1,true);value+random(-180,180)*(1-P)");
                chanU(c, u, "rotY", "seedRandom(idx*7+2,true);value+random(-180,180)*(1-P)");
                chanU(c, u, "opa", "value*" + CL);
            }); } },
        { name: "Billboard Tilt", cat: "3D Text", by: "Line", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotX", "value+70*(1-P)"); chanU(c, u, "pos", "value+" + VEC(c, 0, nf(c.fs * 0.5) + "*(1-P)")); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Barn Doors", cat: "3D Text", by: "Character", ease: "Back / Overshoot", build: function (c) {
            eachU(c, function (u) { chanU(c, u, "rotY", "value+(idx<n/2?-1:1)*90*(1-P)"); chanU(c, u, "opa", "value*" + CL); }); } },
        { name: "Turntable Spin (Loop)", cat: "3D Text", by: "Whole", build: function (c) {
            chanU(c, c.units[0], "rotY", "value+360*((time-thisLayer.inPoint)/Math.max(D*4,2))"); } },
        { name: "3D Pendulum (Loop)", cat: "3D Text", by: "Whole", build: function (c) {
            chanU(c, c.units[0], "rotY", "value+50*Math.sin((time-thisLayer.inPoint)*6.2832/Math.max(D*4,2))"); } },
        { name: "Hover Float (Loop)", cat: "3D Text", by: "Character", build: function (c) {
            eachU(c, function (u) {
                var ph = "var ph2=(time-idx*S)*6.2832/Math.max(D*2,1);";
                chanU(c, u, "pos", ph + "value+" + VEC(c, 0, "Math.sin(ph2)*" + nf(c.fs * 0.1), "Math.cos(ph2)*60"));
                chanU(c, u, "rotX", ph + "value+8*Math.sin(ph2)");
                chanU(c, u, "rotY", ph + "value+10*Math.cos(ph2)");
            }); } },
        { name: "Wave Ripple 3D (Loop)", cat: "3D Text", by: "Character", build: function (c) {
            eachU(c, function (u) {
                var ph = "var ph2=(time-idx*S)*6.2832/Math.max(D,0.3);";
                chanU(c, u, "pos", ph + "value+" + VEC(c, 0, 0, "80*Math.sin(ph2)"));
                chanU(c, u, "rotX", ph + "value+25*Math.sin(ph2)");
            }); } }
    ];
    function findPreset(list, name) { var i; for (i = 0; i < list.length; i++) { if (list[i].name === name) return list[i]; } return list[0]; }
    // Preset types: "motion" presets can be an Intro, an Outro or part of a Combo; "loop" presets run continuously.
    var LOOP_2D = ["Jitter", "Wave Bounce", "Glow Pulse", "Earthquake", "Broken Neon", "Float Drift", "Heartbeat"];
    var LOOP_3D = ["Turntable Spin (Loop)", "3D Pendulum (Loop)", "Hover Float (Loop)", "Wave Ripple 3D (Loop)", "Wobble Twist (Loop)"];
    function splitKinds(list, loopNames) {
        var out = { motion: [], loop: [], names: [] }, i, j, isLoop;
        for (i = 0; i < list.length; i++) {
            isLoop = false;
            for (j = 0; j < loopNames.length; j++) { if (loopNames[j] === list[i].name) isLoop = true; }
            list[i].kind = isLoop ? "loop" : "motion";
            if (isLoop) out.loop.push(list[i]); else { out.motion.push(list[i]); out.names.push(list[i].name); }
        }
        return out;
    }
    var M2 = splitKinds(PRESETS_2D, LOOP_2D), M3 = splitKinds(PRESETS_3D, LOOP_3D);
    var COMBOS_2D = [
        { name: "Fade Up / Fade Out",           intro: "Fade Up Characters", outro: "Fade In Characters" },
        { name: "Pop In / Pop Out",             intro: "Pop Scale",          outro: "Pop Scale" },
        { name: "Slide In / Zoom Out",          intro: "Slide In",           outro: "Zoom In Words" },
        { name: "Bounce In / Drop Out",         intro: "Bounce In Words",    outro: "Drop In Lines" },
        { name: "Typewriter / Scramble Out",    intro: "Typewriter",         outro: "Scramble" },
        { name: "Blur In / Blur Out",           intro: "Blur In",            outro: "Blur In" },
        { name: "Flip In / Spin Out",           intro: "Flip Characters",    outro: "Spin Reveal" },
        { name: "Elastic Drop / Scatter Out",   intro: "Elastic Drop",       outro: "Scatter In" },
        { name: "Tracking In / Fade Out",       intro: "Tracking In",        outro: "Fade In Characters" },
        { name: "Wipe In / Wipe Out",           intro: "Directional Wipe",   outro: "Directional Wipe" },
        { name: "Slam In / Fade Out",           intro: "Slam & Shake",       outro: "Fade In Characters" },
        { name: "Cascade In / Random Fade Out", intro: "Cascade Down",       outro: "Random Fade" }
    ];
    var COMBOS_3D = [
        { name: "Flip X In / Flip X Out",          intro: "3D Flip In (X Axis)",   outro: "3D Flip In (X Axis)" },
        { name: "Flip Y In / Barn Doors Out",      intro: "3D Flip In (Y Axis)",   outro: "Barn Doors" },
        { name: "Fly-Through In / Distance Out",   intro: "Cinema Z Fly-Through",  outro: "Distance Fly-In" },
        { name: "Drop & Spin In / Vortex Out",     intro: "3D Drop & Spin",        outro: "Spiral Vortex" },
        { name: "Slot Roll In / Scatter Out",      intro: "3D Slot Roll",          outro: "3D Scatter Assemble" },
        { name: "Helix In / Billboard Out",        intro: "Helix Rise",            outro: "Billboard Tilt" },
        { name: "Carousel Flip In / Out",          intro: "Carousel Flip (Words)", outro: "Carousel Flip (Words)" },
        { name: "Orbit In / Orbit Out",            intro: "3D Orbit Carousel",     outro: "3D Orbit Carousel" },
        { name: "Swing In / Swing Out",            intro: "Perspective Swing",     outro: "Perspective Swing" },
        { name: "Origami In / Origami Out",        intro: "Origami Fold-Out",      outro: "Origami Fold-Out" },
        { name: "Tumble In / Depth Cascade Out",   intro: "3D Tumble Bounce",      outro: "Depth Cascade" },
        { name: "Rise In / Fly-Through Out",       intro: "Rise & Rotate",         outro: "Cinema Z Fly-Through" }
    ];
    function comboNames(list) { var o = [], i; for (i = 0; i < list.length; i++) o.push(list[i].name); return o; }
    function findCombo(list, name) { var i; for (i = 0; i < list.length; i++) { if (list[i].name === name) return list[i]; } return list[0]; }

    /* ---- merging two presets on the same layer property (used by Combos) ---- */
    var REC = null;     // when set, channel expressions are collected so Intro + Outro can be merged
    function emitExpr(l, key, id, full) {
        if (REC) { if (!REC[id]) REC[id] = { l: l, key: key, parts: [] }; REC[id].parts.push(full); return; }
        if (key === "src") setSrcExpr(l, full); else xform(l).property(CH[key]).expression = full;
    }
    function toFn(i, text) {
        var lines = text.split("\n"), last, k, pre, expr;
        if (startsWith(lines[0], TC.MARK)) lines.shift();
        last = lines.pop(); k = last.lastIndexOf(";");
        pre = k >= 0 ? last.substr(0, k + 1) : ""; expr = k >= 0 ? last.substr(k + 1) : last;
        if (!trim(expr)) expr = "value";
        return "function __f" + i + "(value){\n" + lines.join("\n") + "\n" + pre + "\nreturn (" + expr + ");\n}";
    }
    function flushRec() {
        var id, r, i, fns, call;
        for (id in REC) {
            if (!REC.hasOwnProperty(id)) continue;
            r = REC[id];
            if (r.parts.length === 1) { emitExprDirect(r.l, r.key, r.parts[0]); continue; }
            fns = []; call = "value";
            for (i = 0; i < r.parts.length; i++) { fns.push(toFn(i, r.parts[i])); call = "__f" + i + "(" + call + ")"; }
            emitExprDirect(r.l, r.key, TC.MARK + "\n" + fns.join("\n") + "\n" + call);
        }
        REC = null;
    }
    function emitExprDirect(l, key, text) {
        if (key === "src") setSrcExpr(l, text); else xform(l).property(CH[key]).expression = text;
    }


    function readAnim(p) {
        var dirs = { "Left to Right": 270, "Right to Left": 90, "Top to Bottom": 0, "Bottom to Top": 180 };
        return { dur: V(p + "_dur"), odur: V(p + "_odur") || V(p + "_dur"), stag: V(p + "_stag"), by: V(p + "_by"), ease: V(p + "_ease"),
                 angle: (dirs[V(p + "_dir")] !== undefined) ? dirs[V(p + "_dir")] : 270, accent: V(p + "_accent") || [1, 0.82, 0.2], sf: 2.4, sd: 6 };
    }
    function dressUnits(comp, g, S) {
        var q = V("d3_presetQ") || "Draft (fastest)", plan = depthPlan(S, q, g.units.length), i;
        if (!confirmPlan(plan)) plan = depthPlan(S, "Draft (fastest)", g.units.length);
        for (i = 0; i < g.units.length; i++) dress3D(comp, g.units[i].l, S, g.gid, plan, true);
        if (q !== "Draft (fastest)" && plan.slices === 0 && S.depth > 0 && /Layered/.test(S.mode)) {
            RUN_NOTE = "Too many pieces for depth layers at " + q + " quality, so letters stay flat.\nSplit by Word or Line, or use fewer letters.";
        }
    }
    function modeFlags(mode) {
        if (mode === "outro") return { doIn: false, doOut: true, loop: false };
        if (mode === "loop") return { doIn: false, doOut: false, loop: true };
        return { doIn: true, doOut: false, loop: false };
    }
    function makeCtx(comp, g, oo, o, is3D) {
        var dirs = { "270": [-1, 0], "90": [1, 0], "0": [0, -1], "180": [0, 1] };
        return { comp: comp, o: oo, src: g.src, units: g.units, nul: g.nul, gid: g.gid, fs: g.fs, rect: g.rect, is3: is3D, angle: o.angle,
                 dirv: dirs[String(o.angle)] || [-1, 0], accent: o.accent };
    }
    function resolveOpts(o, preset, mode) {
        var oo = copyObj(o), f = modeFlags(mode);
        oo.doIn = f.doIn; oo.doOut = f.doOut; oo.loop = f.loop;
        oo.by = (o.by === "Preset default" || !o.by) ? (preset.by || "Character") : o.by;
        oo.ease = (o.ease === "Preset default" || !o.ease) ? (preset.ease || "Smooth") : o.ease;
        if (mode === "outro") oo.dur = o.odur;
        return oo;
    }
    // mode: "intro" | "outro" | "loop"
    function applyPreset(comp, src, preset, o, is3D, mode) {
        var oo = resolveOpts(o, preset, mode || "intro");
        var g = prepareTarget(comp, src, oo.by, is3D);
        if (!g) return null;
        var S = null;
        if (is3D) { S = look3D(); dressUnits(comp, g, S); }
        preset.build(makeCtx(comp, g, oo, o, is3D));
        if (is3D && S && (S.poseX || S.poseY || S.poseZ)) applyPose(g.nul || g.src, S);
        return g;
    }
    // Intro preset + Outro preset on the same split units; channel expressions are merged.
    function applyCombo(comp, src, pIn, pOut, o, is3D) {
        var oi = resolveOpts(o, pIn, "intro"), oo = resolveOpts(o, pOut, "outro");
        oo.by = oi.by;                                  // both halves share one split
        var g = prepareTarget(comp, src, oi.by, is3D);
        if (!g) return null;
        var S = null;
        if (is3D) { S = look3D(); dressUnits(comp, g, S); }
        REC = {};
        try {
            pIn.build(makeCtx(comp, g, oi, o, is3D));
            pOut.build(makeCtx(comp, g, oo, o, is3D));
        } finally { flushRec(); }
        if (is3D && S && (S.poseX || S.poseY || S.poseZ)) applyPose(g.nul || g.src, S);
        return g;
    }

    function applyCustom3D(comp, src, o) {
        var b = {}, keys = ["px", "py", "pz", "rx", "ry", "rz", "sc", "op"], i;
        for (i = 0; i < keys.length; i++) { b[keys[i] + "S"] = V("b_" + keys[i] + "S"); b[keys[i] + "E"] = V("b_" + keys[i] + "E"); }
        var oo = copyObj(o); oo.by = V("b_by"); oo.stag = V("b_stag"); oo.ease = "Smooth";
        if (V("b_spring")) { oo.ease = "Spring"; oo.sf = V("b_freq"); oo.sd = V("b_decay"); }
        var g = prepareTarget(comp, src, oo.by, true);
        if (!g) return null;
        var S = look3D();
        dressUnits(comp, g, S);
        var c = { comp: comp, o: oo, src: g.src, units: g.units, is3: true };
        function mix(s, e) { return nf(s) + "+(" + nf(e - s) + ")*P"; }
        eachU(c, function (u) {
            chanU(c, u, "pos", "value+[" + mix(b.pxS, b.pxE) + "," + mix(b.pyS, b.pyE) + "," + mix(b.pzS, b.pzE) + "]");
            chanU(c, u, "rotX", "value+" + mix(b.rxS, b.rxE));
            chanU(c, u, "rotY", "value+" + mix(b.ryS, b.ryE));
            chanU(c, u, "rot", "value+" + mix(b.rzS, b.rzE));
            chanU(c, u, "scale", "value*((" + mix(b.scS, b.scE) + ")/100)");
            chanU(c, u, "opa", "value*Math.max(0,Math.min(1,(" + mix(b.opS, b.opE) + ")/100))");
        });
        if (S.poseX || S.poseY || S.poseZ) applyPose(g.nul || g.src, S);
        return g;
    }

    function setRenderer(comp) {
        try {
            var cur = String(comp.renderer), list = comp.renderers, i;
            if (/advanced|cinema|c4d/i.test(cur)) return cur;
            for (i = 0; i < list.length; i++) { if (/advanced|cinema|c4d/i.test(list[i])) { comp.renderer = list[i]; return list[i]; } }
        } catch (e) {}
        return null;
    }
    /* ---- 3D look: materials, layered depth, bevel, shadow, sheen, lights, camera ---- */
    var MATERIAL_NAMES = ["Plastic Matte", "Plastic Glossy", "Brushed Steel", "Chrome", "Gold", "Copper", "Neon Glow", "Ice Glass", "Candy", "Chalk Stone"];
    var MATERIALS = {
        "Plastic Matte":  { face: null,               edge: null,               sheen: 0,  op: 100, spe: 5,   shi: 5,  met: 0,   dif: 90 },
        "Plastic Glossy": { face: null,               edge: null,               sheen: 45, op: 100, spe: 100, shi: 70, met: 0,   dif: 80 },
        "Brushed Steel":  { face: [0.78, 0.8, 0.84],  edge: [0.33, 0.35, 0.4],   sheen: 25, op: 100, spe: 90,  shi: 25, met: 100, dif: 45 },
        "Chrome":         { face: [0.92, 0.95, 1.0],  edge: [0.22, 0.27, 0.38],  sheen: 65, op: 100, spe: 100, shi: 90, met: 100, dif: 30 },
        "Gold":           { face: [1.0, 0.8, 0.25],   edge: [0.55, 0.38, 0.05],  sheen: 50, op: 100, spe: 95,  shi: 60, met: 100, dif: 55 },
        "Copper":         { face: [0.95, 0.55, 0.35], edge: [0.5, 0.24, 0.12],   sheen: 40, op: 100, spe: 85,  shi: 50, met: 100, dif: 55 },
        "Neon Glow":      { face: "tint",             edge: "tint",             sheen: 0,  op: 100, spe: 0,   shi: 0,  met: 0,   dif: 0, glow: true },
        "Ice Glass":      { face: [0.7, 0.92, 1.0],   edge: [0.3, 0.6, 0.85],    sheen: 60, op: 80,  spe: 100, shi: 85, met: 0,   dif: 40 },
        "Candy":          { face: null,               edge: null,               sheen: 55, op: 100, spe: 90,  shi: 60, met: 0,   dif: 85 },
        "Chalk Stone":    { face: [0.86, 0.84, 0.79], edge: [0.4, 0.38, 0.34],   sheen: 0,  op: 100, spe: 0,   shi: 0,  met: 0,   dif: 100 }
    };
    var LOOKS = {
        "Chrome Title":  { d3_depth: 70,  d3_slices: 16, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Convex",  d3_bevel: 4, d3_material: "Chrome",         d3_sheen: 65, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false },
        "Gold Luxe":     { d3_depth: 55,  d3_slices: 14, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Convex",  d3_bevel: 3, d3_material: "Gold",           d3_sheen: 50, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false },
        "Neon Sign":     { d3_depth: 20,  d3_slices: 8,  d3_mode: "Layered (works everywhere)", d3_bevelStyle: "None",    d3_bevel: 0, d3_material: "Neon Glow",      d3_sheen: 0,  d3_shadow: false, d3_edgeAuto: true, d3_keepFill: false, d3_color: [0.1, 1, 0.85] },
        "Candy Pop":     { d3_depth: 90,  d3_slices: 18, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Convex",  d3_bevel: 6, d3_material: "Candy",          d3_sheen: 55, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: true },
        "Ice Glass":     { d3_depth: 40,  d3_slices: 12, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Angular", d3_bevel: 3, d3_material: "Ice Glass",      d3_sheen: 60, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false },
        "Steel Block":   { d3_depth: 120, d3_slices: 24, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Angular", d3_bevel: 6, d3_material: "Brushed Steel",  d3_sheen: 25, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false },
        "Soft Clay":     { d3_depth: 70,  d3_slices: 14, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Convex",  d3_bevel: 8, d3_material: "Plastic Matte",  d3_sheen: 0,  d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: true },
        "Copper Marquee":{ d3_depth: 50,  d3_slices: 12, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Concave", d3_bevel: 2, d3_material: "Copper",         d3_sheen: 40, d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false },
        "Chalk Stone":   { d3_depth: 60,  d3_slices: 12, d3_mode: "Layered (works everywhere)", d3_bevelStyle: "Angular", d3_bevel: 4, d3_material: "Chalk Stone",    d3_sheen: 0,  d3_shadow: true,  d3_edgeAuto: true, d3_keepFill: false }
    };
    function mixC(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
    function scaleC(a, k) { return [clamp(a[0] * k, 0, 1), clamp(a[1] * k, 0, 1), clamp(a[2] * k, 0, 1)]; }
    function look3D() {
        return { depth: V("d3_depth"), slices: V("d3_slices"), mode: V("d3_mode"), bevelStyle: V("d3_bevelStyle"), bevel: V("d3_bevel"),
                 edgeAuto: V("d3_edgeAuto"), edge: V("d3_edge"), material: V("d3_material"), keepFill: V("d3_keepFill"), tint: V("d3_color"), sheen: V("d3_sheen"),
                 shadow: V("d3_shadow"), shOp: V("d3_shOp"), shBlur: V("d3_shBlur"), shDist: V("d3_shDist"), shAng: V("d3_shAng"),
                 keyI: V("d3_keyI"), keyAz: V("d3_keyAz"), keyEl: V("d3_keyEl"), keyCol: V("d3_keyCol"), fillI: V("d3_fillI"), fillCol: V("d3_fillCol"),
                 rimI: V("d3_rimI"), ambI: V("d3_ambI"), lightShadows: V("d3_lightShadows"),
                 camAz: V("d3_camAz"), camEl: V("d3_camEl"), camDist: V("d3_camDist"), poseX: V("d3_poseX"), poseY: V("d3_poseY"), poseZ: V("d3_poseZ") };
    }
    function isHelper(l) { return startsWith(l.name, TC.HELPER); }
    function stripDup(d) {
        walkProps(d, function (p) { try { if (p.expression && startsWith(p.expression, TC.MARK)) p.expression = ""; } catch (e) {} });
        var i;
        try { var fx = d.property("ADBE Effect Parade"); for (i = fx.numProperties; i >= 1; i--) { if (startsWith(fx.property(i).name, "TextCraft")) fx.property(i).remove(); } } catch (e2) {}
        try { var mk = d.property("ADBE Mask Parade"); for (i = mk.numProperties; i >= 1; i--) { if (startsWith(mk.property(i).name, "TextCraft")) mk.property(i).remove(); } } catch (e3) {}
    }
    function removeDress(comp, l) {
        var i, h;
        for (i = comp.numLayers; i >= 1; i--) {
            try { h = comp.layer(i); if (h.parent && h.parent.index === l.index && startsWith(h.name, TC.HELPER + " 3D")) h.remove(); } catch (e) {}
        }
    }
    function dupStyled(l, fill, strokeW) {
        var d = l.duplicate(); stripDup(d);
        var sp = srcProp(d), td = sp.value;
        td.applyFill = true; td.fillColor = fill;
        if (strokeW > 0) { td.applyStroke = true; td.strokeColor = fill; td.strokeWidth = strokeW; } else { td.applyStroke = false; }
        sp.setValue(td);
        return d;
    }
    // Depth quality: how many extra layers a 3D look may create (the cause of slow renders).
    var RUN_NOTE = "";
    var Q_NAMES = ["Draft (fastest)", "Balanced", "High"];
    var QUALITY = {
        "Draft (fastest)": { budget: 0,   shadowMax: 0,  sheenMax: 0,  fxMax: 0 },
        "Balanced":        { budget: 80,  shadowMax: 20, sheenMax: 0,  fxMax: 0 },
        "High":            { budget: 180, shadowMax: 40, sheenMax: 12, fxMax: 12 }
    };
    // Decides slices / shadow / sheen / effects for n pieces so the total layer count stays inside the budget.
    function depthPlan(S, quality, n) {
        var q = QUALITY[quality] || QUALITY["Draft (fastest)"], shadow, sheen, fx, extras, slices;
        n = Math.max(1, n);
        fx = q.budget > 0 && n <= q.fxMax;
        shadow = q.budget > 0 && S.shadow && n <= q.shadowMax;
        sheen = fx && S.sheen > 0 && n <= q.sheenMax;
        extras = (shadow ? 1 : 0) + (sheen ? 1 : 0);
        slices = q.budget > 0 ? Math.floor(q.budget / n) - extras : 0;
        slices = clamp(Math.min(slices, S.slices), 0, 40);
        if (slices < 2) slices = 0;
        return { slices: slices, shadow: shadow, sheen: sheen, fx: fx, glow: (n <= 3) || fx, quality: quality, n: n };
    }
    function planLayers(plan) { return plan.n * (1 + plan.slices + (plan.shadow ? 1 : 0) + (plan.sheen ? 1 : 0)); }
    function confirmPlan(plan) {
        var est = planLayers(plan);
        if (est <= 250) return true;
        return confirm("This will create about " + est + " layers and may be slow.\nContinue? (Choose Cancel, then use Draft quality or split by Word / Line.)");
    }

    // Gives one text layer real, visible depth: stacked depth slices (bevel ramp), shadow, sheen, material.
    function dress3D(comp, l, S, gid, plan, skipClean) {
        var td0 = getDoc(l), mat = MATERIALS[S.material] || MATERIALS["Plastic Glossy"], i, d;
        try { l.threeDLayer = true; } catch (e0) {}
        if (!skipClean) removeDress(comp, l);
        var faceCol = td0.fillColor || [1, 1, 1], edgeBase;
        if (!S.keepFill) { if (mat.face === "tint") faceCol = S.tint; else if (mat.face) faceCol = mat.face; }
        if (S.edgeAuto) {
            if (!S.keepFill && mat.edge === "tint") edgeBase = scaleC(S.tint, 0.7);
            else if (!S.keepFill && mat.edge) edgeBase = mat.edge;
            else edgeBase = scaleC(faceCol, 0.42);
        } else edgeBase = S.edge;
        var rim = mixC(faceCol, [1, 1, 1], 0.4);
        var sp = srcProp(l), td = sp.value; td.applyFill = true; td.fillColor = faceCol; sp.setValue(td);
        try { xform(l).property("ADBE Opacity").setValue(mat.op); } catch (e1) {}
        var useNative = /Native/.test(S.mode), layered = /Layered/.test(S.mode);
        var bevelMap = { "None": 1, "Angular": 2, "Concave": 3, "Convex": 4 }, G = "ADBE Material Options Group";
        if (useNative) {
            setOpt(l, "ADBE Extrsn Options Group", "ADBE Extrusion Depth", S.depth);
            setOpt(l, "ADBE Extrsn Options Group", "ADBE Bevel Style", bevelMap[S.bevelStyle] || 4);
            setOpt(l, "ADBE Extrsn Options Group", "ADBE Bevel Depth", S.bevel);
        }
        setOpt(l, G, "ADBE Diffuse Coefficient", mat.dif); setOpt(l, G, "ADBE Specular Coefficient", mat.spe);
        setOpt(l, G, "ADBE Shininess Coefficient", mat.shi); setOpt(l, G, "ADBE Metal Coefficient", mat.met);
        setOpt(l, G, "ADBE Accepts Lights", 1); setOpt(l, G, "ADBE Casts Shadows", 1);

        var an = xform(l).property("ADBE Anchor Point").value, ax = an[0], ay = an[1];
        var N = (layered && S.depth > 0) ? clamp(plan.slices, 0, 40) : 0, step = N ? S.depth / N : 0;
        var bevelOn = S.bevelStyle !== "None" && S.bevel > 0, B = (bevelOn && N) ? Math.max(1, Math.round(N * 0.35)) : 0;
        for (i = 1; i <= N; i++) {
            var w = 0, col, tt;
            if (B) {
                if (i <= B) {
                    tt = i / B; w = S.bevel * (S.bevelStyle === "Convex" ? Math.sqrt(tt) : (S.bevelStyle === "Concave" ? tt * tt : tt));
                    col = mixC(rim, edgeBase, ((i - 1) / B) * 0.6);
                } else { w = S.bevel; col = mixC(edgeBase, scaleC(edgeBase, 0.55), (i - B) / Math.max(1, N - B)); }
            } else col = mixC(edgeBase, scaleC(edgeBase, 0.55), i / N);
            d = dupStyled(l, col, w);
            d.name = TC.HELPER + " 3D Slice " + i; if (gid) setTag(d, "TC:help:" + gid);
            try { d.moveAfter(l); } catch (e2) {}
            parentLocal(d, l, [ax, ay, i * step]);
            try { xform(d).property("ADBE Opacity").expression = "thisLayer.parent.transform.opacity"; } catch (e3) {}
        }
        if (plan.shadow && S.shOp > 0) {
            var a = S.shAng * Math.PI / 180, dx = Math.cos(a) * S.shDist, dy = Math.sin(a) * S.shDist;
            var sh = dupStyled(l, [0, 0, 0], bevelOn ? S.bevel : 0);
            sh.name = TC.HELPER + " 3D Shadow"; if (gid) setTag(sh, "TC:help:" + gid);
            try { sh.moveAfter(l); } catch (e4) {}
            parentLocal(sh, l, [ax + dx, ay + dy, N * step + step * 1.5 + 2]);
            try { xform(sh).property("ADBE Opacity").expression = "thisLayer.parent.transform.opacity*" + nf(S.shOp / 100); } catch (e5) {}
            var bf = plan.fx ? addEffect(sh, ["ADBE Gaussian Blur 2", "Gaussian Blur"], "ShadowBlur") : null;
            if (bf) { try { bf.property(1).setValue(S.shBlur); } catch (e6) {} }
        }
        if (plan.sheen && S.sheen > 0) {
            var sf = dupStyled(l, [1, 1, 1], 0);
            sf.name = TC.HELPER + " 3D Sheen"; if (gid) setTag(sf, "TC:help:" + gid);
            parentLocal(sf, l, [ax, ay, -1]);
            try { xform(sf).property("ADBE Opacity").expression = "thisLayer.parent.transform.opacity*" + nf(S.sheen / 100); } catch (e7) {}
            var wf = addEffect(sf, ["ADBE Linear Wipe", "Linear Wipe"], "Sheen");
            if (wf) { try { wf.property(1).setValue(50); wf.property(2).setValue(0); wf.property(3).setValue(60); } catch (e8) {} }
        }
        if (mat.glow && plan.glow) {
            var fx = l.property("ADBE Effect Parade"), has = false;
            for (i = 1; i <= fx.numProperties; i++) { if (fx.property(i).name === "TextCraft Glow") has = true; }
            if (!has) {
                var gf = addEffect(l, ["ADBE Glo2", "Glow"], "Glow");
                if (gf) { try { gf.property(2).setValue(40); gf.property(3).setValue(30); gf.property(4).setValue(1.5); } catch (e9) {} }
            }
        }
        return N;
    }
    function poseTarget(l) {
        var p = null;
        try { p = l.parent; } catch (e) {}
        if (p && /^TC:nul:/.test(getTag(p))) return p;
        return l;
    }
    function setRot(tg, name, v) { try { var p = tg.property(name); if (p && p.numKeys === 0) p.setValue(v); } catch (e) {} }
    function applyPose(l, S) {
        var t = poseTarget(l);
        try { t.threeDLayer = true; } catch (e) {}
        var tg = xform(t);
        setRot(tg, "ADBE Rotate X", S.poseX); setRot(tg, "ADBE Rotate Y", S.poseY); setRot(tg, "ADBE Rotate Z", S.poseZ);
    }
    function findByName(comp, name) {
        var i; for (i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name === name) return comp.layer(i); }
        return null;
    }
    function refCenter(comp, ref) {
        if (!ref) return [comp.width / 2, comp.height / 2];
        try { if (ref.parent) { var v = xform(ref.parent).property("ADBE Position").value; return [v[0], v[1]]; } } catch (e) {}
        var r = ref.sourceRectAtTime(comp.time, false);
        return layerToParent(ref, [r.left + r.width / 2, r.top + r.height / 2]);
    }
    // Creates or updates the camera rig and/or the four lights (named layers, so it is safe to re-run).
    function ensureRig(comp, ref, S, doCam, doLights) {
        var c = refCenter(comp, ref), R = Math.max(comp.width * 0.65, 700), D2R = Math.PI / 180, i;
        if (doCam) {
            var rig = findByName(comp, "TextCraft Camera Rig"), cam = findByName(comp, "TextCraft Camera");
            if (!rig) {
                rig = comp.layers.addNull(); rig.name = "TextCraft Camera Rig"; rig.threeDLayer = true;
                xform(rig).property("ADBE Anchor Point").setValue([0, 0, 0]);
            }
            xform(rig).property("ADBE Position").setValue([c[0], c[1], 0]);
            setRot(xform(rig), "ADBE Rotate X", S.camEl); setRot(xform(rig), "ADBE Rotate Y", S.camAz);
            if (!cam) {
                cam = comp.layers.addCamera("TextCraft Camera", [comp.width / 2, comp.height / 2]);
                try { cam.autoOrient = AutoOrientType.NO_AUTO_ORIENT; } catch (e) {}
                cam.parent = rig;
            }
            var zoom = cam.property("ADBE Camera Options Group").property("ADBE Camera Zoom").value;
            xform(cam).property("ADBE Position").setValue([0, 0, -zoom * S.camDist]);
        }
        if (doLights) {
            var az = S.keyAz * D2R, el = S.keyEl * D2R;
            var defs = [
                { n: "TextCraft Key Light",  t: LightType.SPOT,    p: [c[0] + R * Math.sin(az) * Math.cos(el), c[1] - R * Math.sin(el), -R * Math.cos(az) * Math.cos(el)], i: S.keyI,  col: S.keyCol,  sh: S.lightShadows ? 1 : 0, cone: 140 },
                { n: "TextCraft Fill Light", t: LightType.POINT,   p: [c[0] - R * 0.8 * Math.sin(az) - R * 0.2, c[1] + R * 0.15, -R * 0.8], i: S.fillI, col: S.fillCol, sh: 0 },
                { n: "TextCraft Rim Light",  t: LightType.SPOT,    p: [c[0] + R * 0.5, c[1] - R * 0.5, R * 0.9], i: S.rimI, col: [1, 1, 1], sh: 0, cone: 120 },
                { n: "TextCraft Ambient",    t: LightType.AMBIENT, p: null, i: S.ambI, col: [1, 1, 1], sh: 0 }
            ];
            for (i = 0; i < defs.length; i++) {
                var d = defs[i], lt = findByName(comp, d.n);
                if (!lt) { lt = comp.layers.addLight(d.n, [c[0], c[1]]); try { lt.lightType = d.t; } catch (e1) {} }
                var og = lt.property("ADBE Light Options Group");
                try { og.property("ADBE Light Intensity").setValue(d.i); og.property("ADBE Light Color").setValue(rgba(d.col)); } catch (e2) {}
                try { og.property("ADBE Casts Shadows").setValue(d.sh); } catch (e3) {}
                if (d.cone) { try { og.property("ADBE Light Cone Angle").setValue(d.cone); } catch (e4) {} }
                if (d.p) {
                    try { xform(lt).property("ADBE Position").setValue(d.p); } catch (e5) {}
                    try { xform(lt).property("ADBE Point of Interest").setValue([c[0], c[1], 0]); } catch (e6) {}
                }
            }
        }
    }

    /* ---- reverse ---- */
    function reverseLayer(comp, l) {
        var props = [], count = 0, i;
        walkProps(l, function (p) { if (p.numKeys > 0) props.push(p); });
        if (props.length) {
            var tmin = 1e9, tmax = -1e9;
            for (i = 0; i < props.length; i++) { tmin = Math.min(tmin, props[i].keyTime(1)); tmax = Math.max(tmax, props[i].keyTime(props[i].numKeys)); }
            for (i = 0; i < props.length; i++) {
                var p = props[i], n = p.numKeys, K = [], k;
                try {
                    for (k = 1; k <= n; k++) {
                        var e = { t: p.keyTime(k), v: p.keyValue(k), ii: p.keyInInterpolationType(k), oi: p.keyOutInterpolationType(k), ie: null, oe: null };
                        try { e.ie = p.keyInTemporalEase(k); e.oe = p.keyOutTemporalEase(k); } catch (e1) {}
                        K.push(e);
                    }
                    for (k = n; k >= 1; k--) p.removeKey(k);
                    for (k = 0; k < K.length; k++) p.setValueAtTime(tmin + tmax - K[k].t, K[k].v);
                    for (k = 0; k < K.length; k++) {
                        var idx = n - k;
                        try { p.setInterpolationTypeAtKey(idx, K[k].oi, K[k].ii); } catch (e2) {}
                        try { if (K[k].ie && K[k].oe) p.setTemporalEaseAtKey(idx, K[k].oe, K[k].ie); } catch (e3) {}
                    }
                    count++;
                } catch (e4) {}
            }
        }
        function flip(pr) {
            try {
                var x = pr.expression;
                if (x && startsWith(x, TC.MARK)) {
                    if (x.indexOf("var REV=0;") >= 0) { pr.expression = x.split("var REV=0;").join("var REV=1;"); count++; }
                    else if (x.indexOf("var REV=1;") >= 0) { pr.expression = x.split("var REV=1;").join("var REV=0;"); count++; }
                }
            } catch (e) {}
        }
        // reverse the whole group (units + helpers) when the layer belongs to one
        var gid = groupIdOf(l), j, h;
        if (gid) {
            for (j = 1; j <= comp.numLayers; j++) { h = comp.layer(j); if (groupIdOf(h) === gid) walkProps(h, flip); }
        } else {
            walkProps(l, flip);
            for (j = 1; j <= comp.numLayers; j++) { try { h = comp.layer(j); if (h.parent && h.parent.index === l.index && startsWith(h.name, TC.HELPER)) walkProps(h, flip); } catch (e5) {} }
        }
        return count;
    }

    /* ---- user presets (app settings) ---- */
    function loadPresets() {
        try { if (app.settings.haveSetting(TC.STORE, "presets")) { var a = jparse(app.settings.getSetting(TC.STORE, "presets")); if (a instanceof Array) return a; } } catch (e) {}
        return [];
    }
    function savePresets(arr) {
        try { app.settings.saveSetting(TC.STORE, "presets", jstr(arr)); return true; } catch (e) { msg("Could not store presets: " + e.toString()); return false; }
    }
    function collectValues(scope) {
        var out = {}, k;
        for (k in REG) {
            if (!REG.hasOwnProperty(k)) continue;
            if ((scope.style && startsWith(k, "st_")) || (scope.anim2d && startsWith(k, "a2_")) ||
                (scope.d3 && (startsWith(k, "a3_") || startsWith(k, "d3_") || startsWith(k, "b_")))) out[k] = REG[k].get();
        }
        return out;
    }
    function applyValues(vals) { var k; for (k in vals) { if (vals.hasOwnProperty(k) && REG[k]) { try { REG[k].set(vals[k]); } catch (e) {} } } }
    function writeJSON(text) {
        var f = File.saveDialog("Export TextCraft presets", "JSON:*.json");
        if (!f) return;
        if (!/\.json$/i.test(f.name)) f = new File(f.fsName + ".json");
        f.encoding = "UTF-8";
        if (!f.open("w")) { msg("Could not write the file.\nEnable \"Allow Scripts to Write Files and Access Network\" in Preferences > Scripting & Expressions."); return; }
        f.write(text); f.close();
        msg("Exported to:\n" + f.fsName);
    }

    /* ---- high-level actions used by buttons and saved presets ---- */
    function collectMade(g, made) { var j; if (g) { for (j = 0; j < g.units.length; j++) made.push(g.units[j].l); } }
    function doMode(is3D, mode, listKey) {
        var pre = is3D ? "a3" : "a2";
        run((is3D ? "3D " : "2D ") + mode, false, function (comp) {
            var srcs = resolveTargets(comp), made = [], k, p = findPreset(is3D ? PRESETS_3D : PRESETS_2D, V(listKey)), o = readAnim(pre);
            for (k = 0; k < srcs.length; k++) collectMade(applyPreset(comp, srcs[k], p, o, is3D, mode), made);
            if (is3D && V("d3_autocam")) ensureCamera(comp);
            selectOnly(comp, made.length ? made : srcs);
        });
    }
    function runCombo(is3D, inName, outName) {
        var pre = is3D ? "a3" : "a2";
        run((is3D ? "3D " : "2D ") + "Combo", false, function (comp) {
            var srcs = resolveTargets(comp), made = [], k, list = is3D ? PRESETS_3D : PRESETS_2D, o = readAnim(pre);
            var pIn = findPreset(list, inName), pOut = findPreset(list, outName);
            for (k = 0; k < srcs.length; k++) collectMade(applyCombo(comp, srcs[k], pIn, pOut, o, is3D), made);
            if (is3D && V("d3_autocam")) ensureCamera(comp);
            selectOnly(comp, made.length ? made : srcs);
        });
    }
    function doCombo(is3D) {
        var c = findCombo(is3D ? COMBOS_3D : COMBOS_2D, V(is3D ? "a3_combo" : "a2_combo"));
        runCombo(is3D, c.intro, c.outro);
    }
    function doCustomCombo(is3D) { runCombo(is3D, V(is3D ? "a3_cin" : "a2_cin"), V(is3D ? "a3_cout" : "a2_cout")); }
    // used by saved presets: modeName is "Intro" | "Outro" | "Combo" | "Loop"
    function doByMode(is3D, modeName) {
        var pre = is3D ? "a3" : "a2";
        if (modeName === "Combo") { doCombo(is3D); return; }
        var key = modeName === "Outro" ? pre + "_outro" : (modeName === "Loop" ? pre + "_loop" : pre + "_intro");
        doMode(is3D, modeName.toLowerCase(), key);
    }
    function doCustom3D() {
        run("Custom 3D Animation", false, function (comp) {
            var srcs = resolveTargets(comp), made = [], k, o = readAnim("a3");
            for (k = 0; k < srcs.length; k++) collectMade(applyCustom3D(comp, srcs[k], o), made);
            if (V("d3_autocam")) ensureCamera(comp);
            selectOnly(comp, made.length ? made : srcs);
        });
    }

    function doMake3D() {
        run("Build 3D Text", false, function (comp) {
            var S = look3D(), sel = selectedTextLayers(comp, true), ls = [], k, notes = [], done = {};
            for (k = 0; k < sel.length; k++) { if (!isHelper(sel[k])) ls.push(sel[k]); }
            if (!ls.length) ls = [createTextLayer(comp, V("tx_text") || "Your text here", getStyle())];
            if (/Native/.test(S.mode)) {
                setRenderer(comp);
                if (!ls[0].property("ADBE Extrsn Options Group")) notes.push("Native extrusion needs the Advanced 3D renderer. Layered depth was still built where selected.");
            }
            var mq = V("d3_makeQ") || "Balanced", plan = depthPlan(S, mq, ls.length);
            if (!confirmPlan(plan)) return;
            for (k = 0; k < ls.length; k++) dress3D(comp, ls[k], S, groupIdOf(ls[k]), plan);
            if (mq !== "Draft (fastest)" && plan.slices === 0 && S.depth > 0 && /Layered/.test(S.mode)) notes.push("Too many pieces for depth layers at " + mq + " quality. Select fewer layers or split by Word / Line.");
            for (k = 0; k < ls.length; k++) {
                var pt = poseTarget(ls[k]), key = getTag(pt) + "|" + pt.name;
                if (!done[key]) { done[key] = 1; applyPose(ls[k], S); }
            }
            if (V("d3_rig")) ensureRig(comp, ls[0], S, true, true);
            selectOnly(comp, ls);
            if (notes.length) msg(notes.join("\n"));
        });
    }
    function doLights() {
        run("3D Lights", false, function (comp) {
            var ls = selectedTextLayers(comp, true);
            ensureRig(comp, ls.length ? ls[0] : null, look3D(), false, true);
        });
    }
    function doCamera() {
        run("3D Camera", false, function (comp) {
            var ls = selectedTextLayers(comp, true);
            ensureRig(comp, ls.length ? ls[0] : null, look3D(), true, false);
        });
    }
    function doPose() {
        run("3D Pose", true, function (comp, layers) {
            var S = look3D(), k, done = {};
            for (k = 0; k < layers.length; k++) {
                if (isHelper(layers[k])) continue;
                var pt = poseTarget(layers[k]), key = getTag(pt) + "|" + pt.name;
                if (!done[key]) { done[key] = 1; applyPose(layers[k], S); }
            }
        });
    }

    /* ======================================================================
       6.  UI TOOLKIT  (fixed sizes, only EffectCraft-supported controls)
       ====================================================================== */
    var LBL_W = 104, ROW_H = 22, FULL_W = 340;
    var CUR_ACC = [0.25, 0.82, 1.0];
    function soft(c) { return [c[0] + (1 - c[0]) * 0.5, c[1] + (1 - c[1]) * 0.5, c[2] + (1 - c[2]) * 0.5]; }
    function reg(key, get, set) { REG[key] = { get: get, set: set }; }
    function paint(st, rgb) { try { var g = st.graphics; g.foregroundColor = g.newPen(g.PenType.SOLID_COLOR, [rgb[0], rgb[1], rgb[2], 1], 1); } catch (e) {} }
    function boldFont(st, size) { try { st.graphics.font = ScriptUI.newFont("Arial", "BOLD", size); } catch (e) {} }
    function grp(parent, orient) {
        var g = parent.add("group"); g.orientation = orient || "row"; g.alignChildren = ["left", "center"]; g.spacing = 8; g.margins = 0; return g;
    }
    function lbl(parent, text, w) { var s = parent.add("statictext", undefined, text); s.preferredSize = [w || LBL_W, ROW_H]; if (text) paint(s, soft(CUR_ACC)); return s; }
    function note(parent, text) { var s = parent.add("statictext", undefined, text); s.preferredSize = [FULL_W, 18]; paint(s, COL.dim); return s; }
    // Futuristic glass styling: native control first, then neon / gloss overlays on top (text stays readable).
    function shown(c) {
        var p = c;
        while (p) { try { if (p.visible === false) return false; } catch (e) {} p = p.parent; }
        return true;
    }
    function gbrush(g, col, a) { return g.newBrush(g.BrushType.SOLID_COLOR, [col[0], col[1], col[2], a === undefined ? 1 : a]); }
    function grect(g, x, y, w, h, col, a) { g.newPath(); g.rectPath(x, y, w, h); g.fillPath(gbrush(g, col, a)); }
    function brackets(g, w, h, col, n) {
        grect(g, 0, 0, n, 2, col, 1); grect(g, 0, 0, 2, n, col, 1);
        grect(g, w - n, 0, n, 2, col, 1); grect(g, w - 2, 0, 2, n, col, 1);
        grect(g, 0, h - 2, n, 2, col, 1); grect(g, 0, h - n, 2, n, col, 1);
        grect(g, w - n, h - 2, n, 2, col, 1); grect(g, w - 2, h - n, 2, n, col, 1);
    }
    function glass(g, w, h, col, a) {
        grect(g, 0, 0, w, h, col, a);
        grect(g, 0, 0, w, Math.floor(h / 2), [1, 1, 1], 0.14);          // gloss highlight
        grect(g, 0, 0, w, 1, [1, 1, 1], 0.4);                            // bright top rim
        grect(g, 0, h - 3, w, 3, col, 1);                                // neon underline
        grect(g, 0, 0, 1, h, col, 0.75); grect(g, w - 1, 0, 1, h, col, 0.75);
    }
    function overlay(c, fn) {
        c.onDraw = function () {
            var g = this.graphics;
            try { if (!shown(this)) return; } catch (e0) {}
            try { g.drawOSControl(); } catch (e1) {}
            try { fn.call(this, g, this.size.width, this.size.height); } catch (e2) {}
        };
    }
    function head(parent, text, rgb) {
        var s = parent.add("statictext", undefined, "  " + String(text).toUpperCase()); s.preferredSize = [FULL_W, 28];
        boldFont(s, 12); paint(s, [1, 1, 1]);
        overlay(s, function (g, w, h) {
            grect(g, 0, 0, w, h, [0.03, 0.05, 0.13], 0.55); grect(g, 0, 0, w, h, rgb, 0.2);
            grect(g, 0, 0, w, Math.floor(h / 2), [1, 1, 1], 0.1);
            grect(g, 0, 0, 5, h, rgb, 1); grect(g, 0, h - 2, w, 2, rgb, 0.85); grect(g, w - 14, 0, 14, 2, rgb, 1);
        });
        return s;
    }
    function btn(parent, text, fn, w) { var b = parent.add("button", undefined, text); b.preferredSize = [w || FULL_W, 28]; b.onClick = fn; return b; }
    // primary action button: glossy neon glass in the current tab colour
    function btnP(parent, text, fn, w) {
        var b = btn(parent, text, fn, w), col = CUR_ACC;
        b.preferredSize = [w || FULL_W, 34];
        overlay(b, function (g, ww, hh) { glass(g, ww, hh, col, 0.36); });
        return b;
    }
    function chk(parent, key, text, def, w) {
        var c = parent.add("checkbox", undefined, text); c.value = !!def; c.preferredSize = [w || FULL_W, ROW_H];
        reg(key, function () { return c.value; }, function (v) { c.value = !!v; });
        return c;
    }
    function ddl(parent, key, text, items, def) {
        var g = grp(parent); if (text) lbl(g, text);
        var d = g.add("dropdownlist", undefined, items); d.selection = (typeof def === "number") ? def : 0; d.preferredSize = [text ? 220 : FULL_W, ROW_H + 2];
        reg(key, function () { return d.selection ? d.selection.text : items[0]; },
            function (v) { var i; for (i = 0; i < items.length; i++) { if (items[i] === v) d.selection = i; } });
        return d;
    }
    function sld(parent, key, text, min, max, def, dec) {
        var g = grp(parent); lbl(g, text);
        var s = g.add("slider", undefined, def, min, max); s.preferredSize = [150, ROW_H];
        var e = g.add("edittext", undefined, String(def)); e.preferredSize = [56, ROW_H];
        function sync() { e.text = String(rnd(s.value, dec)); }
        s.onChanging = sync; s.onChange = sync;
        e.onChange = function () { var v = parseFloat(e.text); if (isNaN(v)) v = def; v = clamp(v, min, max); s.value = v; e.text = String(rnd(v, dec)); };
        reg(key, function () { var v = parseFloat(e.text); return isNaN(v) ? def : clamp(v, min, max); },
            function (v) { v = clamp(Number(v), min, max); s.value = v; e.text = String(rnd(v, dec)); });
        return s;
    }
    function numf(parent, key, text, def, min, max, dec) {
        var g = grp(parent); lbl(g, text);
        var e = g.add("edittext", undefined, String(def)); e.preferredSize = [80, ROW_H];
        function get() { var v = parseFloat(e.text); if (isNaN(v)) v = def; return clamp(v, min, max); }
        e.onChange = function () { e.text = String(rnd(get(), dec)); };
        reg(key, get, function (v) { e.text = String(rnd(Number(v), dec)); });
        return e;
    }
    function txtf(parent, key, text, def) {
        var g = grp(parent); lbl(g, text);
        var e = g.add("edittext", undefined, def); e.preferredSize = [220, ROW_H];
        reg(key, function () { return e.text; }, function (v) { e.text = String(v); });
        return e;
    }
    function txta(parent, key, def) {
        var e = parent.add("edittext", undefined, def, { multiline: true, scrolling: true });
        e.preferredSize = [FULL_W, 72];
        reg(key, function () { return e.text; }, function (v) { e.text = String(v); });
        return e;
    }
    var PALETTE = [["White", "#FFFFFF"], ["Black", "#000000"], ["Red", "#FF3B30"], ["Orange", "#FF9500"], ["Yellow", "#FFD60A"], ["Lime", "#A6E22E"], ["Green", "#34C759"],
                   ["Mint", "#00E5B0"], ["Cyan", "#00D4FF"], ["Sky Blue", "#3EA6FF"], ["Blue", "#2F5BFF"], ["Indigo", "#5856D6"], ["Purple", "#AF52DE"], ["Magenta", "#FF2D9B"],
                   ["Pink", "#FF7BC6"], ["Hot Pink", "#FF1493"], ["Gold", "#FFC83D"], ["Copper", "#D9824F"], ["Silver", "#C7CCD6"], ["Charcoal", "#2B2D33"], ["Navy", "#0B1F4B"],
                   ["Crimson", "#B0102B"], ["Teal", "#0E8C8C"], ["Coral", "#FF6F61"], ["Cream", "#FFF4D6"], ["Brown", "#7A4A21"]];
    function parseHex(s) {
        s = trim(String(s)).replace(/^#/, "");
        if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
        if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
        return [parseInt(s.substr(0, 2), 16) / 255, parseInt(s.substr(2, 2), 16) / 255, parseInt(s.substr(4, 2), 16) / 255];
    }
    function toHex(c) {
        function h(v) { var x = Math.round(clamp(v, 0, 1) * 255).toString(16); return (x.length < 2 ? "0" : "") + x; }
        return "#" + (h(c[0]) + h(c[1]) + h(c[2])).toUpperCase();
    }
    // Colour field that never depends on a system colour dialog: hex box + named palette (+ optional picker if the host has one).
    function colf(parent, key, text, def) {
        var cur = [def[0], def[1], def[2]], g1 = grp(parent), i;
        lbl(g1, text);
        var he = g1.add("edittext", undefined, toHex(cur)); he.preferredSize = [86, ROW_H];
        var sw = g1.add("statictext", undefined, "#####"); sw.preferredSize = [60, ROW_H]; boldFont(sw, 14);
        function repaint() { he.text = toHex(cur); paint(sw, cur); }
        he.onChange = function () { var c = parseHex(he.text); if (c) cur = c; repaint(); };
        var g2 = grp(parent); lbl(g2, "");
        var names = ["Palette..."];
        for (i = 0; i < PALETTE.length; i++) names.push(PALETTE[i][0]);
        var pd = g2.add("dropdownlist", undefined, names); pd.selection = 0; pd.preferredSize = [150, ROW_H + 2];
        pd.onChange = function () {
            if (pd.selection && pd.selection.index > 0) { cur = parseHex(PALETTE[pd.selection.index - 1][1]); repaint(); pd.selection = 0; }
        };
        var hasPicker = false;
        try { hasPicker = (typeof $ !== "undefined" && $ && typeof $.colorPicker === "function"); } catch (e0) {}
        if (hasPicker) {
            var pb = g2.add("button", undefined, "Picker"); pb.preferredSize = [70, 26];
            pb.onClick = function () {
                try {
                    var init = (Math.round(cur[0] * 255) << 16) | (Math.round(cur[1] * 255) << 8) | Math.round(cur[2] * 255);
                    var c = $.colorPicker(init);
                    if (typeof c === "number" && c >= 0) { cur = [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]; repaint(); }
                } catch (e1) {}
            };
        }
        repaint();
        reg(key, function () { return [cur[0], cur[1], cur[2]]; }, function (v) { cur = [v[0], v[1], v[2]]; repaint(); });
    }
    function rainbow(parent) {
        var cols = [[1, 0.25, 0.35], [1, 0.55, 0.2], [1, 0.85, 0.2], [0.4, 0.9, 0.45], [0.25, 0.82, 1], [0.45, 0.5, 1], [0.76, 0.5, 1], [1, 0.4, 0.8]], i;
        var g = grp(parent); g.spacing = 0;
        for (i = 0; i < cols.length; i++) { var s = g.add("statictext", undefined, "====="); s.preferredSize = [44, 14]; boldFont(s, 12); paint(s, cols[i]); }
    }

    // dropdown + one visible page at a time (keeps every tab short)
    function pages(parent, names) {
        var dd = parent.add("dropdownlist", undefined, names); dd.selection = 0; dd.preferredSize = [FULL_W, ROW_H + 4];
        var ddCol = CUR_ACC;
        overlay(dd, function (g, w, h) { grect(g, 0, 0, w, 1, ddCol, 0.9); grect(g, 0, h - 1, w, 1, ddCol, 0.9); grect(g, 0, 0, 3, h, ddCol, 1); });
        var st = parent.add("group"); st.orientation = "stack"; st.alignChildren = ["left", "top"]; st.margins = 0;
        var out = [], i;
        for (i = 0; i < names.length; i++) {
            var pg = st.add("group"); pg.orientation = "column"; pg.alignChildren = ["left", "top"]; pg.spacing = 6; pg.margins = [0, 6, 0, 0];
            pg.visible = (i === 0); out.push(pg);
        }
        dd.onChange = function () { var k; for (k = 0; k < out.length; k++) out[k].visible = (dd.selection && dd.selection.index === k); };
        return out;
    }
    function presetList(parent, key, list, h) {
        var names = [], items = [], i;
        for (i = 0; i < list.length; i++) { names.push(list[i].name); items.push(list[i].name + "  \u00B7  " + list[i].cat); }
        var lb = parent.add("listbox", undefined, items); lb.preferredSize = [FULL_W, h || 190]; lb.selection = 0;
        reg(key, function () { return lb.selection ? String(lb.selection.text).split("  \u00B7  ")[0] : names[0]; },
            function (v) { for (i = 0; i < names.length; i++) { if (names[i] === v) lb.selection = i; } });
        return lb;
    }
    function animControls(parent, p, is2D) {
        sld(parent, p + "_dur", "Intro duration (s)", 0.05, 5, 0.6, 2);
        sld(parent, p + "_odur", "Outro duration (s)", 0.05, 5, 0.5, 2);
        sld(parent, p + "_stag", "Stagger (s)", 0, 1, 0.06, 3);
        ddl(parent, p + "_by", "Split text by", ["Preset default", "Whole", "Character", "Word", "Line"], 0);
        ddl(parent, p + "_ease", "Easing", ["Preset default", "Smooth", "Expo Out", "Back / Overshoot", "Bounce", "Elastic", "Spring"], 0);
        if (is2D) {
            ddl(parent, p + "_dir", "Wipe / slide direction", ["Left to Right", "Right to Left", "Top to Bottom", "Bottom to Top"], 0);
            colf(parent, p + "_accent", "Accent color", [1, 0.82, 0.2]);
        }
    }
    function nameList(parent, key, names, h) {
        var lb = parent.add("listbox", undefined, names); lb.preferredSize = [FULL_W, h || 150]; lb.selection = 0;
        reg(key, function () { return lb.selection ? String(lb.selection.text) : names[0]; },
            function (v) { var i; for (i = 0; i < names.length; i++) { if (names[i] === v) lb.selection = i; } });
        return lb;
    }

    /* ======================================================================
       7.  BUILD THE PANEL
       ====================================================================== */
    function buildUI() {
        win = (thisObj instanceof Panel) ? thisObj : new Window("palette", TC.NAME, undefined, { resizeable: true });
        win.orientation = "column"; win.alignChildren = ["left", "top"]; win.margins = 12; win.spacing = 8;

        var banner = win.add("statictext", undefined, "   TextCraft");
        banner.preferredSize = [360, 52]; boldFont(banner, 20); paint(banner, [1, 1, 1]);
        var bannerCols = [[0.1, 0.9, 1], [0.35, 0.55, 1], [0.7, 0.4, 1], [1, 0.3, 0.8], [1, 0.55, 0.35]];
        overlay(banner, function (g, w, h) {
            var k, N = 60, x, idx, f, c, nseg = bannerCols.length - 1, ph = (new Date().getTime() / 30) % (w + 60);
            grect(g, 0, 0, w, h, [0.02, 0.04, 0.12], 0.8);
            for (k = 0; k < h; k += 4) grect(g, 0, k, w, 1, [0.4, 0.8, 1], 0.06);        // scanlines
            grect(g, 0, 0, w, Math.floor(h / 2), [1, 1, 1], 0.08);                         // gloss
            for (k = 0; k < N; k++) {
                x = (k / (N - 1)) * nseg; idx = Math.min(nseg - 1, Math.floor(x)); f = x - idx;
                c = mixC(bannerCols[idx], bannerCols[idx + 1], f);
                grect(g, k * w / N, h - 5, w / N + 1, 5, c, 1);
            }
            brackets(g, w, h, [0.2, 0.9, 1], 14);
            grect(g, ph - 60, h - 5, 40, 5, [1, 1, 1], 0.55);                              // moving shine
        });

        var navLabels = ["CREATE", "2D ANIM", "3D STUDIO", "PRESETS"];
        var tabCols = [COL.create, COL.d2, COL.d3, COL.pre], activeTab = 0;
        var navRow = grp(win), navBtns = [], i;
        var host = win.add("group"); host.orientation = "stack"; host.alignChildren = ["left", "top"]; host.margins = 0;
        overlay(host, function (g, w, h) { grect(g, 0, 0, w, h, [0.03, 0.05, 0.14], 0.28); });
        var tabs = [];
        for (i = 0; i < 4; i++) {
            var tg = host.add("group"); tg.orientation = "column"; tg.alignChildren = ["left", "top"]; tg.spacing = 6; tg.margins = 0;
            tg.visible = (i === 0); tabs.push(tg);
        }
        function showTab(k) {
            var j; activeTab = k;
            if (typeof tutG !== "undefined" && tutG) tutG.visible = false;
            for (j = 0; j < tabs.length; j++) { tabs[j].visible = (j === k); navBtns[j].text = navLabels[j]; }
        }
        for (i = 0; i < 4; i++) {
            (function (k) {
                var b = navRow.add("button", undefined, navLabels[k]); b.preferredSize = [84, 36]; navBtns.push(b);
                overlay(b, function (g, w, h) {
                    var col = tabCols[k];
                    if (activeTab === k) { glass(g, w, h, col, 0.62); }
                    else { grect(g, 0, 0, w, h, [0.03, 0.05, 0.13], 0.6); grect(g, 0, 0, w, Math.floor(h / 2), [1, 1, 1], 0.05); grect(g, 0, h - 2, w, 2, col, 0.6); }
                });
                b.onClick = function () { showTab(k); };
            })(i);
        }
        showTab(0);
        /* ---------------- first-run tutorial ---------------- */
        var TUT = [
            { t: "01  WELCOME", l: ["TextCraft turns plain text into animated 2D",
                "and real 3D titles.", "", "Four tabs run along the top:",
                "  CREATE     write, style and split text", "  2D ANIM    intros, outros, combos, loops",
                "  3D STUDIO  depth, materials, lights, motion", "  PRESETS    save, share and utilities", "", "This tour takes about a minute."] },
            { t: "02  CREATE TEXT", l: ["Open CREATE, then the Text page.", "",
                "- Type your words, press Create Text Layer.", "- Style page: 83 fonts, weight, size, colors,",
                "  stroke and alignment.", "- Colors: type a hex like #FF9500 or use",
                "  the Palette dropdown.", "- Split cuts text into Character, Word or",
                "  Line layers so each piece can move."] },
            { t: "03  2D MOTION", l: ["Open 2D ANIM and choose a page:", "",
                "- Intro   plays when the layer starts", "- Outro   plays at the end of the layer",
                "- Combo   an intro plus a different outro", "- Loop    keeps running the whole layer", "",
                "Select a text layer (or none for new text),", "pick a preset, press Apply."] },
            { t: "04  TIMING & LOOK", l: ["On 2D ANIM > Timing & Look you control:", "",
                "- Intro and outro duration", "- Stagger: the delay between pieces",
                "- Split by: Character, Word, Line, Whole", "- Easing: bounce, elastic, spring and more",
                "- Direction and accent color", "", "Presets already pick good defaults."] },
            { t: "05  3D STUDIO", l: ["Open 3D STUDIO > Make 3D.", "",
                "- Pick a 3D Look, then BUILD 3D TEXT.", "- Depth & Bevel, Materials, Lighting and",
                "  Camera & Pose fine-tune the result.", "- 3D presets live on the Intro, Outro,",
                "  Combo and Loop pages.", "", "Every piece is a real 3D layer."] },
            { t: "06  STAY FAST", l: ["Depth uses extra layers, so:", "",
                "- Keep Letter depth quality on Draft while", "  you animate (3D Timing page).",
                "- Use Balanced or High for short titles.", "- Split by Word or Line for long text.",
                "- If the app slows down, press Undo and", "  lower the depth quality."] },
            { t: "07  PRESETS & TOOLS", l: ["Open the PRESETS tab.", "",
                "- Save Current Setup stores your style,", "  2D and 3D settings under a name.",
                "- Export / Import JSON shares presets.", "- Utilities: Center Anchor, Auto-Fit to width,",
                "  Reverse Animation, Clear TextCraft Effects.", "", "Clear restores the original text."] },
            { t: "08  READY", l: ["Quick reminders:", "",
                "- Every action is one undo step.", "- To edit the words: Clear TextCraft Effects,",
                "  change the text, apply again.", "- Outros finish at the layer's end: trim it.",
                "- Replay this tour: PRESETS > Quick Guide >", "  Replay the Tutorial.", "", "Have fun creating!"] }
        ];
        var tutIdx = 0;
        var tutG = host.add("group"); tutG.orientation = "column"; tutG.alignChildren = ["left", "top"]; tutG.spacing = 4; tutG.margins = [10, 10, 10, 10]; tutG.visible = false;
        overlay(tutG, function (g, w, h) {
            var col = tabCols[tutIdx % 4];
            grect(g, 0, 0, w, h, [0.02, 0.04, 0.12], 0.6);
            var k; for (k = 0; k < h; k += 6) grect(g, 0, k, w, 1, [0.4, 0.8, 1], 0.04);
            brackets(g, w, h, col, 18);
        });
        var tutTitle = tutG.add("statictext", undefined, ""); tutTitle.preferredSize = [FULL_W, 38]; boldFont(tutTitle, 17); paint(tutTitle, [1, 1, 1]);
        overlay(tutTitle, function (g, w, h) {
            var col = tabCols[tutIdx % 4], sweep = (new Date().getTime() / 25) % (w + 80);
            glass(g, w, h, col, 0.34);
            grect(g, sweep - 80, 0, 36, h, [1, 1, 1], 0.12);
        });
        var tutProg = tutG.add("statictext", undefined, " "); tutProg.preferredSize = [FULL_W, 10];
        overlay(tutProg, function (g, w, h) {
            var n = TUT.length, k, sw = (w - (n - 1) * 4) / n, col;
            for (k = 0; k < n; k++) {
                col = tabCols[k % 4];
                if (k < tutIdx) grect(g, k * (sw + 4), 2, sw, h - 4, col, 0.9);
                else if (k === tutIdx) { grect(g, k * (sw + 4), 0, sw, h, col, 1); grect(g, k * (sw + 4), 0, sw, Math.floor(h / 2), [1, 1, 1], 0.35); }
                else grect(g, k * (sw + 4), 3, sw, h - 6, [0.5, 0.55, 0.7], 0.25);
            }
        });
        var tutLines = [], ti2;
        for (ti2 = 0; ti2 < 10; ti2++) { var tl = tutG.add("statictext", undefined, ""); tl.preferredSize = [FULL_W, 20]; paint(tl, [0.82, 0.9, 1]); tutLines.push(tl); }
        var tutCount = tutG.add("statictext", undefined, ""); tutCount.preferredSize = [FULL_W, 20]; paint(tutCount, COL.dim);
        var tutRow = grp(tutG);
        function tutShow(i) {
            var k, st = TUT[i];
            tutIdx = i;
            tutTitle.text = "   " + st.t;
            for (k = 0; k < tutLines.length; k++) tutLines[k].text = st.l[k] || "";
            tutCount.text = "STEP " + (i + 1) + " / " + TUT.length;
            tNext.text = (i === TUT.length - 1) ? "START CREATING" : "NEXT";
        }
        function tutClose() {
            try { app.settings.saveSetting(TC.STORE, "tutorialSeen", "1"); } catch (e) {}
            tutG.visible = false; showTab(0);
        }
        var tBack = btn(tutRow, "BACK", function () { if (tutIdx > 0) tutShow(tutIdx - 1); }, 80);
        var tNext = btnP(tutRow, "NEXT", function () { if (tutIdx < TUT.length - 1) tutShow(tutIdx + 1); else tutClose(); }, 150);
        btn(tutRow, "SKIP", tutClose, 80);
        function openTutorial() {
            var j; for (j = 0; j < tabs.length; j++) tabs[j].visible = false;
            tutG.visible = true; tutShow(0);
        }
        function tutorialSeen() {
            try { return app.settings.haveSetting(TC.STORE, "tutorialSeen"); } catch (e) { return false; }
        }

        CUR_ACC = COL.create;

        var p1 = pages(tabs[0], ["Text", "Style", "Background Plate", "Find & Case", "Counter"]);
        CUR_ACC = COL.d2;
        var p2 = pages(tabs[1], ["Intro", "Outro", "Combo", "Loop", "Timing & Look"]);
        CUR_ACC = COL.d3;
        var p3 = pages(tabs[2], ["Make 3D", "Depth & Bevel", "Materials", "Lighting", "Camera & Pose", "Intro", "Outro", "Combo", "Loop", "3D Timing", "Motion Builder"]);
        CUR_ACC = COL.pre;
        var p4 = pages(tabs[3], ["My Presets", "Utilities", "Quick Guide"]);
        var s, g;

        /* ---------------- TAB 1 : CREATE & STYLE ---------------- */
        CUR_ACC = COL.create;
        s = p1[0];
        head(s, "Text generator", COL.create);
        txta(s, "tx_text", "Your text here");
        btnP(s, "Create Text Layer  (playhead, comp center)", function () {
            run("Create Text", false, function (comp) {
                var str = V("tx_text"); if (!trim(str)) { msg("Type some text first."); return; }
                selectOnly(comp, [createTextLayer(comp, str, getStyle())]);
            });
        });
        head(s, "Split text", COL.create);
        ddl(s, "tx_split", "Split into", ["Character", "Word", "Line"], 1);
        btnP(s, "Split Selected Text into Parented Layers", function () {
            run("Split Text", false, function (comp) {
                var srcs = selectedTextLayers(comp, true), k, made = [];
                if (!srcs.length) { msg("Select a text layer first."); return; }
                for (k = 0; k < srcs.length; k++) {
                    var g2 = prepareTarget(comp, srcs[k], V("tx_split"), false);
                    if (g2) { var j; for (j = 0; j < g2.units.length; j++) made.push(g2.units[j].l); }
                }
                if (made.length) selectOnly(comp, made);
            });
        });
        note(s, "Each piece is its own layer, parented to a group null.");

        s = p1[1];
        head(s, "Font", COL.create);
        var fr = grp(s); lbl(fr, "Font name");
        var fe = fr.add("edittext", undefined, "Arial"); fe.preferredSize = [236, ROW_H];
        reg("st_font", function () { return fe.text; }, function (v) { fe.text = String(v); });
        var fitems = [], fi, fc;
        for (fc = 0; fc < FONT_CATS.length; fc++) { for (fi = 0; fi < FONT_CATS[fc][1].length; fi++) fitems.push(FONT_CATS[fc][1][fi] + "  \u00B7  " + FONT_CATS[fc][0]); }
        var flb = s.add("listbox", undefined, fitems); flb.preferredSize = [FULL_W, 132];
        flb.onChange = function () { if (flb.selection) fe.text = String(flb.selection.text).split("  \u00B7  ")[0]; };
        note(s, fitems.length + " fonts. Google/system fonts must be installed. Type =PostScriptName to force one.");
        ddl(s, "st_weight", "Weight", ["Light", "Regular", "Medium", "Bold", "Black"], 1);
        sld(s, "st_size", "Size (px)", 8, 600, 110, 0);
        sld(s, "st_tracking", "Tracking", -200, 1000, 0, 0);
        sld(s, "st_leading", "Leading (0=auto)", 0, 600, 0, 0);
        ddl(s, "st_align", "Alignment", ["Left", "Center", "Right"], 1);
        colf(s, "st_fill", "Fill color", [1, 1, 1]);
        colf(s, "st_stroke", "Stroke color", [0, 0, 0]);
        sld(s, "st_strokeW", "Stroke width", 0, 40, 0, 1);
        g = grp(s);
        btn(g, "Apply to Selection", function () {
            run("Apply Style", true, function (comp, layers) { var k, st = getStyle(); for (k = 0; k < layers.length; k++) styleLayer(layers[k], st); });
        }, 166);
        btn(g, "Pick from Selection", function () {
            var comp = getComp(); if (!comp) return;
            var ls = selectedTextLayers(comp); if (!ls.length) return;
            var td = getDoc(ls[0]);
            try { REG.st_font.set("=" + td.font); REG.st_weight.set("Regular"); REG.st_size.set(td.fontSize); REG.st_tracking.set(td.tracking); } catch (e2) {}
            try { REG.st_fill.set(td.fillColor); } catch (e3) {}
            try { REG.st_stroke.set(td.strokeColor); REG.st_strokeW.set(td.applyStroke ? td.strokeWidth : 0); } catch (e4) {}
            try { var j = td.justification; REG.st_align.set(j == ParagraphJustification.CENTER_JUSTIFY ? "Center" : (j == ParagraphJustification.RIGHT_JUSTIFY ? "Right" : "Left")); } catch (e5) {}
            try { REG.st_leading.set(td.autoLeading ? 0 : td.leading); } catch (e6) {}
        }, 166);

        s = p1[2];
        head(s, "Auto background box", COL.create);
        sld(s, "st_padX", "Padding X", 0, 300, 40, 0);
        sld(s, "st_padY", "Padding Y", 0, 300, 24, 0);
        sld(s, "st_radius", "Corner radius", 0, 300, 20, 0);
        sld(s, "st_boxOpacity", "Box opacity", 0, 100, 90, 0);
        colf(s, "st_boxColor", "Box color", [0.05, 0.05, 0.07]);
        chk(s, "st_boxLive", "Live: padding / radius sliders on the box layer", true);
        btnP(s, "Add Background Box to Selected Text", function () {
            run("Auto Background Box", true, function (comp, layers) {
                var k;
                for (k = 0; k < layers.length; k++) {
                    addBox(comp, layers[k], { padX: V("st_padX"), padY: V("st_padY"), radius: V("st_radius"), color: V("st_boxColor"), opacity: V("st_boxOpacity"), live: V("st_boxLive") });
                }
            });
        });

        s = p1[3];
        head(s, "Batch find & replace", COL.create);
        txtf(s, "tx_find", "Find", ""); txtf(s, "tx_repl", "Replace with", "");
        chk(s, "tx_matchCase", "Match case", false);
        btnP(s, "Replace All  (selection, or every text layer)", function () {
            var comp = getComp(); if (!comp) return;
            var find = V("tx_find"); if (!find) { msg("Enter the text to find."); return; }
            var ls = selectedTextLayers(comp, true), k;
            if (!ls.length) { for (k = 1; k <= comp.numLayers; k++) { if (comp.layer(k) instanceof TextLayer) ls.push(comp.layer(k)); } }
            if (!ls.length) { msg("This composition has no text layers."); return; }
            var re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), V("tx_matchCase") ? "g" : "gi"), rep = V("tx_repl"), hits = 0, lay = 0;
            app.beginUndoGroup(TC.NAME + ": Find & Replace");
            try {
                for (k = 0; k < ls.length; k++) {
                    var before = hits;
                    transformText(ls[k], function (t) { return t.replace(re, function () { hits++; return rep; }); });
                    if (hits > before) lay++;
                }
            } catch (e) { msg("Find & Replace failed: " + e.toString()); } finally { app.endUndoGroup(); }
            msg(hits ? ("Replaced " + hits + " occurrence(s) in " + lay + " layer(s).") : "No matches found.");
        });
        head(s, "Case switcher", COL.create);
        g = grp(s);
        btn(g, "UPPERCASE", function () { run("Uppercase", true, function (c, ls) { var k; for (k = 0; k < ls.length; k++) transformText(ls[k], function (t) { return t.toUpperCase(); }); }); }, 108);
        btn(g, "lowercase", function () { run("Lowercase", true, function (c, ls) { var k; for (k = 0; k < ls.length; k++) transformText(ls[k], function (t) { return t.toLowerCase(); }); }); }, 108);
        btn(g, "Title Case", function () { run("Title Case", true, function (c, ls) { var k; for (k = 0; k < ls.length; k++) transformText(ls[k], titleCase); }); }, 108);

        s = p1[4];
        head(s, "Number / timer counter", COL.create);
        ddl(s, "ct_mode", "Mode", ["Number", "Timer (mm:ss)", "Timer (hh:mm:ss)"], 0);
        numf(s, "ct_start", "Start value", 0, -1e9, 1e9, 2);
        numf(s, "ct_end", "End value", 1000, -1e9, 1e9, 2);
        numf(s, "ct_dur", "Duration (s)", 3, 0.05, 600, 2);
        numf(s, "ct_dec", "Decimals", 0, 0, 6, 0);
        txtf(s, "ct_pre", "Prefix", ""); txtf(s, "ct_suf", "Suffix", "");
        chk(s, "ct_thou", "Thousands separator", true);
        ddl(s, "ct_ease", "Easing", ["Linear", "Smooth", "Expo Out"], 2);
        btnP(s, "Create Counter Layer", function () {
            run("Create Counter", false, function (comp) {
                var l = createTextLayer(comp, "0", getStyle());
                var c = { mode: V("ct_mode"), start: V("ct_start"), end: V("ct_end"), dur: V("ct_dur"), dec: V("ct_dec"), pre: V("ct_pre"), suf: V("ct_suf"), thou: V("ct_thou"), ease: V("ct_ease") };
                l.name = "Counter";
                setSrcExpr(l, counterExpr(c));
                centerAnchor(l);
                xform(l).property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
                selectOnly(comp, [l]);
            });
        });

        /* ---------------- TAB 2 : 2D ANIMATIONS ---------------- */
        CUR_ACC = COL.d2;
        s = p2[0];
        head(s, "2D intros  (" + M2.motion.length + ")", COL.d2);
        presetList(s, "a2_intro", M2.motion, 236);
        btnP(s, "Apply as INTRO  (plays at the start)", function () { doMode(false, "intro", "a2_intro"); });
        note(s, "Tune speed, direction and color on Timing & Look.");
        s = p2[1];
        head(s, "2D outros  (" + M2.motion.length + ")", COL.d2);
        presetList(s, "a2_outro", M2.motion, 236);
        btnP(s, "Apply as OUTRO  (plays at the end)", function () { doMode(false, "outro", "a2_outro"); });
        note(s, "The outro finishes at the layer's end. Trim the layer to place it.");
        s = p2[2];
        head(s, "2D combos  (intro + outro)", COL.d2);
        nameList(s, "a2_combo", comboNames(COMBOS_2D), 150);
        btnP(s, "Apply Combo", function () { doCombo(false); });
        head(s, "Build your own combo", COL.d2);
        ddl(s, "a2_cin", "Intro", M2.names, 0);
        ddl(s, "a2_cout", "Outro", M2.names, 1);
        btnP(s, "Apply My Combo", function () { doCustomCombo(false); });
        s = p2[3];
        head(s, "2D loops  (" + M2.loop.length + ")", COL.d2);
        presetList(s, "a2_loop", M2.loop, 190);
        btnP(s, "Apply as LOOP  (runs the whole layer)", function () { doMode(false, "loop", "a2_loop"); });
        s = p2[4];
        head(s, "Timing & look", COL.d2);
        animControls(s, "a2", true);

        /* ---------------- TAB 3 : 3D STUDIO ---------------- */
        CUR_ACC = COL.d3;
        s = p3[0];
        head(s, "3D look + build", COL.d3);
        var looksNames = [], lk;
        for (lk in LOOKS) { if (LOOKS.hasOwnProperty(lk)) looksNames.push(lk); }
        ddl(s, "d3_look", "3D look", looksNames, 0);
        btn(s, "Load Look into the Controls", function () { var nm = V("d3_look"); if (LOOKS[nm]) applyValues(LOOKS[nm]); });
        chk(s, "d3_rig", "Also build camera rig + lights", true);
        ddl(s, "d3_makeQ", "Depth quality", Q_NAMES, 1);
        btnP(s, "BUILD 3D TEXT  (selected, or new text)", doMake3D);
        note(s, "Draft = fastest, Balanced = good, High = slow (short text).");
        note(s, "Depth, material, lights and camera pages tune the look.");

        s = p3[1];
        head(s, "Depth & bevel", COL.d3);
        ddl(s, "d3_mode", "Depth style", ["Layered (works everywhere)", "Native extrusion (Advanced 3D)", "Layered + Native"], 0);
        sld(s, "d3_depth", "Extrusion depth", 0, 400, 60, 0);
        sld(s, "d3_slices", "Depth layers", 3, 40, 12, 0);
        ddl(s, "d3_bevelStyle", "Bevel style", ["None", "Angular", "Concave", "Convex"], 3);
        sld(s, "d3_bevel", "Bevel size (px)", 0, 30, 3, 1);
        head(s, "Shadow", COL.d3);
        chk(s, "d3_shadow", "Drop shadow behind the text", true);
        sld(s, "d3_shOp", "Shadow opacity", 0, 100, 40, 0);
        sld(s, "d3_shBlur", "Shadow blur", 0, 80, 14, 0);
        sld(s, "d3_shDist", "Shadow distance", 0, 250, 30, 0);
        sld(s, "d3_shAng", "Shadow angle", -180, 180, 45, 0);
        btnP(s, "Build / Rebuild 3D Text", doMake3D);

        s = p3[2];
        head(s, "Materials", COL.d3);
        var mdd = ddl(s, "d3_material", "Material", MATERIAL_NAMES, 1);
        mdd.onChange = function () { var m = mdd.selection ? MATERIALS[mdd.selection.text] : null; if (m && REG.d3_sheen) { try { REG.d3_sheen.set(m.sheen); } catch (e) {} } };
        chk(s, "d3_keepFill", "Keep my text fill color on the face", false);
        colf(s, "d3_color", "Neon / tint color", [0.1, 1, 0.85]);
        chk(s, "d3_edgeAuto", "Edge color follows the material", true);
        colf(s, "d3_edge", "Custom edge color", [0.3, 0.3, 0.35]);
        sld(s, "d3_sheen", "Gloss highlight", 0, 100, 45, 0);
        btnP(s, "Build / Rebuild 3D Text", doMake3D);

        s = p3[3];
        head(s, "Lighting", COL.d3);
        sld(s, "d3_keyI", "Key intensity", 0, 300, 90, 0);
        sld(s, "d3_keyAz", "Key angle (left/right)", -180, 180, -35, 0);
        sld(s, "d3_keyEl", "Key height", -20, 85, 40, 0);
        colf(s, "d3_keyCol", "Key color", [1, 0.95, 0.88]);
        sld(s, "d3_fillI", "Fill intensity", 0, 200, 40, 0);
        colf(s, "d3_fillCol", "Fill color", [0.7, 0.8, 1]);
        sld(s, "d3_rimI", "Rim intensity", 0, 300, 70, 0);
        sld(s, "d3_ambI", "Ambient", 0, 100, 55, 0);
        chk(s, "d3_lightShadows", "Key light casts shadows", true);
        btnP(s, "Build / Update Lights", doLights);

        s = p3[4];
        head(s, "Camera & pose", COL.d3);
        sld(s, "d3_camAz", "Camera orbit (Y)", -90, 90, 0, 0);
        sld(s, "d3_camEl", "Camera tilt (X)", -60, 60, 0, 0);
        sld(s, "d3_camDist", "Camera distance", 0.4, 3, 1, 2);
        btnP(s, "Build / Update Camera Rig", doCamera);
        sld(s, "d3_poseX", "Text tilt X", -180, 180, 0, 0);
        sld(s, "d3_poseY", "Text turn Y", -180, 180, 0, 0);
        sld(s, "d3_poseZ", "Text roll Z", -180, 180, 0, 0);
        btnP(s, "Apply Pose to Selected Text", doPose);

        s = p3[5];
        head(s, "3D intros  (" + M3.motion.length + ")", COL.d3);
        presetList(s, "a3_intro", M3.motion, 236);
        btnP(s, "Apply as INTRO", function () { doMode(true, "intro", "a3_intro"); });
        s = p3[6];
        head(s, "3D outros  (" + M3.motion.length + ")", COL.d3);
        presetList(s, "a3_outro", M3.motion, 236);
        btnP(s, "Apply as OUTRO", function () { doMode(true, "outro", "a3_outro"); });
        note(s, "The outro finishes at the layer's end. Trim the layer to place it.");
        s = p3[7];
        head(s, "3D combos  (intro + outro)", COL.d3);
        nameList(s, "a3_combo", comboNames(COMBOS_3D), 150);
        btnP(s, "Apply Combo", function () { doCombo(true); });
        head(s, "Build your own combo", COL.d3);
        ddl(s, "a3_cin", "Intro", M3.names, 0);
        ddl(s, "a3_cout", "Outro", M3.names, 1);
        btnP(s, "Apply My Combo", function () { doCustomCombo(true); });
        s = p3[8];
        head(s, "3D loops  (" + M3.loop.length + ")", COL.d3);
        presetList(s, "a3_loop", M3.loop, 190);
        btnP(s, "Apply as LOOP", function () { doMode(true, "loop", "a3_loop"); });
        s = p3[9];
        head(s, "3D timing", COL.d3);
        animControls(s, "a3", false);
        ddl(s, "d3_presetQ", "Letter depth quality", Q_NAMES, 0);
        chk(s, "d3_autocam", "Add a camera if the comp has none", true);
        note(s, "Draft = fastest (no depth layers). Raise only for short text.");

        s = p3[10];
        head(s, "Motion builder", COL.d3);
        g = grp(s); lbl(g, "", LBL_W); lbl(g, "Start", 84); lbl(g, "End", 84);
        function brow(text, key, ds, de, min, max) {
            var r = grp(s); lbl(r, text);
            var a = r.add("edittext", undefined, String(ds)); a.preferredSize = [84, ROW_H];
            var b = r.add("edittext", undefined, String(de)); b.preferredSize = [84, ROW_H];
            function mk(e, d) { return function () { var v = parseFloat(e.text); if (isNaN(v)) v = d; return clamp(v, min, max); }; }
            a.onChange = function () { a.text = String(rnd(mk(a, ds)(), 2)); };
            b.onChange = function () { b.text = String(rnd(mk(b, de)(), 2)); };
            reg("b_" + key + "S", mk(a, ds), function (v) { a.text = String(rnd(Number(v), 2)); });
            reg("b_" + key + "E", mk(b, de), function (v) { b.text = String(rnd(Number(v), 2)); });
        }
        brow("Position X", "px", 0, 0, -9999, 9999); brow("Position Y", "py", 0, 0, -9999, 9999); brow("Position Z", "pz", 600, 0, -9999, 9999);
        brow("Rotation X", "rx", 0, 0, -3600, 3600); brow("Rotation Y", "ry", 60, 0, -3600, 3600); brow("Rotation Z", "rz", 0, 0, -3600, 3600);
        brow("Scale %", "sc", 80, 100, 0, 2000); brow("Opacity %", "op", 0, 100, 0, 100);
        ddl(s, "b_by", "Split text by", ["Character", "Word", "Line", "Whole"], 0);
        numf(s, "b_stag", "Stagger (s)", 0.05, 0, 2, 3);
        chk(s, "b_spring", "Spring physics", true);
        numf(s, "b_freq", "Spring freq (Hz)", 2.2, 0.3, 10, 2);
        numf(s, "b_decay", "Spring damping", 6, 0.5, 30, 2);
        btnP(s, "Apply Custom 3D Animation", doCustom3D);

        /* ---------------- TAB 4 : MY PRESETS & UTILITIES ---------------- */
        CUR_ACC = COL.pre;
        s = p4[0];
        head(s, "Save & share", COL.pre);
        txtf(s, "p_name", "Preset name", "My Preset");
        g = grp(s); chk(g, "p_style", "Style", true, 80); chk(g, "p_2d", "2D Anim", true, 90); chk(g, "p_3d", "3D Studio", false, 100);
        ddl(s, "p_src2d", "2D type", ["Intro", "Outro", "Combo", "Loop"], 0);
        ddl(s, "p_src3d", "3D type", ["Intro", "Outro", "Combo", "Loop", "Custom Builder", "None"], 0);
        var list = s.add("listbox", undefined, []); list.preferredSize = [FULL_W, 96];
        function refreshList(sel) {
            var arr = loadPresets(), k;
            try { list.removeAll(); } catch (e) { try { while (list.items.length) list.remove(list.items[0]); } catch (e2) {} }
            for (k = 0; k < arr.length; k++) list.add("item", arr[k].name);
            if (arr.length) { var idx = 0; for (k = 0; k < arr.length; k++) { if (arr[k].name === sel) idx = k; } list.selection = idx; }
        }
        function selectedPreset() {
            var arr = loadPresets(); if (!list.selection) { msg("Select a preset in the list first."); return null; }
            var k; for (k = 0; k < arr.length; k++) { if (arr[k].name === list.selection.text) return arr[k]; }
            return null;
        }
        btnP(s, "Save Current Setup as Preset", function () {
            var name = trim(V("p_name")); if (!name) { msg("Give the preset a name."); return; }
            var scope = { style: V("p_style"), anim2d: V("p_2d"), d3: V("p_3d") };
            if (!scope.style && !scope.anim2d && !scope.d3) { msg("Tick at least one section to include."); return; }
            var arr = loadPresets(), k, rec = { name: name, scope: scope, src2d: V("p_src2d"), src3d: V("p_src3d"), values: collectValues(scope) }, done = false;
            for (k = 0; k < arr.length; k++) { if (arr[k].name === name) { arr[k] = rec; done = true; } }
            if (!done) arr.push(rec);
            if (savePresets(arr)) refreshList(name);
        });
        g = grp(s);
        btn(g, "Apply to Text", function () {
            var p = selectedPreset(); if (!p) return;
            applyValues(p.values || {});
            var sc = p.scope || {};
            if (sc.style) { run("Apply Saved Style", false, function (comp) { var ls = resolveTargets(comp), k; for (k = 0; k < ls.length; k++) styleLayer(ls[k], getStyle()); }); }
            if (sc.anim2d) doByMode(false, p.src2d || "Intro");
            if (sc.d3) { if (p.src3d === "Custom Builder") doCustom3D(); else if (p.src3d && p.src3d !== "None") doByMode(true, p.src3d); }
        }, 112);
        btn(g, "Load Settings", function () { var p = selectedPreset(); if (p) applyValues(p.values || {}); }, 112);
        btn(g, "Delete", function () {
            var p = selectedPreset(); if (!p) return;
            if (!confirm("Delete preset \"" + p.name + "\"?")) return;
            var arr = loadPresets(), k, out = [];
            for (k = 0; k < arr.length; k++) { if (arr[k].name !== p.name) out.push(arr[k]); }
            savePresets(out); refreshList();
        }, 108);
        g = grp(s);
        btn(g, "Export Selected", function () { var p = selectedPreset(); if (p) writeJSON(jstr([p])); }, 108);
        btn(g, "Export All", function () { var arr = loadPresets(); if (!arr.length) { msg("No presets to export."); return; } writeJSON(jstr(arr)); }, 108);
        btn(g, "Import JSON", function () {
            var f = File.openDialog("Import TextCraft presets", "JSON:*.json");
            if (!f) return;
            try {
                f.encoding = "UTF-8"; if (!f.open("r")) { msg("Could not read the file."); return; }
                var txt = f.read(); f.close();
                var data = jparse(txt); if (!(data instanceof Array)) data = [data];
                var arr = loadPresets(), added = 0, k, j, ex;
                for (k = 0; k < data.length; k++) {
                    var d = data[k]; if (!d || !d.name || !d.values) continue;
                    ex = false; for (j = 0; j < arr.length; j++) { if (arr[j].name === d.name) { arr[j] = d; ex = true; } }
                    if (!ex) arr.push(d); added++;
                }
                if (!added) { msg("No valid TextCraft presets found in that file."); return; }
                if (savePresets(arr)) { refreshList(); msg("Imported " + added + " preset(s)."); }
            } catch (e) { msg("Import failed: " + e.toString()); }
        }, 108);
        refreshList();

        s = p4[1];
        head(s, "Quick utilities", COL.pre);
        btnP(s, "Center Anchor Point", function () {
            run("Center Anchor Point", false, function (comp) {
                var ls = selectedAVLayers(comp), k, skipped = 0;
                for (k = 0; k < ls.length; k++) { if (!centerAnchor(ls[k])) skipped++; }
                if (skipped) msg(skipped + " layer(s) skipped (animated or expression-driven anchor/position).");
            });
        });
        numf(s, "u_margin", "Side margin %", 5, 0, 45, 1);
        chk(s, "u_center", "Center horizontally after fitting", true);
        btnP(s, "Auto-Fit Text to Comp Width", function () {
            run("Auto-Fit Text", true, function (comp, layers) {
                var k, pass, target = comp.width * (1 - 2 * V("u_margin") / 100);
                for (k = 0; k < layers.length; k++) {
                    var l = layers[k], sp = srcProp(l);
                    for (pass = 0; pass < 4; pass++) {
                        var r = l.sourceRectAtTime(comp.time, false), sc = xform(l).property("ADBE Scale").value[0] / 100, w = r.width * sc;
                        if (w <= 0) break;
                        var f = target / w; if (Math.abs(f - 1) < 0.002) break;
                        var td = sp.value; td.fontSize = clamp(td.fontSize * f, 1, 3000); sp.setValue(td);
                    }
                    if (V("u_center")) {
                        centerAnchor(l);
                        var po = xform(l).property("ADBE Position"), pv = po.value;
                        if (po.numKeys === 0) po.setValue(pv.length === 3 ? [comp.width / 2, pv[1], pv[2]] : [comp.width / 2, pv[1]]);
                    }
                }
            });
        });
        btnP(s, "Reverse Animation (keyframes + TextCraft)", function () {
            run("Reverse Animation", false, function (comp) {
                var ls = selectedAVLayers(comp), k, n = 0;
                for (k = 0; k < ls.length; k++) n += reverseLayer(comp, ls[k]);
                if (!n) msg("No keyframes or TextCraft animations found on the selected layer(s).");
            });
        });
        btnP(s, "Clear TextCraft Effects  (restores original text)", function () {
            run("Clear TextCraft Effects", false, function (comp) {
                var sel = comp.selectedLayers, k, n = 0, done = {};
                for (k = 0; k < sel.length; k++) {
                    var l = sel[k], gid = groupIdOf(l);
                    if (gid) { if (!done[gid]) { done[gid] = 1; var s0 = removeGroup(comp, gid); if (s0) { clearTC(comp, s0); n++; } } }
                    else if (l instanceof TextLayer) n += clearTC(comp, l);
                }
                if (!n) msg("No TextCraft effects found on the selected layer(s).");
            });
        });

        s = p4[2];
        head(s, "Quick guide", COL.pre);
        var tips = [
            "1. Create or select a text layer (Tab 1).",
            "2. 2D / 3D: pick Intro, Outro, Combo or Loop.",
            "3. Press Apply. Re-apply anytime: it replaces.",
            "4. Timing & Look: intro / outro duration,",
            "    stagger, easing, split mode, accent color.",
            "5. 3D Studio: pick a Look, tune Depth, Material,",
            "    Lighting, Camera, then Build 3D Text.",
            "6. To edit the words: Clear TextCraft Effects,",
            "    change the text, then apply again.",
            "Presets split text into layers on purpose.",
            "Each piece is a real layer you can edit."
        ], ti;
        for (ti = 0; ti < tips.length; ti++) note(s, tips[ti]);
        btnP(s, "Replay the Tutorial", function () { openTutorial(); });

        if (!tutorialSeen()) openTutorial();
        try { win.preferredSize = [380, -1]; } catch (e0) {}
        win.onResizing = win.onResize = function () { try { this.layout.resize(); } catch (e) {} };
        if (win instanceof Window) { win.center(); win.show(); } else { win.layout.layout(true); }
    }

    try { buildUI(); }
    catch (err) { alert("TextCraft could not build its panel:\n" + err.toString() + (err.line ? "\n(line " + err.line + ")" : ""), TC.NAME); }

})(this);
