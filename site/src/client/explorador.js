// explorador.js — motor de las paginas de datos (frecuencias y repetidores):
// carga el JSON generado por el build, filtra, ordena, pinta la tabla,
// selecciona filas, exporta a CHIRP y dibuja el mapa bajo demanda.

(function () {
  var RADIO = (window.RADIO = window.RADIO || {});

  // ------------------------------------------------------------- utilidades

  var ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (m) {
      return ESCAPES[m];
    });
  }

  function norm(value) {
    return String(value == null ? "" : value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function fmtMhz(value) {
    if (value == null) return "—";
    var decimals = String(value).split(".")[1];
    var places = decimals && decimals.length > 3 ? (decimals.length > 5 ? 6 : 5) : 3;
    return value.toFixed(places);
  }

  function debounce(fn, wait) {
    var timer;
    return function () {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fn.apply(null, args);
      }, wait);
    };
  }

  // Clave de orden por defecto: no es una columna, es un ranking por banda.
  // Ordenar por MHz ascendente enterraba lo que casi todo el mundo busca
  // (VHF/UHF de radioaficion, banda aerea) bajo 150 entradas de LF/VLF.
  var REL = "__rel";
  var PAGE_SIZE = 100;

  function buildSuggestions(items, config) {
    var suggestions = [];
    var seen = new Set();

    // Collect unique names
    items.forEach(function (item) {
      var name = config.label(item);
      var key = norm(name);
      if (name && !seen.has(key)) {
        seen.add(key);
        suggestions.push({ text: name, type: "name", key: key });
      }
    });

    // Collect unique categories (first select field is usually category)
    if (config.selects && config.selects.length > 0) {
      var categoryField = config.selects[0].field;
      var categorySeen = new Set();
      items.forEach(function (item) {
        var cat = item[categoryField];
        if (cat && !categorySeen.has(cat)) {
          categorySeen.add(cat);
          suggestions.push({ text: cat, type: "category", key: norm(cat) });
        }
      });
    }

    // Collect unique bands (second select field is usually band)
    if (config.selects && config.selects.length > 1) {
      var bandField = config.selects[1].field;
      var bandSeen = new Set();
      items.forEach(function (item) {
        var band = item[bandField];
        if (band && !bandSeen.has(band)) {
          bandSeen.add(band);
          suggestions.push({ text: band, type: "band", key: norm(band) });
        }
      });
    }

    return suggestions;
  }

  function filterSuggestions(query, suggestions, limit) {
    if (!query) return [];
    var filtered = suggestions.filter(function (s) {
      return s.key.indexOf(query) !== -1;
    });
    return filtered.slice(0, limit || 8);
  }

  // Celda de una sola linea: la altura de fila no depende del texto.
  function clip(value) {
    return '<div class="clip" title="' + esc(value) + '">' + esc(value) + "</div>";
  }

  function readStore(name) {
    try {
      return JSON.parse(localStorage.getItem(name));
    } catch (e) {
      return null;
    }
  }

  function writeStore(name, value) {
    try {
      localStorage.setItem(name, JSON.stringify(value));
    } catch (e) {}
  }

  function fillSelect(select, values, label) {
    if (!select) return;
    var options = ['<option value="">' + esc(label) + "</option>"];
    values.forEach(function (value) {
      options.push('<option value="' + esc(value) + '">' + esc(value) + "</option>");
    });
    select.innerHTML = options.join("");
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  // ------------------------------------------------------------------ CHIRP

  var CHIRP_HEAD =
    "Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,Mode,TStep,Skip,Comment,URCALL,RPT1CALL,RPT2CALL,DVCODE";

  function chirpName(value) {
    return norm(value)
      .toUpperCase()
      .replace(/[^A-Z0-9 /-]/g, "")
      .trim()
      .slice(0, 12);
  }

  function chirpComment(value) {
    return String(value == null ? "" : value).replace(/["\n\r,]/g, " ").trim().slice(0, 60);
  }

  /** Convierte "-600 kHz" o "-7.6 MHz" en {duplex, offset} de CHIRP. */
  function parseShift(shift) {
    var match = String(shift || "").match(/([+-])?\s*([\d.,]+)\s*(kHz|MHz)/i);
    if (!match) return { duplex: "", offset: "0.000000" };
    var value = parseFloat(match[2].replace(",", "."));
    if (isNaN(value)) return { duplex: "", offset: "0.000000" };
    if (/kHz/i.test(match[3])) value = value / 1000;
    return { duplex: match[1] === "+" ? "+" : "-", offset: value.toFixed(6) };
  }

  function chirpRows(rows) {
    var lines = [CHIRP_HEAD];
    rows.forEach(function (row, index) {
      var mode = row.mode === "Digital" || !row.mode ? "NFM" : row.mode;
      if (mode !== "AM" && mode !== "FM" && mode !== "NFM" && mode !== "WFM") mode = "NFM";
      var step = mode === "AM" ? "25.00" : "12.50";
      var tone = row.ctcss ? "Tone" : "";
      var ctcss = row.ctcss ? parseFloat(row.ctcss).toFixed(1) : "88.5";
      lines.push(
        [
          index,
          chirpName(row.name),
          Number(row.freq).toFixed(6),
          row.duplex || "",
          row.offset || "0.000000",
          tone,
          ctcss,
          ctcss,
          "023",
          "NN",
          mode,
          step,
          "",
          chirpComment(row.comment),
          "",
          "",
          "",
          "",
        ].join(",")
      );
    });
    return lines.join("\n");
  }

  // -------------------------------------------------------------------- mapa

  var CATEGORY_COLORS = {
    "Aeronáutica": "#6cb6ff",
    Radioaficionados: "#c7a6ff",
    "Marítima": "#6fd5d0",
    "PMR446 y uso libre": "#7fe08a",
    "Medios y radiodifusión": "#ffb454",
    Transporte: "#ff9e64",
    "Servicios y utilidad": "#e4f221",
    Emergencias: "#ff7b72",
    Repetidor: "#7fe08a",
    Baliza: "#ffb454",
  };

  var leafletPromise = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise(function (resolve, reject) {
      var css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "../assets/vendor/leaflet/leaflet.css";
      document.head.appendChild(css);
      var script = document.createElement("script");
      script.src = "../assets/vendor/leaflet/leaflet.js";
      script.onload = function () {
        resolve(window.L);
      };
      script.onerror = function (error) {
        leafletPromise = null; // permite reintentar
        reject(error);
      };
      document.head.appendChild(script);
    });
    return leafletPromise;
  }

  function createMap(container) {
    var state = { map: null, layer: null, tiles: null, consent: false };
    try {
      state.consent = sessionStorage.getItem("radio-tiles") === "1";
    } catch (e) {}

    function tileUrl() {
      var theme = RADIO.currentTheme ? RADIO.currentTheme() : "dark";
      var style = theme === "light" ? "light_all" : "dark_all";
      return "https://{s}.basemaps.cartocdn.com/" + style + "/{z}/{x}/{y}{r}.png";
    }

    function setTiles() {
      if (!state.map || !state.consent) return;
      if (state.tiles) state.map.removeLayer(state.tiles);
      state.tiles = window.L.tileLayer(tileUrl(), {
        attribution: '&copy; OpenStreetMap, &copy; CARTO',
        maxZoom: 18,
      }).addTo(state.map);
    }

    document.addEventListener("radio:theme", setTiles);

    return {
      hasTiles: function () {
        return state.consent;
      },
      // Las teselas son lo unico que sale a un tercero: solo tras pedirlo.
      enableTiles: function () {
        state.consent = true;
        try {
          sessionStorage.setItem("radio-tiles", "1");
        } catch (e) {}
        setTiles();
      },
      ensure: function () {
        return loadLeaflet().then(function () {
          if (!state.map) {
            state.map = window.L.map(container, { scrollWheelZoom: false }).setView([40.2, -3.7], 6);
            setTiles();
          }
          return state.map;
        });
      },
      draw: function (points, focus) {
        if (!state.map) return;
        if (state.layer) state.map.removeLayer(state.layer);
        state.layer = window.L.layerGroup().addTo(state.map);
        points.forEach(function (point) {
          window.L
            .circleMarker([point.lat, point.lng], {
              radius: 5,
              color: CATEGORY_COLORS[point.group] || "#e4f221",
              weight: 2,
              fillOpacity: 0.55,
            })
            .bindPopup(point.popup)
            .addTo(state.layer);
        });
        if (focus && focus.lat != null) state.map.setView([focus.lat, focus.lng], 11);
        else if (points.length) state.map.fitBounds(points.map(function (p) { return [p.lat, p.lng]; }), { padding: [24, 24] });
        setTimeout(function () {
          state.map.invalidateSize();
        }, 60);
      },
    };
  }

  // -------------------------------------------------------------- explorador

  /**
   * Monta un explorador de tabla sobre un contenedor que ya trae en el HTML
   * los controles (buscador, selectores, chips) y los huecos de salida.
   */
  function mount(rootId, config) {
    var root = document.getElementById(rootId);
    if (!root) return;

    var $ = function (selector) {
      return root.querySelector(selector);
    };

    var state = {
      items: [],
      filtered: [],
      selected: new Set(),
      sort: { key: REL, dir: 1 },
      filters: {},
      onlyVerified: false,
      onlySelected: false,
      suggestionIndex: [],
      suggestionShown: [],
      suggestionFocused: -1,
      notes: false,
      page: 1,
    };

    var narrow = window.matchMedia("(max-width: 63.9375rem)");
    var colsKey = "radio-cols-" + config.id;
    var notesKey = "radio-notes-" + config.id;
    state.notes = readStore(notesKey) === true;

    function visibleColumns() {
      var chosen = readStore(colsKey);
      if (!Array.isArray(chosen)) chosen = narrow.matches ? config.narrowColumns : config.defaultColumns;
      return config.columns.filter(function (column) {
        return config.lockedColumns.indexOf(column.field) !== -1 || chosen.indexOf(column.field) !== -1;
      });
    }

    function applyColumns() {
      var shown = visibleColumns().map(function (column) { return column.field; });
      root.querySelectorAll("th[data-sort]").forEach(function (th) {
        th.hidden = shown.indexOf(th.dataset.sort) === -1;
      });
      root.querySelectorAll("[data-column]").forEach(function (box) {
        box.checked = shown.indexOf(box.dataset.column) !== -1;
      });
      // Ordenar por una columna que ya no se ve dejaria el orden sin explicacion.
      if (state.sort.key !== REL && shown.indexOf(state.sort.key) === -1) state.sort = { key: REL, dir: 1 };
    }

    /*
      La barra de mandos es fija y su altura cambia (chips, filtros plegados,
      saltos de linea): la cabecera de la tabla se ancla a la altura medida.
      Y la tabla solo se convierte en contenedor de scroll horizontal cuando de
      verdad no cabe, porque eso desactiva la cabecera fija.
    */
    function watchLayout() {
      var bar = $(".explorer-bar");
      var wrap = $(".datatable-wrap");
      var table = $(".datatable");
      if (!bar || !wrap || !table) return;
      var measure = function () {
        var fixed = getComputedStyle(bar).position === "sticky";
        document.documentElement.style.setProperty("--bar-h", (fixed ? bar.offsetHeight : 0) + "px");
        wrap.classList.toggle("is-scrollx", table.scrollWidth > wrap.clientWidth + 1);
      };
      if (window.ResizeObserver) {
        var observer = new ResizeObserver(measure);
        observer.observe(bar);
        observer.observe(wrap);
        observer.observe(table);
      }
      // Cambiar solo la altura de la ventana tambien suelta o fija la barra.
      window.addEventListener("resize", measure);
      measure();
    }

    // Al cambiar un filtro a mitad de tabla, volver al principio de la lista:
    // si no, se ve un tramo arbitrario de unos resultados distintos.
    function scrollToResults() {
      var bar = $(".explorer-bar");
      var gap = $(".datatable-wrap").getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
      if (gap < 0) window.scrollBy({ top: gap, behavior: "instant" });
    }

    function updateFilterCount() {
      var button = $(".js-filters-toggle");
      if (!button) return;
      var total = config.selects.filter(function (select) { return state.filters[select.field]; }).length +
        (state.onlyVerified ? 1 : 0) + (state.onlySelected ? 1 : 0);
      button.textContent = total ? "Filtros (" + total + ")" : "Filtros";
    }

    function buildColumnMenu() {
      var menu = $(".js-columns-menu");
      if (!menu) return;
      config.columns.forEach(function (column) {
        var locked = config.lockedColumns.indexOf(column.field) !== -1;
        var label = document.createElement("label");
        label.className = "columns__item";
        label.innerHTML = '<input type="checkbox" data-column="' + esc(column.field) + '"' +
          (locked ? " disabled" : "") + "> " + esc(column.label);
        menu.appendChild(label);
      });
      menu.addEventListener("change", function () {
        var chosen = [];
        menu.querySelectorAll("[data-column]:checked").forEach(function (box) {
          chosen.push(box.dataset.column);
        });
        writeStore(colsKey, chosen);
        applyColumns();
        render();
      });
    }

    function bindBar() {
      var details = $(".js-columns");
      var toggle = $(".js-filters-toggle");
      var bar = $(".explorer-bar");
      buildColumnMenu();
      if (details) {
        details.addEventListener("keydown", function (event) {
          if (event.key !== "Escape" || !details.open) return;
          details.open = false;
          details.querySelector("summary").focus();
        });
        document.addEventListener("mousedown", function (event) {
          if (!details.contains(event.target)) details.open = false;
        });
      }
      if (toggle) {
        toggle.addEventListener("click", function () {
          var open = bar.classList.toggle("is-open");
          toggle.setAttribute("aria-expanded", String(open));
        });
      }
      var notes = $(".js-notes");
      if (notes) {
        notes.setAttribute("aria-pressed", String(state.notes));
        notes.addEventListener("click", function () {
          state.notes = !state.notes;
          writeStore(notesKey, state.notes);
          notes.setAttribute("aria-pressed", String(state.notes));
          render();
        });
      }
      var onBreakpoint = function () {
        applyColumns();
        render();
      };
      if (narrow.addEventListener) narrow.addEventListener("change", onBreakpoint);
      watchLayout();
    }

    var mapApi = createMap($(".js-map-canvas"));
    var searchEl = $(".js-search");
    var suggestionsEl = $(".js-suggestions");
    var statusEl = $(".js-status");
    var bodyEl = $(".js-tbody");
    var countEl = $(".js-count");
    var selectedEl = $(".js-selected");

    function key(item) {
      return config.key(item);
    }

    var haystacks = new Map();
    function haystack(item) {
      var text = haystacks.get(item);
      if (text === undefined) haystacks.set(item, (text = norm(config.haystack(item))));
      return text;
    }

    // `skip` deja fuera un selector: asi se cuenta cuanto daria cada opcion suya.
    function matches(item, skip) {
      var query = state.filters.q;
      if (query) {
        if (haystack(item).indexOf(query) === -1) return false;
      }
      for (var i = 0; i < config.selects.length; i++) {
        var select = config.selects[i];
        var value = state.filters[select.field];
        if (select.field !== skip && value && String(item[select.field] || "") !== value) return false;
      }
      if (state.onlyVerified && !config.isVerified(item)) return false;
      if (state.onlySelected && !state.selected.has(key(item))) return false;
      return true;
    }

    function applySort(rows) {
      if (state.sort.key === REL) {
        var rank = config.relevance || function () { return 0; };
        return rows.slice().sort(function (a, b) {
          return (rank(a) - rank(b)) || ((a.f == null ? Infinity : a.f) - (b.f == null ? Infinity : b.f));
        });
      }
      var column = config.columns.find(function (c) {
        return c.field === state.sort.key;
      });
      var numeric = column && column.numeric;
      return rows.slice().sort(function (a, b) {
        var av = a[state.sort.key];
        var bv = b[state.sort.key];
        if (numeric) return ((av == null ? Infinity : av) - (bv == null ? Infinity : bv)) * state.sort.dir;
        return String(av || "").localeCompare(String(bv || ""), "es") * state.sort.dir;
      });
    }

    function updateOptionCounts() {
      config.selects.forEach(function (select) {
        var el = $('[data-field="' + select.field + '"]');
        if (!el) return;
        var counts = {};
        state.items.forEach(function (item) {
          if (!matches(item, select.field)) return;
          var value = String(item[select.field] || "");
          counts[value] = (counts[value] || 0) + 1;
        });
        Array.prototype.forEach.call(el.options, function (option) {
          if (!option.value) return;
          var total = counts[option.value] || 0;
          option.textContent = option.value + " (" + total + ")";
          option.disabled = !total && option.value !== state.filters[select.field];
        });
      });
    }

    // Cambiar lo que se busca o el orden devuelve a la primera pagina.
    var lastSignature = null;
    function detectChange() {
      var signature = JSON.stringify([
        state.filters.q || "",
        config.selects.map(function (select) { return state.filters[select.field] || ""; }),
        state.onlyVerified, state.onlySelected, state.sort,
      ]);
      var changed = lastSignature !== null && signature !== lastSignature;
      lastSignature = signature;
      return changed;
    }

    function pageCount() {
      return Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
    }

    function updatePager() {
      var pager = $(".js-pager");
      if (!pager) return;
      var total = state.filtered.length;
      var pages = pageCount();
      pager.hidden = pages < 2;
      var first = (state.page - 1) * PAGE_SIZE + 1;
      $(".js-pager-info").textContent = "Página " + state.page + " de " + pages + " · " +
        first + "–" + Math.min(total, state.page * PAGE_SIZE) + " de " + total;
      pager.querySelectorAll("[data-page]").forEach(function (button) {
        var back = button.dataset.page === "first" || button.dataset.page === "prev";
        // aria-disabled y no disabled: el boton conserva el foco al llegar al extremo.
        button.setAttribute("aria-disabled", String(back ? state.page === 1 : state.page === pages));
      });
    }

    function drawMap() {
      mapApi.draw(
        state.filtered
          .filter(function (item) {
            return item.lat != null;
          })
          .map(config.toPoint)
      );
    }

    function goToPage(target) {
      var pages = pageCount();
      var next = Math.min(pages, Math.max(1, target));
      if (next === state.page) return;
      state.page = next;
      render("push");
      var wrap = $(".datatable-wrap");
      var gap = wrap.getBoundingClientRect().top - $(".explorer-bar").getBoundingClientRect().bottom;
      window.scrollBy({ top: gap, behavior: "instant" });
      wrap.focus({ preventScroll: true });
      var live = $(".js-count-live");
      if (live) live.textContent = "Página " + next + " de " + pages;
    }

    // `history`: "push" al paginar, "pop" al volver atras, nada en el resto.
    function render(history) {
      var changed = detectChange();
      if (changed && history !== "pop") state.page = 1;
      state.filtered = applySort(state.items.filter(function (item) { return matches(item); }));
      var columns = visibleColumns();
      state.page = Math.min(Math.max(1, state.page), pageCount());

      if (!state.filtered.length) {
        bodyEl.innerHTML =
          '<tr><td colspan="' + (columns.length + 1) + '">' + emptyStateHtml() + "</td></tr>";
      } else {
        var rows = state.filtered.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
        var html = new Array(rows.length);
        for (var i = 0; i < rows.length; i++) {
          var item = rows[i];
          var itemKey = key(item);
          var cells = ['<td><label class="sacred-checkbox"><input type="checkbox" class="js-row" data-key="' +
            esc(itemKey) + '"' + (state.selected.has(itemKey) ? " checked" : "") +
            ' aria-label="Seleccionar ' + esc(config.label(item)) + '"><span class="sacred-checkbox__figure" aria-hidden="true"></span></label></td>'];
          for (var c = 0; c < columns.length; c++) {
            var column = columns[c];
            cells.push('<td class="' + (column.cellClass || "") + '">' + column.render(item, state) + "</td>");
          }
          html[i] = "<tr>" + cells.join("") + "</tr>";
        }
        bodyEl.innerHTML = html.join("");
      }

      if (countEl) countEl.textContent = String(state.filtered.length);
      if (history !== "push") announceCount(state.filtered.length);
      updateSelectionInfo();
      updateFilterChips();
      syncSortIndicators();
      updateFilterCount();
      updateOptionCounts();
      updatePager();
      if (changed && history !== "pop") scrollToResults();
      if (changed && $(".js-map").classList.contains("open")) drawMap();
      if (history !== "pop") syncUrl(history === "push");
    }

    /*
      El contador visible se actualiza en cada tecla, pero anunciarlo igual de
      rapido convierte la region viva en ruido. Se anuncia cuando el usuario
      deja de escribir: el lector dice "312 resultados" una vez, no una por
      pulsacion.
    */
    var announceCount = debounce(function (total) {
      var live = $(".js-count-live");
      if (live) live.textContent = total + (total === 1 ? " resultado" : " resultados");
    }, 500);

    function syncSortIndicators() {
      root.querySelectorAll("th[data-sort]").forEach(function (th) {
        var on = th.dataset.sort === state.sort.key;
        th.setAttribute("aria-sort", on ? (state.sort.dir === 1 ? "ascending" : "descending") : "none");
        var button = th.querySelector("[data-sort-btn]");
        if (button) button.classList.toggle("is-sorted", on);
        var dir = th.querySelector(".datatable__dir");
        if (dir) dir.textContent = on ? (state.sort.dir === 1 ? "▲" : "▼") : "";
      });

      // Con el orden por relevancia no hay columna activa, asi que la tabla
      // por si sola no puede decir como esta ordenada: se dice aqui.
      var note = $(".js-sortnote");
      if (!note) return;
      if (state.sort.key === REL) {
        note.textContent = "· orden: relevancia";
      } else {
        var column = config.columns.find(function (c) {
          return c.field === state.sort.key;
        });
        note.textContent = "· orden: " + (column ? column.label : state.sort.key) +
          (state.sort.dir === 1 ? " ascendente" : " descendente");
      }
    }

    /*
      "Sin resultados para este filtro" deja al usuario adivinando cual de los
      cuatro filtros tiene la culpa. Aqui se nombran los activos y se ofrece
      quitarlos uno a uno, que es la salida que hace falta.
    */
    function emptyStateHtml() {
      var active = [];
      if (state.filters.q) {
        active.push({ kind: "q", label: "búsqueda", value: searchEl ? searchEl.value.trim() : state.filters.q });
      }
      config.selects.forEach(function (select) {
        if (state.filters[select.field]) {
          active.push({
            kind: "select",
            field: select.field,
            label: select.label.split(":")[0],
            value: state.filters[select.field],
          });
        }
      });
      if (state.onlyVerified) active.push({ kind: "verified", label: "solo verificadas", value: "" });
      if (state.onlySelected) active.push({ kind: "selected", label: "solo seleccionadas", value: "" });

      if (!active.length) return '<div class="empty-state">No hay datos que mostrar.</div>';

      var described = active.map(function (item) {
        return item.value ? esc(item.label) + " «" + esc(item.value) + "»" : esc(item.label);
      });
      var buttons = active.map(function (item) {
        var attr = item.kind === "select"
          ? ' data-clear-field="' + esc(item.field) + '"'
          : ' data-clear="' + esc(item.kind) + '"';
        return '<button class="chip js-clear-one" type="button"' + attr + ">Quitar " + esc(item.label) + "</button>";
      });
      if (active.length > 1) buttons.push('<button class="chip js-reset" type="button">Limpiar todo</button>');

      return '<div class="empty-state"><p>Sin resultados con ' + described.join(" + ") + ".</p>" +
        '<div class="chips empty-state__actions">' + buttons.join("") + "</div></div>";
    }

    function clearFilter(kind, field) {
      if (kind === "select") {
        state.filters[field] = "";
        var select = root.querySelector('[data-field="' + field + '"]');
        if (select) select.value = "";
      } else if (kind === "q") {
        state.filters.q = "";
        if (searchEl) searchEl.value = "";
        hideSuggestions();
      } else if (kind === "verified") {
        state.onlyVerified = false;
        var verified = $(".js-verified");
        if (verified) verified.setAttribute("aria-pressed", "false");
      } else if (kind === "selected") {
        state.onlySelected = false;
        var onlySelected = $(".js-only-selected");
        if (onlySelected) onlySelected.setAttribute("aria-pressed", "false");
      }
      render();
    }

    function resetAll() {
      state.filters = {};
      state.onlyVerified = false;
      state.onlySelected = false;
      state.sort = { key: REL, dir: 1 };
      if (searchEl) searchEl.value = "";
      hideSuggestions();
      root.querySelectorAll("select[data-field]").forEach(function (el) {
        el.value = "";
      });
      root.querySelectorAll('[aria-pressed="true"]').forEach(function (el) {
        if (el.classList.contains("tint-swatch") || el.classList.contains("js-notes") || el.classList.contains("js-slash") || el.classList.contains("js-map-toggle")) return;
        el.setAttribute("aria-pressed", "false");
      });
      render();
    }

    function updateSelectionInfo() {
      if (selectedEl) selectedEl.textContent = String(state.selected.size);
      var toggleAll = $(".js-select-all");
      if (toggleAll) {
        var selectable = state.filtered.filter(function (item) {
          return item.f != null;
        });
        toggleAll.checked = selectable.length > 0 && selectable.every(function (item) {
          return state.selected.has(key(item));
        });
        if (selectable.length > 0) {
          toggleAll.title = state.selected.size + " de " + selectable.length + " seleccionados";
        }
      }
    }

    function updateFilterChips() {
      var filterChipsEl = $(".js-filter-chips");
      if (!filterChipsEl) return;

      var activeFilters = [];
      config.selects.forEach(function (select) {
        var value = state.filters[select.field];
        if (value) {
          activeFilters.push({ field: select.field, label: select.label.split(":")[0], value: value });
        }
      });

      if (activeFilters.length === 0) {
        filterChipsEl.style.display = "none";
        filterChipsEl.innerHTML = "";
        return;
      }

      filterChipsEl.style.display = "flex";
      var html = activeFilters.map(function (filter) {
        return '<span class="filter-chip">' +
          esc(filter.label) + ": " + esc(filter.value) +
          '<button type="button" class="filter-chip__remove" data-field="' + esc(filter.field) + '" aria-label="Eliminar filtro ' + esc(filter.value) + '">×</button>' +
          '</span>';
      }).join("");

      filterChipsEl.innerHTML = html;

      filterChipsEl.querySelectorAll(".filter-chip__remove").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var field = btn.dataset.field;
          state.filters[field] = "";
          var select = root.querySelector('[data-field="' + field + '"]');
          if (select) select.value = "";
          render();
        });
      });
    }

    function syncUrl(push) {
      if (!window.history || !window.history.replaceState) return;
      var params = new URLSearchParams();
      if (state.filters.q) params.set("q", state.filters.q);
      config.selects.forEach(function (select) {
        if (state.filters[select.field]) params.set(select.field, state.filters[select.field]);
      });
      if (state.onlyVerified) params.set("v", "1");
      if (state.sort.key !== REL) params.set("o", (state.sort.dir === 1 ? "" : "-") + state.sort.key);
      if (state.page > 1) params.set("p", String(state.page));
      var query = params.toString();
      window.history[push ? "pushState" : "replaceState"](null, "", query ? "?" + query : window.location.pathname);
    }

    function readUrl() {
      var params = new URLSearchParams(window.location.search);
      state.filters = {};
      if (params.get("q")) state.filters.q = norm(params.get("q"));
      if (searchEl) searchEl.value = params.get("q") || "";
      config.selects.forEach(function (select) {
        var value = params.get(select.field);
        if (value) state.filters[select.field] = value;
      });
      state.onlyVerified = params.get("v") === "1";
      var order = params.get("o") || "";
      var field = order.replace(/^-/, "");
      var known = config.columns.some(function (column) { return column.field === field; });
      state.sort = known ? { key: field, dir: order.charAt(0) === "-" ? -1 : 1 } : { key: REL, dir: 1 };
      state.page = parseInt(params.get("p"), 10) || 1;
    }

    // Atras y adelante: la URL manda y los controles se ponen al dia.
    function onPopState() {
      readUrl();
      hideSuggestions();
      config.selects.forEach(function (select) {
        var el = $('[data-field="' + select.field + '"]');
        if (el) el.value = state.filters[select.field] || "";
      });
      var verified = $(".js-verified");
      if (verified) verified.setAttribute("aria-pressed", String(state.onlyVerified));
      applyColumns();
      render("pop");
    }

    var SHORTCUT_KEY = "radio-shortcut-slash";

    function bindShortcuts() {
      var toggle = $(".js-slash");
      var enabled = readStore(SHORTCUT_KEY) !== false;
      var paint = function () {
        if (toggle) toggle.setAttribute("aria-pressed", String(enabled));
      };
      paint();
      if (toggle) {
        // WCAG 2.1.4: un atajo de un solo caracter tiene que poder apagarse.
        toggle.addEventListener("click", function () {
          enabled = !enabled;
          writeStore(SHORTCUT_KEY, enabled);
          paint();
        });
      }

      document.addEventListener("keydown", function (event) {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
        var target = event.target;
        var typing = target.isContentEditable || target.tagName === "TEXTAREA" || target.tagName === "SELECT" ||
          (target.tagName === "INPUT" && target.type !== "checkbox");

        if (event.key === "/" && enabled && !typing) {
          event.preventDefault();
          searchEl.focus();
          searchEl.select();
        } else if (event.key === "Escape" && (target === searchEl || !typing)) {
          // La lista de sugerencias se cierra antes (su manejador hace preventDefault).
          if (searchEl.value) {
            searchEl.value = "";
            state.filters.q = "";
            hideSuggestions();
            render();
          } else if (target === searchEl) {
            searchEl.blur();
          }
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && target.classList.contains("js-row")) {
          var boxes = Array.prototype.slice.call(bodyEl.querySelectorAll(".js-row"));
          var next = boxes[boxes.indexOf(target) + (event.key === "ArrowDown" ? 1 : -1)];
          event.preventDefault();
          if (next) next.focus();
        }
        // Espacio marca la fila enfocada: es el comportamiento nativo de la casilla.
      });
    }

    function selectionRows() {
      return state.items.filter(function (item) {
        return item.f != null && state.selected.has(key(item));
      });
    }

    /*
      El foco nunca sale del input: el lector de pantalla sigue la opcion
      resaltada por aria-activedescendant. Sin ese atributo, mover las flechas
      cambiaba el resaltado visual y no anunciaba nada, con el agravante de que
      la lista si declara role="listbox" y por tanto se anuncia como existente.
    */
    function updateSuggestionFocus(items) {
      items.forEach(function (item, index) {
        var on = index === state.suggestionFocused;
        item.classList.toggle("focused", on);
        item.setAttribute("aria-selected", String(on));
        if (on) item.scrollIntoView({ block: "nearest" });
      });
      if (!searchEl) return;
      var current = items[state.suggestionFocused];
      if (current) searchEl.setAttribute("aria-activedescendant", current.id);
      else searchEl.removeAttribute("aria-activedescendant");
    }

    var SUGGESTION_TYPES = {
      name: { icon: "◯", label: "nombre" },
      category: { icon: "◆", label: "categoría" },
      band: { icon: "■", label: "banda" },
    };

    function showSuggestions(suggestions) {
      if (!suggestionsEl) return;
      if (!suggestions || !suggestions.length) {
        hideSuggestions();
        return;
      }

      suggestionsEl.innerHTML = suggestions
        .map(function (suggestion, index) {
          var type = SUGGESTION_TYPES[suggestion.type] || SUGGESTION_TYPES.name;
          return '<div class="js-suggestion-item" role="option" aria-selected="false" id="sug-' +
            index + '" data-index="' + index + '">' +
            '<span class="suggestion-icon" aria-hidden="true">' + type.icon + "</span>" +
            '<span class="suggestion-text">' + esc(suggestion.text) + "</span>" +
            '<span class="suggestion-type">' + type.label + "</span>" +
            "</div>";
        })
        .join("");

      suggestionsEl.style.display = "block";
      state.suggestionShown = suggestions;
      state.suggestionFocused = -1;
      if (searchEl) {
        searchEl.setAttribute("aria-expanded", "true");
        searchEl.removeAttribute("aria-activedescendant");
      }

      suggestionsEl.querySelectorAll(".js-suggestion-item").forEach(function (item) {
        // mousedown + preventDefault mantiene el foco en el input, asi que el
        // click llega antes de que focusout cierre la lista. Sustituye al
        // temporizador sobre blur, fragil por los dos lados: corto perdia el
        // click, largo dejaba la lista colgada.
        item.addEventListener("mousedown", function (event) {
          event.preventDefault();
        });
        item.addEventListener("click", function () {
          var chosen = state.suggestionShown[Number(item.dataset.index)];
          if (chosen) selectSuggestion(chosen);
        });
      });
    }

    function selectSuggestion(suggestion) {
      if (searchEl) searchEl.value = suggestion.text;
      state.filters.q = norm(suggestion.text);
      hideSuggestions();
      render();
    }

    function hideSuggestions() {
      if (suggestionsEl) suggestionsEl.style.display = "none";
      state.suggestionShown = [];
      state.suggestionFocused = -1;
      if (searchEl) {
        searchEl.setAttribute("aria-expanded", "false");
        searchEl.removeAttribute("aria-activedescendant");
      }
    }

    function suggestionsOpen() {
      return !!suggestionsEl && suggestionsEl.style.display !== "none" && state.suggestionShown.length > 0;
    }

    function bind() {
      if (searchEl) {
        var runSearch = debounce(function () {
          var query = norm(searchEl.value.trim());
          state.filters.q = query;
          if (query && state.suggestionIndex.length) showSuggestions(filterSuggestions(query, state.suggestionIndex));
          else hideSuggestions();
          render();
        }, 120);

        searchEl.addEventListener("input", runSearch);

        searchEl.addEventListener("keydown", function (event) {
          if (!suggestionsOpen()) {
            // Sin lista abierta, Escape limpia la busqueda: es el gesto que ya
            // se espera de un campo de tipo search.
            if (event.key === "Escape" && searchEl.value) {
              event.preventDefault();
              clearFilter("q");
            }
            return;
          }

          var items = suggestionsEl.querySelectorAll(".js-suggestion-item");
          if (event.key === "ArrowDown") {
            event.preventDefault();
            state.suggestionFocused = Math.min(state.suggestionFocused + 1, items.length - 1);
            updateSuggestionFocus(items);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            state.suggestionFocused = Math.max(state.suggestionFocused - 1, -1);
            updateSuggestionFocus(items);
          } else if (event.key === "Enter") {
            // Sin nada resaltado, Enter busca lo escrito en vez de elegir la
            // primera sugerencia: robar el Enter sorprende al usuario.
            event.preventDefault();
            var chosen = state.suggestionShown[state.suggestionFocused];
            if (chosen) selectSuggestion(chosen);
            else hideSuggestions();
          } else if (event.key === "Escape" && suggestionsOpen()) {
            event.preventDefault();
            hideSuggestions();
          }
        });

        searchEl.addEventListener("focus", function () {
          var query = norm(searchEl.value.trim());
          if (query && state.suggestionIndex.length) showSuggestions(filterSuggestions(query, state.suggestionIndex));
        });

        var wrapper = $(".search-input-wrapper");
        if (wrapper) {
          wrapper.addEventListener("focusout", function (event) {
            if (!wrapper.contains(event.relatedTarget)) hideSuggestions();
          });
          document.addEventListener("mousedown", function (event) {
            if (!wrapper.contains(event.target)) hideSuggestions();
          });
        }
      }

      config.selects.forEach(function (select) {
        var el = $('[data-field="' + select.field + '"]');
        if (!el) return;
        fillSelect(el, config.facets[select.field] || [], select.label);
        if (state.filters[select.field]) el.value = state.filters[select.field];
        el.addEventListener("change", function () {
          state.filters[select.field] = el.value;
          render();
        });
      });

      root.addEventListener("change", function (event) {
        var target = event.target;
        if (target.classList.contains("js-row")) {
          if (target.checked) state.selected.add(target.dataset.key);
          else state.selected.delete(target.dataset.key);
          updateSelectionInfo();
        }
        if (target.classList.contains("js-select-all")) {
          state.filtered.forEach(function (item) {
            if (item.f == null) return;
            if (target.checked) state.selected.add(key(item));
            else state.selected.delete(key(item));
          });
          render();
        }
      });

      // La cabecera ordenable es un <button> dentro del <th>. Antes el
      // manejador colgaba del propio <th>, que no recibe foco: ordenar la
      // tabla era imposible sin raton. El aria-sort sigue en el <th>, que es
      // donde lo espera la especificacion, y lo sincroniza syncSortIndicators.
      root.querySelectorAll("[data-sort-btn]").forEach(function (button) {
        button.addEventListener("click", function () {
          var field = button.dataset.sortBtn;
          if (state.sort.key === field) state.sort.dir *= -1;
          else state.sort = { key: field, dir: 1 };
          render();
        });
      });

      var verified = $(".js-verified");
      if (verified) {
        verified.setAttribute("aria-pressed", String(state.onlyVerified));
        verified.addEventListener("click", function () {
          state.onlyVerified = !state.onlyVerified;
          verified.setAttribute("aria-pressed", String(state.onlyVerified));
          render();
        });
      }

      var onlySelected = $(".js-only-selected");
      if (onlySelected) {
        onlySelected.addEventListener("click", function () {
          state.onlySelected = !state.onlySelected;
          onlySelected.setAttribute("aria-pressed", String(state.onlySelected));
          render();
        });
      }

      // Delegado en vez de enlazado al boton: el estado vacio pinta sus
      // propios botones de limpiar mucho despues de que bind() haya corrido.
      root.addEventListener("click", function (event) {
        var target = event.target.closest ? event.target.closest(".js-reset, .js-clear-one") : null;
        if (!target) return;
        if (target.classList.contains("js-reset")) resetAll();
        else clearFilter(target.dataset.clearField ? "select" : target.dataset.clear, target.dataset.clearField);
      });

      root.querySelectorAll("[data-preset]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          config.presets(btn.dataset.preset, state, render);
        });
      });

      var csvButton = $(".js-csv");
      if (csvButton) {
        csvButton.addEventListener("click", function () {
          var rows = selectionRows();
          if (!rows.length) {
            window.alert("No hay nada seleccionado. Marca filas o usa un preset.");
            return;
          }
          download(config.csvName, chirpRows(rows.map(config.toChirp)));
        });
      }

      var previewButton = $(".js-preview");
      if (previewButton) {
        previewButton.addEventListener("click", function () {
          var preview = $(".js-csv-preview");
          var rows = selectionRows();
          preview.textContent = rows.length ? chirpRows(rows.map(config.toChirp)) : "(sin selección)";
          preview.classList.toggle("show");
        });
      }

      var tilesButton = $(".js-map-tiles");
      if (tilesButton) {
        tilesButton.addEventListener("click", function () {
          mapApi.enableTiles();
          $(".js-map-notice").hidden = true;
          $(".js-map-canvas").focus();
        });
      }

      var pager = $(".js-pager");
      if (pager) {
        pager.addEventListener("click", function (event) {
          var button = event.target.closest("[data-page]");
          if (!button || button.getAttribute("aria-disabled") === "true") return;
          var to = { first: 1, prev: state.page - 1, next: state.page + 1, last: pageCount() };
          goToPage(to[button.dataset.page]);
        });
      }

      window.addEventListener("popstate", onPopState);
      bindShortcuts();

      var mapButton = $(".js-map-toggle");
      if (mapButton) {
        mapButton.addEventListener("click", function () {
          var container = $(".js-map");
          var open = container.classList.toggle("open");
          mapButton.setAttribute("aria-pressed", String(open));
          container.setAttribute("aria-hidden", String(!open));
          if (!open) return;
          container.scrollIntoView({ block: "start" });
          openMap(container);
        });
      }
    }

    function openMap(container) {
      var canvas = $(".js-map-canvas");
      var notice = $(".js-map-notice");
      notice.hidden = mapApi.hasTiles();
      canvas.setAttribute("data-state", "cargando");
      mapApi
        .ensure()
        .then(function () {
          canvas.setAttribute("data-state", "listo");
          drawMap();
        })
        .catch(function () {
          canvas.setAttribute("data-state", "error");
          canvas.innerHTML = '<div class="empty-state">No se ha podido cargar la biblioteca del mapa. Recarga la página para volver a intentarlo.</div>';
        });
    }

    if (statusEl) statusEl.textContent = "Cargando datos…";

    fetch(config.src)
      .then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      })
      .then(function (payload) {
        state.items = config.extract(payload);
        config.facets = payload.facetas || {};
        state.suggestionIndex = buildSuggestions(state.items, config);
        readUrl();
        bind();
        bindBar();
        applyColumns();
        if (statusEl) statusEl.textContent = "";
        render();
      })
      .catch(function (error) {
        if (statusEl) {
          statusEl.innerHTML =
            '<span class="mono-dim">No se pudieron cargar los datos (' +
            esc(error.message) +
            "). Si has abierto el fichero directamente desde disco, sirve la carpeta con <code>npm run dev</code>.</span>";
        }
      });
  }

  RADIO.explorer = { mount: mount, clip: clip, esc: esc, fmtMhz: fmtMhz, norm: norm, parseShift: parseShift, chirpRows: chirpRows, download: download };
})();
