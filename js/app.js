/*
 * Voyage Fuel & Emissions Log — browser wiring.
 * All arithmetic lives in js/calc.js (unit-tested under Node);
 * this file only reads files, renders, and handles downloads.
 */
(function () {
  'use strict';

  var Calc = window.VoyageCalc;

  var TEMPLATE_CSV = [
    'date,vessel,voyage,from_port,to_port,fuel_type,fuel_tonnes,distance_nm,hours_underway,cargo_tonnes,notes',
    '2026-01-15,Example Vessel,V-001,Port A,Port B,VLSFO,12.4,210,19.5,5000,Replace this example row with your own noon-report figures',
    ''
  ].join('\n');

  var state = {
    rows: [],            // validated + enriched rows, unfiltered
    sourceLabel: null,   // human description of where the data came from
    isDemo: false
  };

  var el = {};
  ['load-demo', 'csv-file', 'download-template', 'data-status', 'messages',
   'message-list', 'results', 'filter-vessel', 'filter-fuel', 'filter-from',
   'filter-to', 'clear-filters', 'kpi-ledger', 'kpi-note', 'chart-daily',
   'chart-scatter', 'chart-vessel', 'voyage-table', 'export-csv',
   'export-json', 'factor-table'].forEach(function (id) {
    el[id] = document.getElementById(id);
  });

  /* ------------------------------------------------------------ utils */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmt(value, places) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return value.toLocaleString('en-GB', {
      minimumFractionDigits: places, maximumFractionDigits: places
    });
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* -------------------------------------------------------- ingestion */

  function ingest(csvText, sourceLabel, isDemo) {
    var parsed;
    try {
      parsed = Calc.parseCsv(csvText);
    } catch (err) {
      showMessages([{ kind: 'error', text: 'Could not read that file: ' + err.message }]);
      return;
    }
    var result = Calc.validateRows(parsed);
    var messages = result.errors.map(function (t) { return { kind: 'error', text: t }; })
      .concat(result.warnings.map(function (t) { return { kind: 'warning', text: t }; }));
    showMessages(messages);

    if (result.rows.length === 0) {
      el['data-status'].innerHTML = 'No usable rows came out of <strong>' + esc(sourceLabel) +
        '</strong>. Read the import notes above, fix the file, and try again.';
      return;
    }

    state.rows = result.rows;
    state.sourceLabel = sourceLabel;
    state.isDemo = isDemo;

    var vessels = Calc.groupByVessel(result.rows).map(function (g) { return g.key; });
    var dates = result.rows.map(function (r) { return r.date; }).sort();
    el['data-status'].innerHTML =
      (isDemo ? '<strong>Demo data loaded</strong> — invented figures, ' : 'Loaded <strong>' + esc(sourceLabel) + '</strong> — ') +
      result.rows.length + ' noon reports, ' + vessels.length +
      (vessels.length === 1 ? ' vessel' : ' vessels') + ', ' +
      dates[0] + ' to ' + dates[dates.length - 1] + '.' +
      (result.errors.length ? ' ' + result.errors.length + ' row(s) were rejected; see the import notes.' : '');

    populateFilters();
    el.results.hidden = false;
    render();
  }

  function showMessages(messages) {
    if (!messages.length) { el.messages.hidden = true; return; }
    el['message-list'].innerHTML = messages.map(function (m) {
      return '<li class="' + m.kind + '">' + esc(m.text) + '</li>';
    }).join('');
    el.messages.hidden = false;
  }

  function populateFilters() {
    var vessels = Calc.groupByVessel(state.rows).map(function (g) { return g.key; });
    el['filter-vessel'].innerHTML = '<option value="">All vessels</option>' +
      vessels.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');

    var fuels = [];
    state.rows.forEach(function (r) { if (fuels.indexOf(r.fuelType) === -1) fuels.push(r.fuelType); });
    fuels.sort();
    el['filter-fuel'].innerHTML = '<option value="">All fuel types</option>' +
      fuels.map(function (f) {
        return '<option value="' + esc(f) + '">' + esc(Calc.EMISSION_FACTORS[f].label) + '</option>';
      }).join('');

    var dates = state.rows.map(function (r) { return r.date; }).sort();
    el['filter-from'].value = '';
    el['filter-to'].value = '';
    el['filter-from'].min = el['filter-to'].min = dates[0];
    el['filter-from'].max = el['filter-to'].max = dates[dates.length - 1];
  }

  function currentSelection() {
    return Calc.detectAnomalies(Calc.filterRows(state.rows, {
      vessel: el['filter-vessel'].value || null,
      fuelType: el['filter-fuel'].value || null,
      from: el['filter-from'].value || null,
      to: el['filter-to'].value || null
    }));
  }

  /* --------------------------------------------------------- rendering */

  function render() {
    var rows = currentSelection();
    renderKpis(rows);
    renderDailyChart(rows);
    renderScatter(rows);
    renderVesselChart(rows);
    renderTable(rows);
  }

  function renderKpis(rows) {
    var s = Calc.summarise(rows);
    var items = [
      ['Fuel burned', fmt(s.totalFuelTonnes, 1), 't'],
      ['CO₂ emitted', fmt(s.totalCo2Tonnes, 1), 't'],
      ['Distance steamed', fmt(s.totalDistanceNm, 0), 'nm'],
      ['Average speed', fmt(s.avgSpeedKn, 1), 'kn'],
      ['Fuel per mile', fmt(s.fuelPerNm, 3), 't/nm'],
      ['CO₂ per mile', fmt(s.co2KgPerNm, 0), 'kg/nm']
    ];
    el['kpi-ledger'].innerHTML = items.map(function (item) {
      return '<div><dt>' + item[0] + '</dt><dd>' + item[1] +
        '<span class="unit">' + item[2] + '</span></dd></div>';
    }).join('');

    var note = s.records + (s.records === 1 ? ' noon report' : ' noon reports') +
      ' across ' + s.vessels + (s.vessels === 1 ? ' vessel' : ' vessels') + '.';
    if (s.inPortFuelTonnes > 0) {
      note += ' Of the fuel total, ' + fmt(s.inPortFuelTonnes, 1) +
        ' t was burned in port or at anchor and is excluded from the per-mile figures.';
    }
    if (state.isDemo) note += ' Demo data — invented figures.';
    el['kpi-note'].textContent = note;
  }

  function svgOpen(width, height, label) {
    return '<svg viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      esc(label) + '" xmlns="http://www.w3.org/2000/svg">';
  }

  function niceCeil(value) {
    if (value <= 0) return 1;
    var magnitude = Math.pow(10, Math.floor(Math.log10(value)));
    var scaled = value / magnitude;
    var step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
    return step * magnitude;
  }

  function renderDailyChart(rows) {
    var days = Calc.groupByDay(rows);
    if (!days.length) { el['chart-daily'].innerHTML = '<p class="chart-empty">No rows in this selection.</p>'; return; }

    var W = 880, H = 300, L = 52, R = 52, T = 16, B = 44;
    var plotW = W - L - R, plotH = H - T - B;
    var maxFuel = niceCeil(Math.max.apply(null, days.map(function (d) { return d.summary.totalFuelTonnes; })));
    var maxCo2 = niceCeil(Math.max.apply(null, days.map(function (d) { return d.summary.totalCo2Tonnes; })));
    var band = plotW / days.length;
    var barW = Math.min(38, band * 0.58);

    var out = [svgOpen(W, H, 'Bar chart of fuel burned per day with a line for CO2 emitted per day')];
    for (var i = 0; i <= 4; i++) {
      var y = T + plotH - (plotH * i / 4);
      out.push('<line class="gridline" x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '"/>');
      out.push('<text x="' + (L - 6) + '" y="' + (y + 3) + '" text-anchor="end">' + fmt(maxFuel * i / 4, maxFuel < 10 ? 1 : 0) + '</text>');
      out.push('<text x="' + (W - R + 6) + '" y="' + (y + 3) + '">' + fmt(maxCo2 * i / 4, maxCo2 < 10 ? 1 : 0) + '</text>');
    }
    out.push('<text x="' + L + '" y="' + (T - 4) + '">fuel (t)</text>');
    out.push('<text x="' + (W - R) + '" y="' + (T - 4) + '" text-anchor="end">CO₂ (t)</text>');

    var points = [];
    days.forEach(function (d, idx) {
      var cx = L + band * idx + band / 2;
      var fuelH = plotH * d.summary.totalFuelTonnes / maxFuel;
      out.push('<rect class="bar-fuel" x="' + (cx - barW / 2) + '" y="' + (T + plotH - fuelH) +
        '" width="' + barW + '" height="' + fuelH + '"><title>' + esc(d.key) + ': ' +
        fmt(d.summary.totalFuelTonnes, 1) + ' t fuel, ' + fmt(d.summary.totalCo2Tonnes, 1) + ' t CO₂</title></rect>');
      points.push([cx, T + plotH - plotH * d.summary.totalCo2Tonnes / maxCo2]);
      var label = d.key.slice(5); // MM-DD
      out.push('<text x="' + cx + '" y="' + (H - B + 16) + '" text-anchor="middle">' + esc(label) + '</text>');
    });
    out.push('<polyline class="line-co2" points="' +
      points.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '"/>');
    points.forEach(function (p) {
      out.push('<circle class="dot-co2" cx="' + p[0] + '" cy="' + p[1] + '" r="3.2"/>');
    });
    out.push('<line class="axis" x1="' + L + '" y1="' + (T + plotH) + '" x2="' + (W - R) + '" y2="' + (T + plotH) + '"/>');
    out.push('</svg>');
    el['chart-daily'].innerHTML = out.join('');
  }

  function renderScatter(rows) {
    var pts = rows.filter(function (r) { return r.avgSpeedKn !== null && r.fuelPerNm !== null; });
    if (!pts.length) { el['chart-scatter'].innerHTML = '<p class="chart-empty">No underway rows with both speed and distance in this selection.</p>'; return; }

    var W = 880, H = 300, L = 58, R = 20, T = 16, B = 44;
    var plotW = W - L - R, plotH = H - T - B;
    var maxSpeed = niceCeil(Math.max.apply(null, pts.map(function (r) { return r.avgSpeedKn; })) * 1.1);
    var maxFuel = niceCeil(Math.max.apply(null, pts.map(function (r) { return r.fuelPerNm; })) * 1.15);

    var out = [svgOpen(W, H, 'Scatter chart of average speed against fuel burned per nautical mile')];
    for (var i = 0; i <= 4; i++) {
      var y = T + plotH - (plotH * i / 4);
      out.push('<line class="gridline" x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '"/>');
      out.push('<text x="' + (L - 6) + '" y="' + (y + 3) + '" text-anchor="end">' + fmt(maxFuel * i / 4, 3) + '</text>');
      var x = L + plotW * i / 4;
      out.push('<text x="' + x + '" y="' + (H - B + 16) + '" text-anchor="middle">' + fmt(maxSpeed * i / 4, 0) + '</text>');
    }
    out.push('<text x="' + L + '" y="' + (T - 4) + '">fuel (t/nm)</text>');
    out.push('<text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">average speed (kn)</text>');

    pts.forEach(function (r) {
      var cx = L + plotW * r.avgSpeedKn / maxSpeed;
      var cy = T + plotH - plotH * r.fuelPerNm / maxFuel;
      var flagged = r.flags.some(function (f) { return f.kind === 'high' || f.kind === 'low'; });
      out.push('<circle class="' + (flagged ? 'dot-flagged' : 'dot-scatter') + '" cx="' + cx.toFixed(1) +
        '" cy="' + cy.toFixed(1) + '" r="5"><title>' + esc(r.vessel) + ', ' + esc(r.date) + ': ' +
        fmt(r.avgSpeedKn, 1) + ' kn, ' + fmt(r.fuelPerNm, 3) + ' t/nm' +
        (flagged ? ' (flagged)' : '') + '</title></circle>');
    });
    out.push('<line class="axis" x1="' + L + '" y1="' + (T + plotH) + '" x2="' + (W - R) + '" y2="' + (T + plotH) + '"/>');
    out.push('<line class="axis" x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (T + plotH) + '"/>');
    out.push('</svg>');
    el['chart-scatter'].innerHTML = out.join('');
  }

  function renderVesselChart(rows) {
    var groups = Calc.groupByVessel(rows);
    if (!groups.length) { el['chart-vessel'].innerHTML = '<p class="chart-empty">No rows in this selection.</p>'; return; }

    var rowH = 34, L = 210, R = 90, T = 8;
    var W = 880, H = T + groups.length * rowH + 8;
    var plotW = W - L - R;
    var maxCo2 = niceCeil(Math.max.apply(null, groups.map(function (g) { return g.summary.totalCo2Tonnes; })));

    var out = [svgOpen(W, H, 'Bar chart of total CO2 emissions by vessel')];
    groups.forEach(function (g, idx) {
      var y = T + idx * rowH;
      var w = plotW * g.summary.totalCo2Tonnes / maxCo2;
      out.push('<text x="' + (L - 10) + '" y="' + (y + 17) + '" text-anchor="end">' + esc(g.key) + '</text>');
      out.push('<rect class="bar-vessel" x="' + L + '" y="' + (y + 4) + '" width="' + Math.max(w, 1) +
        '" height="18"><title>' + esc(g.key) + ': ' + fmt(g.summary.totalCo2Tonnes, 1) + ' t CO₂</title></rect>');
      out.push('<text x="' + (L + w + 8) + '" y="' + (y + 17) + '">' + fmt(g.summary.totalCo2Tonnes, 1) + ' t</text>');
    });
    out.push('</svg>');
    el['chart-vessel'].innerHTML = out.join('');
  }

  function renderTable(rows) {
    var tbody = el['voyage-table'].querySelector('tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="11">No noon reports match these filters.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var leg = (r.fromPort || r.toPort)
        ? esc(r.fromPort || '—') + ' → ' + esc(r.toPort || '—')
        : esc(r.voyage || '—');
      if (r.voyage && (r.fromPort || r.toPort)) leg += '<span class="row-note">' + esc(r.voyage) + '</span>';
      var flags = r.flags.map(function (f) {
        return '<span class="flag-note">⚑ ' + esc(f.text) + '</span>';
      }).join('');
      var note = r.notes ? '<span class="row-note">' + esc(r.notes) + '</span>' : '';
      var flagged = r.flags.some(function (f) { return f.kind === 'high' || f.kind === 'low'; });
      return '<tr' + (flagged ? ' class="flagged"' : '') + '>' +
        '<td>' + esc(r.date) + '</td>' +
        '<td>' + esc(r.vessel) + '</td>' +
        '<td>' + leg + '</td>' +
        '<td>' + esc(r.fuelType) + '</td>' +
        '<td class="num">' + fmt(r.fuelTonnes, 1) + '</td>' +
        '<td class="num">' + fmt(r.co2Tonnes, 1) + '</td>' +
        '<td class="num">' + fmt(r.distanceNm, 0) + '</td>' +
        '<td class="num">' + fmt(r.hoursUnderway, 1) + '</td>' +
        '<td class="num">' + fmt(r.avgSpeedKn, 1) + '</td>' +
        '<td class="num">' + fmt(r.fuelPerNm, 3) + '</td>' +
        '<td>' + flags + note + '</td></tr>';
    }).join('');
  }

  function renderFactorTable() {
    var tbody = el['factor-table'].querySelector('tbody');
    tbody.innerHTML = Object.keys(Calc.EMISSION_FACTORS).map(function (key) {
      var f = Calc.EMISSION_FACTORS[key];
      return '<tr><td>' + esc(f.label) + '</td><td>' + esc(f.grades || '—') +
        '</td><td class="num">' + f.factor.toFixed(3) + '</td></tr>';
    }).join('');
  }

  /* ------------------------------------------------------------- events */

  el['load-demo'].addEventListener('click', function () {
    ingest(window.DEMO_CSV, 'the bundled demo dataset', true);
  });

  el['csv-file'].addEventListener('change', function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { ingest(String(reader.result), file.name, false); };
    reader.onerror = function () {
      showMessages([{ kind: 'error', text: 'The browser could not read ' + file.name + '.' }]);
    };
    reader.readAsText(file);
    event.target.value = ''; // allow re-importing the same file after edits
  });

  el['download-template'].addEventListener('click', function () {
    download('noon-report-template.csv', TEMPLATE_CSV, 'text/csv');
  });

  ['filter-vessel', 'filter-fuel', 'filter-from', 'filter-to'].forEach(function (id) {
    el[id].addEventListener('change', render);
  });

  el['clear-filters'].addEventListener('click', function () {
    el['filter-vessel'].value = '';
    el['filter-fuel'].value = '';
    el['filter-from'].value = '';
    el['filter-to'].value = '';
    render();
  });

  el['export-csv'].addEventListener('click', function () {
    download('voyage-summary.csv', Calc.buildSummaryCsv(currentSelection()), 'text/csv');
  });

  el['export-json'].addEventListener('click', function () {
    var payload = Calc.buildExportJson(currentSelection(), {
      generatedAt: new Date().toISOString(),
      source: state.isDemo ? 'bundled demo dataset (invented figures)' : state.sourceLabel
    });
    download('voyage-fuel-emissions.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  renderFactorTable();
})();
