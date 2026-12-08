/* KiraEndeks – istemci uygulaması */
(() => {
  "use strict";

  // ------------------------------------------------------------------ //
  // Yardımcılar
  // ------------------------------------------------------------------ //
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 });
  const tl = (v) => (v == null ? "–" : `${nf.format(v)} ₺`);
  const num = (v, d = 0) => (v == null ? "–" : new Intl.NumberFormat("tr-TR", { maximumFractionDigits: d }).format(v));
  const short = (v) => (v >= 1000 ? `${num(v / 1000, v >= 100000 ? 0 : 1)}B` : num(v));
  const trLower = (s) => s.toLocaleLowerCase("tr");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const C = { primary: "#ff0550", primarySoft: "rgba(255,5,80,.15)", blue: "#58b1ff", green: "#16b67a", dark: "#1a1a1a", grid: "#f0f0f2", muted: "#9a9a9a" };

  async function api(path, opts) {
    const r = await fetch(path, opts);
    if (!r.ok) {
      let msg = `Hata (${r.status})`;
      try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : msg; } catch (_) { /* yoksay */ }
      throw new Error(msg);
    }
    return r.json();
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("show"), 3200);
  }

  const hasChart = () => typeof window.Chart !== "undefined";
  const hasMap = () => typeof window.L !== "undefined";
  if (hasChart()) {
    Chart.defaults.font.family = "Inter, -apple-system, Segoe UI, Arial, sans-serif";
    Chart.defaults.color = "#777";
    Chart.defaults.plugins.legend.display = false;
    Chart.defaults.plugins.tooltip.backgroundColor = C.dark;
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
    Chart.defaults.maintainAspectRatio = false;
  }
  const charts = {};
  function chart(id, config) {
    if (!hasChart()) return;
    if (charts[id]) charts[id].destroy();
    charts[id] = new Chart(document.getElementById(id), config);
  }
  const gridScale = (extra = {}) => ({ grid: { color: C.grid }, border: { display: false }, ...extra });

  // Yaklaşık ilçe merkez koordinatları (harita için)
  const COORDS = {
    "Adalar": [40.876, 29.091], "Arnavutköy": [41.184, 28.740], "Ataşehir": [40.984, 29.107], "Avcılar": [40.979, 28.721],
    "Bahçelievler": [41.000, 28.861], "Bakırköy": [40.980, 28.872], "Bayrampaşa": [41.046, 28.900], "Bağcılar": [41.039, 28.856],
    "Başakşehir": [41.093, 28.802], "Beykoz": [41.134, 29.092], "Beylikdüzü": [40.982, 28.640], "Beyoğlu": [41.037, 28.977],
    "Beşiktaş": [41.043, 29.007], "Büyükçekmece": [41.021, 28.585], "Esenler": [41.043, 28.876], "Esenyurt": [41.034, 28.680],
    "Eyüpsultan": [41.047, 28.934], "Fatih": [41.019, 28.940], "Gaziosmanpaşa": [41.063, 28.912], "Güngören": [41.022, 28.873],
    "Kadıköy": [40.990, 29.029], "Kartal": [40.890, 29.190], "Kağıthane": [41.079, 28.972], "Küçükçekmece": [41.000, 28.780],
    "Maltepe": [40.935, 29.130], "Pendik": [40.877, 29.258], "Sancaktepe": [41.000, 29.230], "Sarıyer": [41.167, 29.050],
    "Silivri": [41.073, 28.246], "Sultanbeyli": [40.966, 29.270], "Sultangazi": [41.106, 28.867], "Tuzla": [40.816, 29.300],
    "Zeytinburnu": [40.994, 28.904], "Çatalca": [41.143, 28.461], "Çekmeköy": [41.035, 29.178], "Ümraniye": [41.016, 29.125],
    "Üsküdar": [41.023, 29.015], "Şile": [41.176, 29.613], "Şişli": [41.060, 28.987],
  };

  // ------------------------------------------------------------------ //
  // Durum
  // ------------------------------------------------------------------ //
  const state = {
    meta: null,
    form: { district: null, neighborhood: null, type: "Kiralık Daire", room_count: 2, salon_count: 1, size: 100, age: 10, floor: null },
    step: 1,
    marketLoaded: null,
    modelLoaded: false,
  };

  // ------------------------------------------------------------------ //
  // Combobox (aranabilir açılır liste)
  // ------------------------------------------------------------------ //
  function Combo(el, { onSelect }) {
    el.innerHTML = `<div class="input"><span>🔍</span><input type="text" autocomplete="off" /><span class="caret">▼</span></div><div class="combo-list"></div>`;
    const input = $("input", el), list = $(".combo-list", el);
    let items = [], value = null, hl = -1, filtered = [];

    function render() {
      const q = trLower(input.value.trim());
      filtered = items.filter((it) => !q || trLower(it.label).includes(q));
      if (!filtered.length) { list.innerHTML = `<div class="combo-empty">Sonuç bulunamadı</div>`; return; }
      list.innerHTML = filtered.map((it, i) =>
        `<div class="combo-item ${it.value === value ? "sel" : ""} ${i === hl ? "hl" : ""}" data-i="${i}"><span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}</div>`).join("");
    }
    function open() { if (el.classList.contains("disabled")) return; el.classList.add("open"); hl = -1; render(); }
    function close() { el.classList.remove("open"); const cur = items.find((i) => i.value === value); input.value = cur ? cur.label : ""; }
    function choose(it) { value = it.value; input.value = it.label; el.classList.remove("open"); onSelect(it.value); }

    input.addEventListener("focus", () => { input.select(); open(); });
    input.addEventListener("input", () => { el.classList.add("open"); hl = 0; render(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { hl = Math.min(hl + 1, filtered.length - 1); render(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { hl = Math.max(hl - 1, 0); render(); e.preventDefault(); }
      else if (e.key === "Enter" && filtered[hl]) { choose(filtered[hl]); e.preventDefault(); }
      else if (e.key === "Escape") { close(); input.blur(); }
    });
    list.addEventListener("mousedown", (e) => {
      const node = e.target.closest(".combo-item");
      if (node) { e.preventDefault(); choose(filtered[+node.dataset.i]); }
    });
    $(".input", el).addEventListener("click", () => input.focus());
    document.addEventListener("mousedown", (e) => { if (!el.contains(e.target)) close(); });

    return {
      setItems(arr) { items = arr; value = null; input.value = ""; },
      setValue(v) { value = v; const it = items.find((i) => i.value === v); input.value = it ? it.label : ""; },
      setDisabled(d, placeholder) { el.classList.toggle("disabled", d); input.disabled = d; input.placeholder = placeholder || el.dataset.placeholder; },
    };
  }

  // ------------------------------------------------------------------ //
  // Sihirbaz
  // ------------------------------------------------------------------ //
  let comboD, comboN;

  function initWizard(meta) {
    const dstats = Object.fromEntries(meta.districts.map((d) => [d.name, d]));

    comboN = Combo($("#comboNeighborhood"), {
      onSelect(v) { state.form.neighborhood = v; updateStep1(); },
    });
    comboN.setDisabled(true, "Önce ilçe seçin");

    comboD = Combo($("#comboDistrict"), {
      onSelect(v) {
        state.form.district = v;
        state.form.neighborhood = null;
        comboN.setItems((meta.neighborhoods[v] || []).map((n) => ({ value: n, label: n })));
        comboN.setDisabled(false, "Mahalle arayın veya seçin");
        updateStep1();
        setTimeout(() => $("#comboNeighborhood input").focus(), 50);
      },
    });
    comboD.setItems(meta.districts.map((d) => ({ value: d.name, label: d.name, hint: `${d.count} ilan` })));
    comboD.setDisabled(false, "İlçe arayın veya seçin");

    function updateStep1() {
      const f = state.form;
      $("#btnStep1").disabled = !(f.district && f.neighborhood);
      const d = dstats[f.district];
      $("#locHint").innerHTML = d
        ? `<b>${esc(f.district)}</b> ilçesinde medyan kira <b>${tl(d.median_rent)}</b> · m² başı <b>${num(d.median_m2)} ₺</b>`
        : "";
    }

    // Konut tipi
    const types = meta.types.filter((t) => t.count >= 3);
    $("#typeChips").innerHTML = types.map((t) =>
      `<button type="button" class="chip ${t.name === state.form.type ? "active" : ""}" data-type="${esc(t.name)}">${esc(t.label)}</button>`).join("");
    $("#typeChips").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      state.form.type = b.dataset.type;
      $$("#typeChips .chip").forEach((c) => c.classList.toggle("active", c === b));
    });

    // Oda hızlı seçim
    const presets = [[1, 0, "Stüdyo"], [1, 1], [2, 1], [3, 1], [3, 2], [4, 1], [4, 2], [5, 1]];
    $("#roomChips").innerHTML = presets.map(([r, s, l]) =>
      `<button type="button" class="chip" data-r="${r}" data-s="${s}">${l || `${r}+${s}`}</button>`).join("");
    $("#roomChips").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      state.form.room_count = +b.dataset.r; state.form.salon_count = +b.dataset.s; syncRooms();
    });
    $$("[data-counter]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.counter, lim = k === "room_count" ? [0, 10] : [0, 4];
      state.form[k] = Math.max(lim[0], Math.min(lim[1], state.form[k] + +b.dataset.delta));
      syncRooms();
    }));
    function syncRooms() {
      const { room_count: r, salon_count: s } = state.form;
      $("#cnt-room_count").textContent = r; $("#cnt-salon_count").textContent = s;
      $$("#roomChips .chip").forEach((c) => c.classList.toggle("active", +c.dataset.r === r && +c.dataset.s === s));
    }
    syncRooms();

    // Metrekare / yaş
    bindRange("size", "#sizeRange", "#sizeInput", 20, 1000, (v) => ($("#sizeVal").textContent = `${v} m²`));
    const ages = [[0, "Sıfır"], [3, "1-5"], [8, "6-10"], [15, "11-20"], [25, "21-30"], [35, "31+"]];
    $("#ageChips").innerHTML = ages.map(([v, l]) => `<button type="button" class="chip" data-age="${v}">${l}</button>`).join("");
    const syncAgeChips = (v) => $$("#ageChips .chip").forEach((c) => {
      const a = +c.dataset.age;
      const on = a === 0 ? v === 0 : a === 3 ? v >= 1 && v <= 5 : a === 8 ? v >= 6 && v <= 10 : a === 15 ? v >= 11 && v <= 20 : a === 25 ? v >= 21 && v <= 30 : v >= 31;
      c.classList.toggle("active", on);
    });
    const setAge = bindRange("age", "#ageRange", "#ageInput", 0, 100, syncAgeChips);
    $("#ageChips").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (b) setAge(+b.dataset.age); });

    // Kat
    const floors = [["", "Belirtmek istemiyorum"], ["-2", "Kot 2"], ["-1", "Kot 1"], ["0", "Zemin / Giriş"]];
    for (let i = 1; i <= 30; i++) floors.push([String(i), `${i}. Kat`]);
    $("#floorSelect").innerHTML = floors.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    $("#floorSelect").value = "2"; state.form.floor = 2;
    $("#floorSelect").addEventListener("change", (e) => { state.form.floor = e.target.value === "" ? null : +e.target.value; });

    // Navigasyon
    $$("[data-next]").forEach((b) => b.addEventListener("click", () => goStep(+b.dataset.next)));
    $$("[data-prev]").forEach((b) => b.addEventListener("click", () => goStep(+b.dataset.prev)));
    $("#btnPredict").addEventListener("click", runPrediction);
    $("#btnNew").addEventListener("click", () => {
      $("#result").hidden = true; $("#howItWorks").hidden = false; goStep(1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function bindRange(key, rangeSel, inputSel, min, max, cb) {
    const range = $(rangeSel), input = $(inputSel);
    const set = (v, from) => {
      v = Math.round(Number(v));
      if (Number.isNaN(v)) return;
      const clamped = Math.max(min, Math.min(max, v));
      state.form[key] = clamped;
      if (from !== "range") range.value = Math.min(clamped, +range.max);
      if (from !== "input") input.value = clamped;
      cb && cb(clamped);
    };
    range.addEventListener("input", () => set(range.value, "range"));
    input.addEventListener("change", () => set(input.value));
    set(state.form[key]);
    return set;
  }

  function goStep(n) {
    state.step = n;
    $$(".panel").forEach((p) => p.classList.toggle("active", +p.dataset.panel === n));
    $$(".step").forEach((s) => {
      const k = +s.dataset.step;
      s.classList.toggle("active", k === n);
      s.classList.toggle("done", k < n);
      s.querySelector(".num").textContent = k < n ? "✓" : k;
    });
    $$(".step-line").forEach((l, i) => l.classList.toggle("done", i + 1 < n));
  }

  // ------------------------------------------------------------------ //
  // Tahmin ve sonuç
  // ------------------------------------------------------------------ //
  async function runPrediction() {
    const f = state.form;
    if (!f.district || !f.neighborhood) { toast("Lütfen ilçe ve mahalle seçin."); goStep(1); return; }
    $("#howItWorks").hidden = true; $("#result").hidden = true; $("#loader").hidden = false;
    $("#loader").scrollIntoView({ behavior: "smooth", block: "center" });
    const msgs = ["Bölgedeki ilanlar analiz ediliyor…", "Mahalle m² kira seviyesi hesaplanıyor…", "Benzer konutlar karşılaştırılıyor…"];
    let mi = 0; $("#loaderText").textContent = msgs[0];
    const tick = setInterval(() => { mi = (mi + 1) % msgs.length; $("#loaderText").textContent = msgs[mi]; }, 550);
    try {
      const [res] = await Promise.all([
        api("/api/predict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) }),
        new Promise((r) => setTimeout(r, 1300)),
      ]);
      renderResult(res);
    } catch (err) {
      toast(err.message); $("#howItWorks").hidden = false;
    } finally {
      clearInterval(tick); $("#loader").hidden = true;
    }
  }

  function diffBadge(pred, ref) {
    if (!ref) return "";
    const d = ((pred - ref) / ref) * 100;
    if (Math.abs(d) < 3) return `<span class="badge eq">≈ Benzer seviyede</span>`;
    return d > 0 ? `<span class="badge up">▲ %${num(d)} daha yüksek</span>` : `<span class="badge down">▼ %${num(-d)} daha düşük</span>`;
  }

  function renderResult(r) {
    const f = state.form, L = r.location;
    $("#result").hidden = false;

    // Başlık kartı
    animateNumber($("#resPrice"), r.prediction, (v) => `${nf.format(v)}<small>₺ / ay</small>`);
    $("#resLow").textContent = tl(r.low); $("#resMid").textContent = tl(r.prediction); $("#resHigh").textContent = tl(r.high);
    const pos = ((r.prediction - r.low) / (r.high - r.low)) * 100;
    $(".range-dot").style.left = `${Math.max(5, Math.min(95, pos))}%`;
    const roomLbl = f.salon_count === 0 && f.room_count <= 1 ? "Stüdyo" : `${f.room_count}+${f.salon_count}`;
    const floorLbl = f.floor == null ? null : f.floor === 0 ? "Zemin kat" : f.floor < 0 ? `Kot ${-f.floor}` : `${f.floor}. kat`;
    $("#resChips").innerHTML = [`📍 ${f.district} / ${f.neighborhood}`, f.type.replace("Kiralık ", ""), roomLbl, `${f.size} m²`,
      f.age === 0 ? "Sıfır bina" : `${f.age} yaşında`, floorLbl].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join("");
    $("#resM2").textContent = `${num(r.m2_price)} ₺`;
    $("#resPct").textContent = `%${num(r.percentile_in_district)}`;
    $("#resPctText").textContent = `${f.district} ilanlarının %${num(r.percentile_in_district)}'inden daha yüksek`;

    // Karşılaştırma kartları
    const cards = [
      ["Mahalle medyanı", L.neigh_median_rent, `${L.neighborhood} · ${L.neigh_count} ilan`],
      ["İlçe medyanı", L.district_median_rent, `${L.district} · ${L.district_count} ilan`],
      ["İstanbul medyanı", L.city_median_rent, `Tüm ilanlar`],
    ];
    $("#compareCards").innerHTML = cards.map(([lbl, v, sub]) =>
      `<div class="card cmp-card"><span class="lbl">${lbl}</span><span class="v">${tl(v)}</span><span class="sub">${esc(sub)}</span>${diffBadge(r.prediction, v)}</div>`).join("");

    // m² karşılaştırma grafiği
    chart("chM2", {
      type: "bar",
      data: {
        labels: ["Bu konut", L.neighborhood, L.district, "İstanbul"],
        datasets: [{ data: [r.m2_price, L.neigh_median_m2, L.district_median_m2, L.city_median_m2],
          backgroundColor: [C.primary, C.blue, "#9fd0ff", "#d9d9df"], borderRadius: 8, maxBarThickness: 64 }],
      },
      options: { scales: { y: gridScale({ ticks: { callback: (v) => `${num(v)} ₺` } }), x: { grid: { display: false } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${num(c.raw, 1)} ₺ / m²` } } } },
    });

    // Dağılım
    const h = r.histogram;
    $("#histScope").textContent = `${L.district} · ${L.district_count} ilan`;
    chart("chHist", {
      type: "bar",
      data: {
        labels: h.counts.map((_, i) => `${short(h.edges[i])}–${short(h.edges[i + 1])}`),
        datasets: [{ data: h.counts, backgroundColor: h.counts.map((_, i) => (i === h.marker ? C.primary : "#e4e6ec")), borderRadius: 6, barPercentage: .95, categoryPercentage: .95 }],
      },
      options: {
        scales: { y: gridScale({ title: { display: true, text: "İlan sayısı" } }), x: { grid: { display: false }, ticks: { maxRotation: 45, autoSkip: true, font: { size: 10 } } } },
        plugins: { tooltip: { callbacks: { title: (c) => `${c[0].label} ₺`, label: (c) => ` ${c.raw} ilan${c.dataIndex === h.marker ? " · Sizin konutunuz" : ""}` } } },
      },
    });

    // Profil
    $("#profileName").textContent = `${L.neighborhood}, ${L.district}`;
    $("#profile").innerHTML = [
      ["İlan sayısı", num(L.neigh_count)], ["Medyan m² kira", L.neigh_median_m2 ? `${num(L.neigh_median_m2)} ₺` : "–"],
      ["Ortalama alan", L.neigh_avg_size ? `${num(L.neigh_avg_size)} m²` : "–"], ["Ortalama bina yaşı", L.neigh_avg_age != null ? `${num(L.neigh_avg_age)} yıl` : "–"],
      ["En yaygın oda tipi", L.neigh_common_room || "–"], ["Model m² seviyesi", `${num(L.model_neigh_m2)} ₺`],
    ].map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join("");

    // Benzer ilanlar
    $("#compScope").textContent = r.comparables_scope === "mahalle" ? `${L.neighborhood} mahallesinden` : `Mahallede yeterli ilan yok · ${L.district} ilçesinden`;
    $("#comps").innerHTML = r.comparables.map((c) => {
      const fl = c.floor == null ? null : c.floor === 0 ? "Zemin" : c.floor < 0 ? `Kot ${-c.floor}` : `${c.floor}. kat`;
      return `<div class="comp">
        <div class="comp-top"><span class="comp-price">${tl(c.price)}</span><span class="comp-type">${esc(c.type)}</span></div>
        <div class="comp-loc">📍 ${esc(c.neighborhood)}, ${esc(c.district)}</div>
        <div class="comp-feats"><span>${esc(c.room)}</span><span>${c.size} m²</span><span>${c.age === 0 ? "Sıfır" : `${c.age} yaş`}</span>${fl ? `<span>${fl}</span>` : ""}<span>${num(c.m2_price)} ₺/m²</span></div>
      </div>`;
    }).join("") || `<p class="muted">Benzer ilan bulunamadı.</p>`;

    // Harita
    drawMap("mapResult", state.meta.districts.map((d) => ({ district: d.name, median_m2: d.median_m2, median_rent: d.median_rent, count: d.count })), f.district);

    setTimeout(() => $("#result").scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  function animateNumber(el, target, fmt) {
    const start = performance.now(), dur = 900;
    const step = (t) => {
      const p = Math.min(1, (t - start) / dur), e = 1 - Math.pow(1 - p, 3);
      el.innerHTML = fmt(Math.round(target * e));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ------------------------------------------------------------------ //
  // Harita
  // ------------------------------------------------------------------ //
  const maps = {};
  function colorScale(t) {
    // mavi -> pembe
    const a = [88, 177, 255], b = [255, 5, 80];
    const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
    return `rgb(${c.join(",")})`;
  }
  function drawMap(id, rows, highlight) {
    const el = document.getElementById(id);
    if (!hasMap()) { el.innerHTML = `<div class="map-fallback">Harita yüklenemedi (internet bağlantısı gerekli).</div>`; return; }
    if (!maps[id]) {
      maps[id] = L.map(el, { scrollWheelZoom: false, zoomControl: true }).setView([41.03, 28.98], 9);
      L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
        attribution: "&copy; OpenStreetMap &copy; CARTO", maxZoom: 18,
      }).addTo(maps[id]);
      maps[id]._layer = L.layerGroup().addTo(maps[id]);
    }
    const m = maps[id];
    m._layer.clearLayers();
    const vals = rows.map((r) => r.median_m2).filter(Boolean);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const maxCount = Math.max(...rows.map((r) => r.count));
    rows.forEach((r) => {
      const ll = COORDS[r.district]; if (!ll) return;
      const t = hi > lo ? (r.median_m2 - lo) / (hi - lo) : 0.5;
      const isHl = r.district === highlight;
      L.circleMarker(ll, {
        radius: 6 + 16 * Math.sqrt(r.count / maxCount), color: isHl ? C.dark : "#fff", weight: isHl ? 3 : 1.5,
        fillColor: colorScale(t), fillOpacity: isHl ? 1 : 0.8,
      }).bindTooltip(`<b>${esc(r.district)}</b><br>Medyan kira: ${tl(r.median_rent)}<br>m²: ${num(r.median_m2)} ₺ · ${r.count} ilan`,
        { className: "map-tip", direction: "top" }).addTo(m._layer);
    });
    setTimeout(() => {
      m.invalidateSize();
      if (highlight && COORDS[highlight]) m.setView(COORDS[highlight], 11); else m.setView([41.03, 28.98], 9);
    }, 80);
  }

  // ------------------------------------------------------------------ //
  // Piyasa analizi
  // ------------------------------------------------------------------ //
  async function loadMarket(district = "") {
    if (state.marketLoaded === district) return;
    let d;
    try { d = await api(`/api/market${district ? `?district=${encodeURIComponent(district)}` : ""}`); }
    catch (e) { toast(e.message); return; }
    state.marketLoaded = district;
    const k = d.kpi;
    $("#marketKpis").innerHTML = [
      ["İlan sayısı", num(k.count), d.scope], ["Medyan kira", tl(k.median_rent), "aylık"], ["Medyan m² kira", `${num(k.median_m2)} ₺`, "TL / m²"],
      ["Ortalama alan", `${num(k.avg_size)} m²`, "brüt"], ["Ortalama bina yaşı", `${num(k.avg_age)} yıl`, ""],
    ].map(([a, b, c]) => `<div class="kpi"><small>${a}</small><b>${b}</b><span>${esc(c)}</span></div>`).join("");

    const ds = [...d.districts].sort((a, b) => b.median_m2 - a.median_m2);
    chart("chDistricts", {
      type: "bar",
      data: { labels: ds.map((x) => x.district), datasets: [{ data: ds.map((x) => x.median_m2),
        backgroundColor: ds.map((x) => (district && x.district === district ? C.primary : district ? "#e4e6ec" : C.blue)), borderRadius: 5, barThickness: 10 }] },
      options: { indexAxis: "y", scales: { x: gridScale({ ticks: { callback: (v) => `${v} ₺` } }), y: { grid: { display: false }, ticks: { autoSkip: false, font: { size: 11 } } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${num(c.raw, 1)} ₺/m² · medyan kira ${tl(ds[c.dataIndex].median_rent)} · ${ds[c.dataIndex].count} ilan` } } } },
    });
    drawMap("mapMarket", d.districts, district);

    chart("chRooms", {
      type: "bar",
      data: { labels: d.rooms.map((x) => x.label), datasets: [{ data: d.rooms.map((x) => x.median_rent), backgroundColor: C.primary, borderRadius: 8, maxBarThickness: 48 }] },
      options: { scales: { y: gridScale({ ticks: { callback: (v) => short(v) } }), x: { grid: { display: false } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${tl(c.raw)} · ${d.rooms[c.dataIndex].count} ilan` } } } },
    });

    chart("chScatter", {
      type: "scatter",
      data: { datasets: [{ data: d.scatter.map(([x, y]) => ({ x, y })), backgroundColor: "rgba(255,5,80,.35)", pointRadius: 3, pointHoverRadius: 5 }] },
      options: { scales: { x: gridScale({ title: { display: true, text: "Metrekare" }, max: 500 }), y: gridScale({ type: "logarithmic", title: { display: true, text: "Kira (₺, log)" }, ticks: { callback: (v) => ([5000, 10000, 20000, 50000, 100000, 200000, 400000].includes(v) ? short(v) : "") } }) },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${c.raw.x} m² · ${tl(c.raw.y)}` } } } },
    });

    chart("chAge", {
      type: "line",
      data: { labels: d.age.map((x) => `${x.bucket} yaş`), datasets: [{ data: d.age.map((x) => x.median_m2), borderColor: C.primary, backgroundColor: C.primarySoft, fill: true, tension: .35, pointRadius: 5, pointBackgroundColor: "#fff", pointBorderWidth: 3 }] },
      options: { scales: { y: gridScale({ ticks: { callback: (v) => `${v} ₺` } }), x: { grid: { display: false } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${num(c.raw, 1)} ₺/m² · ${d.age[c.dataIndex].count} ilan` } } } },
    });

    $("#neighTable").innerHTML = `<thead><tr><th>Mahalle</th><th class="num">İlan</th><th class="num">Medyan kira</th><th class="num">m² kira</th></tr></thead><tbody>` +
      d.neighborhoods.map((n, i) => `<tr><td><span class="rank">${i + 1}</span>${esc(n.neighborhood)} <span class="muted">· ${esc(n.district)}</span></td><td class="num">${n.count}</td><td class="num">${tl(n.median_rent)}</td><td class="num"><b>${num(n.median_m2)} ₺</b></td></tr>`).join("") + `</tbody>`;
  }

  // ------------------------------------------------------------------ //
  // Model performansı
  // ------------------------------------------------------------------ //
  async function loadModel() {
    if (state.modelLoaded) return;
    let d;
    try { d = await api("/api/model"); } catch (e) { toast(e.message); return; }
    state.modelLoaded = true;
    const m = d.metrics[d.best];
    $("#modelSub").textContent = `${d.best} · ${num(d.n_train)} eğitim / ${num(d.n_test)} test ilanı · Eğitim: ${d.trained_at}`;
    $("#modelKpis").innerHTML = [
      ["R² skoru", num(m.r2, 3), "Açıklanan varyans"], ["Ortalama hata (MAE)", tl(m.mae), `Medyan hata: ${tl(m.medae)}`],
      ["Ortalama % hata", `%${num(m.mape, 1)}`, "MAPE"], ["±%20 içinde", `%${num(m.within20, 1)}`, `±%10 içinde: %${num(m.within10, 1)}`],
    ].map(([a, b, c]) => `<div class="kpi"><small>${a}</small><b>${b}</b><span>${c}</span></div>`).join("");

    const maxV = 300000;
    chart("chActual", {
      type: "scatter",
      data: { datasets: [
        { data: d.scatter.filter(([x, y]) => x <= maxV && y <= maxV).map(([x, y]) => ({ x, y })), backgroundColor: "rgba(88,177,255,.5)", pointRadius: 3 },
        { type: "line", data: [{ x: 0, y: 0 }, { x: maxV, y: maxV }], borderColor: C.primary, borderDash: [6, 6], pointRadius: 0, borderWidth: 2 },
      ] },
      options: { scales: { x: gridScale({ type: "linear", max: maxV, title: { display: true, text: "Gerçek kira" }, ticks: { callback: short } }), y: gridScale({ max: maxV, title: { display: true, text: "Tahmin" }, ticks: { callback: short } }) },
        plugins: { tooltip: { callbacks: { label: (c) => ` Gerçek ${tl(c.raw.x)} · Tahmin ${tl(c.raw.y)}` } } } },
    });

    const eh = d.error_hist;
    chart("chErr", {
      type: "bar",
      data: { labels: eh.counts.map((_, i) => `%${eh.edges[i]}`), datasets: [{ data: eh.counts,
        backgroundColor: eh.counts.map((_, i) => (Math.abs(eh.edges[i] + 5) <= 20 ? C.primary : "#e4e6ec")), borderRadius: 5, barPercentage: .95, categoryPercentage: .95 }] },
      options: { scales: { y: gridScale(), x: { grid: { display: false }, ticks: { font: { size: 10 } } } },
        plugins: { tooltip: { callbacks: { title: (c) => `%${eh.edges[c[0].dataIndex]} – %${eh.edges[c[0].dataIndex + 1]}`, label: (c) => ` ${c.raw} ilan` } } } },
    });

    chart("chImp", {
      type: "bar",
      data: { labels: d.importance.map((x) => x.label), datasets: [{ data: d.importance.map((x) => Math.max(0, x.value)), backgroundColor: C.primary, borderRadius: 5, barThickness: 14 }] },
      options: { indexAxis: "y", scales: { x: gridScale(), y: { grid: { display: false } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${num(c.raw, 4)}` } } } },
    });

    $("#modelTable").innerHTML = `<thead><tr><th>Model</th><th class="num">R²</th><th class="num">MAE</th><th class="num">±%20</th></tr></thead><tbody>` +
      Object.entries(d.metrics).map(([name, v]) => `<tr class="${name === d.best ? "best" : ""}"><td>${esc(name)}${name === d.best ? " ★" : ""}</td><td class="num">${num(v.r2, 3)}</td><td class="num">${tl(v.mae)}</td><td class="num">%${num(v.within20, 1)}</td></tr>`).join("") + `</tbody>`;
  }

  // ------------------------------------------------------------------ //
  // Yönlendirme
  // ------------------------------------------------------------------ //
  function route() {
    const h = location.hash.replace(/^#\/?/, "") || "home";
    const view = ["piyasa", "model"].includes(h) ? h : "home";
    $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === view));
    $("#nav").classList.remove("open");
    if (!state.meta) return;
    if (view === "piyasa") loadMarket($("#marketDistrict").value);
    if (view === "model") loadModel();
    Object.values(maps).forEach((m) => setTimeout(() => m.invalidateSize(), 60));
    window.scrollTo(0, 0);
  }

  async function init() {
    $("#navToggle").addEventListener("click", () => $("#nav").classList.toggle("open"));
    window.addEventListener("hashchange", route);
    route();
    try {
      state.meta = await api("/api/meta");
    } catch (e) {
      toast("Sunucuya bağlanılamadı: " + e.message); return;
    }
    const s = state.meta.stats;
    $$("[data-stat]").forEach((el) => animateNumber(el, s[el.dataset.stat], (v) => nf.format(v)));
    initWizard(state.meta);
    $("#marketDistrict").innerHTML += state.meta.districts.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join("");
    $("#marketDistrict").addEventListener("change", (e) => loadMarket(e.target.value));
    route();
  }

  init();
})();

