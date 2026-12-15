/*
 * Voyage Fuel & Emissions Log — calculation core.
 *
 * Pure functions only: no DOM access, so this file runs in the browser
 * (as window.VoyageCalc) and under Node for the unit tests
 * (module.exports). Keep it that way.
 *
 * Emission factors are tank-to-wake CO2 only, in tonnes of CO2 per tonne
 * of fuel burned. Sources are cited in README.md ("Methodology").
 * This is an operational logbook tool, not a compliance instrument:
 * it does not certify IMO DCS, CII, EU MRV or EU ETS figures.
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Emission factors                                                    */
  /* ------------------------------------------------------------------ */

  // Default tank-to-wake CO2 factors (t CO2 / t fuel), consistent with
  // IMO MEPC.364(79) Table 1 and Regulation (EU) 2015/757 Annex I as
  // amended by Commission Delegated Regulation (EU) 2023/2776.
  var EMISSION_FACTORS = {
    HFO:          { factor: 3.114, label: 'Heavy fuel oil (HFO)',            grades: 'ISO 8217 RME–RMK' },
    LFO:          { factor: 3.151, label: 'Light fuel oil / VLSFO (LFO)',    grades: 'ISO 8217 RMA–RMD' },
    MDO:          { factor: 3.206, label: 'Marine diesel oil (MDO)',         grades: 'ISO 8217 DMX–DMB' },
    MGO:          { factor: 3.206, label: 'Marine gas oil (MGO)',            grades: 'ISO 8217 DMX–DMB' },
    LNG:          { factor: 2.750, label: 'Liquefied natural gas (LNG)',     grades: 'CO2 only; methane slip excluded' },
    LPG_PROPANE:  { factor: 3.000, label: 'LPG — propane',                   grades: '' },
    LPG_BUTANE:   { factor: 3.030, label: 'LPG — butane',                    grades: '' },
    METHANOL:     { factor: 1.375, label: 'Methanol (fossil)',               grades: '' },
    ETHANOL:      { factor: 1.913, label: 'Ethanol',                         grades: '' }
  };

  // Spellings a noon report might use, mapped to the canonical keys above.
  var FUEL_ALIASES = {
    'HFO': 'HFO', 'HEAVY FUEL OIL': 'HFO', 'IFO': 'HFO', 'IFO380': 'HFO', 'IFO 380': 'HFO',
    'LFO': 'LFO', 'LIGHT FUEL OIL': 'LFO', 'VLSFO': 'LFO', 'ULSFO': 'LFO',
    'MDO': 'MDO', 'MARINE DIESEL OIL': 'MDO',
    'MGO': 'MGO', 'MARINE GAS OIL': 'MGO', 'GAS OIL': 'MGO', 'DMA': 'MGO',
    'LNG': 'LNG', 'LIQUEFIED NATURAL GAS': 'LNG',
    'LPG PROPANE': 'LPG_PROPANE', 'LPG-PROPANE': 'LPG_PROPANE', 'PROPANE': 'LPG_PROPANE',
    'LPG BUTANE': 'LPG_BUTANE', 'LPG-BUTANE': 'LPG_BUTANE', 'BUTANE': 'LPG_BUTANE',
    'METHANOL': 'METHANOL', 'ETHANOL': 'ETHANOL'
  };

  function normaliseFuelType(raw) {
    if (raw === null || raw === undefined) return null;
    var key = String(raw).trim().toUpperCase().replace(/_/g, ' ');
    return Object.prototype.hasOwnProperty.call(FUEL_ALIASES, key) ? FUEL_ALIASES[key] : null;
  }

  function co2Tonnes(fuelType, fuelTonnes) {
    var entry = EMISSION_FACTORS[fuelType];
    if (!entry) throw new Error('Unknown fuel type: ' + fuelType);
    return fuelTonnes * entry.factor;
  }

  /* ------------------------------------------------------------------ */
  /* CSV parsing (RFC 4180 subset: quotes, escaped quotes, CRLF, BOM)    */
  /* ------------------------------------------------------------------ */

  function parseCsv(text) {
    if (typeof text !== 'string') throw new TypeError('parseCsv expects a string');
    var src = text.replace(/^\uFEFF/, '');
    var records = [];
    var field = '';
    var record = [];
    var inQuotes = false;
    var i = 0;

    function endField() { record.push(field); field = ''; }
    function endRecord() {
      endField();
      // Skip fully blank lines.
      if (!(record.length === 1 && record[0].trim() === '')) records.push(record);
      record = [];
    }

    while (i < src.length) {
      var ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i += 1; continue;
        }
        field += ch; i += 1; continue;
      }
      if (ch === '"') { inQuotes = true; i += 1; continue; }
      if (ch === ',') { endField(); i += 1; continue; }
      if (ch === '\r') { if (src[i + 1] === '\n') i += 1; endRecord(); i += 1; continue; }
      if (ch === '\n') { endRecord(); i += 1; continue; }
      field += ch; i += 1;
    }
    if (inQuotes) throw new Error('CSV ends inside a quoted field — check for a missing closing quote.');
    if (field !== '' || record.length > 0) endRecord();

    if (records.length === 0) return { headers: [], rows: [] };
    var headers = records[0].map(function (h) { return h.trim().toLowerCase(); });
    var rows = records.slice(1).map(function (cells, idx) {
      var obj = { _line: idx + 2 }; // 1-based line number in the source file
      headers.forEach(function (h, j) { obj[h] = (cells[j] === undefined ? '' : cells[j]).trim(); });
      return obj;
    });
    return { headers: headers, rows: rows };
  }

  /* ------------------------------------------------------------------ */
  /* Row validation + enrichment                                         */
  /* ------------------------------------------------------------------ */

  var REQUIRED_COLUMNS = ['date', 'vessel', 'fuel_type', 'fuel_tonnes', 'distance_nm', 'hours_underway'];
  var OPTIONAL_COLUMNS = ['voyage', 'from_port', 'to_port', 'cargo_tonnes', 'notes'];

  function parseNumber(raw) {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    var n = Number(String(raw).replace(/,/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }

  function isIsoDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }

  /*
   * validateRows(parsed) -> { rows, errors, warnings }
   * Rows with errors are excluded from `rows` but reported with their
   * source line number so the user can fix the noon report and re-import.
   * Warnings keep the row: the figures are usable but worth a second look.
   */
  function validateRows(parsed) {
    var errors = [];
    var warnings = [];
    var rows = [];

    var missing = REQUIRED_COLUMNS.filter(function (c) { return parsed.headers.indexOf(c) === -1; });
    if (missing.length > 0) {
      errors.push('Missing required column(s): ' + missing.join(', ') +
        '. Expected header: ' + REQUIRED_COLUMNS.concat(OPTIONAL_COLUMNS).join(','));
      return { rows: rows, errors: errors, warnings: warnings };
    }
    if (parsed.rows.length === 0) {
      errors.push('The file has a header but no data rows.');
      return { rows: rows, errors: errors, warnings: warnings };
    }

    parsed.rows.forEach(function (raw) {
      var line = raw._line;
      var rowErrors = [];

      var date = (raw.date || '').trim();
      if (!isIsoDate(date)) rowErrors.push('line ' + line + ': date "' + raw.date + '" is not a valid YYYY-MM-DD date');

      var vessel = (raw.vessel || '').trim();
      if (!vessel) rowErrors.push('line ' + line + ': vessel is empty');

      var fuelType = normaliseFuelType(raw.fuel_type);
      if (!fuelType) {
        rowErrors.push('line ' + line + ': fuel_type "' + raw.fuel_type + '" is not recognised. Use one of: ' +
          Object.keys(EMISSION_FACTORS).join(', ') + ' (VLSFO is accepted and treated as LFO)');
      }

      var fuelTonnes = parseNumber(raw.fuel_tonnes);
      var distanceNm = parseNumber(raw.distance_nm);
      var hours = parseNumber(raw.hours_underway);
      var cargoTonnes = parseNumber(raw.cargo_tonnes);

      [['fuel_tonnes', fuelTonnes], ['distance_nm', distanceNm], ['hours_underway', hours]].forEach(function (pair) {
        if (pair[1] === null) rowErrors.push('line ' + line + ': ' + pair[0] + ' is empty');
        else if (Number.isNaN(pair[1])) rowErrors.push('line ' + line + ': ' + pair[0] + ' "' + raw[pair[0]] + '" is not a number');
        else if (pair[1] < 0) rowErrors.push('line ' + line + ': ' + pair[0] + ' cannot be negative');
      });
      if (cargoTonnes !== null && (Number.isNaN(cargoTonnes) || cargoTonnes < 0)) {
        rowErrors.push('line ' + line + ': cargo_tonnes "' + raw.cargo_tonnes + '" is not a valid non-negative number');
      }
      // Note: hours_underway may legitimately exceed 24 — a row can be a
      // whole leg, not only a single noon-to-noon day. Implausible
      // distance/hours combinations are caught by the speed check below.

      if (rowErrors.length > 0) { errors.push.apply(errors, rowErrors); return; }

      var co2 = co2Tonnes(fuelType, fuelTonnes);
      var underway = distanceNm > 0;
      var avgSpeedKn = hours > 0 ? distanceNm / hours : null;

      if (!underway && fuelTonnes > 0) {
        warnings.push('line ' + line + ': ' + vessel + ' burned ' + fuelTonnes +
          ' t with zero distance — treated as in-port / at-anchor consumption and left out of per-mile figures.');
      }
      if (underway && hours === 0) {
        warnings.push('line ' + line + ': ' + vessel + ' covered ' + distanceNm +
          ' nm with zero hours underway — average speed cannot be calculated for this row.');
      }
      if (avgSpeedKn !== null && avgSpeedKn > 35) {
        warnings.push('line ' + line + ': average speed works out at ' + avgSpeedKn.toFixed(1) +
          ' kn, which is implausible for most merchant vessels — check distance and hours.');
      }

      rows.push({
        line: line,
        date: date,
        vessel: vessel,
        voyage: (raw.voyage || '').trim(),
        fromPort: (raw.from_port || '').trim(),
        toPort: (raw.to_port || '').trim(),
        fuelType: fuelType,
        fuelTonnes: fuelTonnes,
        distanceNm: distanceNm,
        hoursUnderway: hours,
        cargoTonnes: cargoTonnes,
        notes: (raw.notes || '').trim(),
        co2Tonnes: co2,
        avgSpeedKn: avgSpeedKn,
        fuelPerNm: underway ? fuelTonnes / distanceNm : null,
        co2KgPerNm: underway ? (co2 * 1000) / distanceNm : null,
        // Operational intensity only — NOT an EEOI or CII figure.
        co2GramsPerCargoTonneNm: (underway && cargoTonnes)
          ? (co2 * 1e6) / (cargoTonnes * distanceNm) : null,
        flags: []
      });
    });

    rows.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1
        : a.vessel < b.vessel ? -1 : a.vessel > b.vessel ? 1 : 0;
    });

    return { rows: rows, errors: errors, warnings: warnings };
  }

  /* ------------------------------------------------------------------ */
  /* Aggregation                                                         */
  /* ------------------------------------------------------------------ */

  function median(values) {
    var sorted = values.filter(function (v) { return v !== null && v !== undefined && Number.isFinite(v); })
      .slice().sort(function (a, b) { return a - b; });
    if (sorted.length === 0) return null;
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  /* Quantile with linear interpolation (the numpy/pandas default), so the
   * browser and the Python pipeline report the same median/IQR. */
  function quantile(values, p) {
    var sorted = values.filter(function (v) { return v !== null && v !== undefined && Number.isFinite(v); })
      .slice().sort(function (a, b) { return a - b; });
    if (sorted.length === 0 || p < 0 || p > 1) return null;
    if (sorted.length === 1) return sorted[0];
    var pos = p * (sorted.length - 1);
    var base = Math.floor(pos);
    var rest = pos - base;
    return sorted[base] + rest * (sorted[Math.min(base + 1, sorted.length - 1)] - sorted[base]);
  }

  /* EU MRV derived metrics. The EMSA publication file gives fuel, CO2,
   * hours at sea and per-distance indicators, but no total distance, so
   * distance is recovered from the published per-mile figure. */
  function derivedDistanceNm(fuelTonnes, fuelKgPerNm) {
    if (!Number.isFinite(fuelTonnes) || !Number.isFinite(fuelKgPerNm) || fuelKgPerNm <= 0) return null;
    return fuelTonnes * 1000 / fuelKgPerNm;
  }

  function avgSpeedKn(distanceNm, hoursAtSea) {
    if (!Number.isFinite(distanceNm) || !Number.isFinite(hoursAtSea) || hoursAtSea <= 0) return null;
    return distanceNm / hoursAtSea;
  }

  function co2PerFuelTonne(co2Tonnes, fuelTonnes) {
    if (!Number.isFinite(co2Tonnes) || !Number.isFinite(fuelTonnes) || fuelTonnes <= 0) return null;
    return co2Tonnes / fuelTonnes;
  }

  function summarise(rows) {
    var totalFuel = 0, totalCo2 = 0, totalDistance = 0, totalHours = 0;
    var underwayFuel = 0, underwayCo2 = 0, underwayDistance = 0;
    var vessels = {};
    rows.forEach(function (r) {
      totalFuel += r.fuelTonnes;
      totalCo2 += r.co2Tonnes;
      totalDistance += r.distanceNm;
      totalHours += r.hoursUnderway;
      vessels[r.vessel] = true;
      if (r.distanceNm > 0) {
        underwayFuel += r.fuelTonnes;
        underwayCo2 += r.co2Tonnes;
        underwayDistance += r.distanceNm;
      }
    });
    return {
      records: rows.length,
      vessels: Object.keys(vessels).length,
      totalFuelTonnes: totalFuel,
      totalCo2Tonnes: totalCo2,
      totalDistanceNm: totalDistance,
      totalHoursUnderway: totalHours,
      // Distance-weighted average speed: total miles over total hours,
      // not the mean of daily speeds (which would flatter slow days).
      avgSpeedKn: totalHours > 0 ? totalDistance / totalHours : null,
      fuelPerNm: underwayDistance > 0 ? underwayFuel / underwayDistance : null,
      co2KgPerNm: underwayDistance > 0 ? (underwayCo2 * 1000) / underwayDistance : null,
      inPortFuelTonnes: totalFuel - underwayFuel
    };
  }

  function groupBy(rows, keyFn) {
    var groups = {};
    var order = [];
    rows.forEach(function (r) {
      var key = keyFn(r);
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(r);
    });
    return order.sort().map(function (key) {
      return { key: key, rows: groups[key], summary: summarise(groups[key]) };
    });
  }

  function groupByDay(rows) { return groupBy(rows, function (r) { return r.date; }); }
  function groupByVessel(rows) { return groupBy(rows, function (r) { return r.vessel; }); }

  function filterRows(rows, filters) {
    var f = filters || {};
    return rows.filter(function (r) {
      if (f.vessel && r.vessel !== f.vessel) return false;
      if (f.fuelType && r.fuelType !== f.fuelType) return false;
      if (f.from && r.date < f.from) return false;
      if (f.to && r.date > f.to) return false;
      return true;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Anomaly flags                                                       */
  /* ------------------------------------------------------------------ */

  /*
   * A row is flagged when its fuel per nautical mile sits far from the
   * median for the same vessel (falling back to the whole selection when
   * a vessel has fewer than 4 underway rows). Thresholds are deliberately
   * coarse — this is a "go and look at the noon report" prompt, not a
   * statistical verdict. Weather, currents, hull fouling, laden/ballast
   * condition and plain typing errors can all explain a flag.
   */
  var ANOMALY_HIGH = 1.5; // > 150% of median fuel/nm
  var ANOMALY_LOW = 0.5;  // < 50% of median fuel/nm

  function detectAnomalies(rows) {
    var overallMedian = median(rows.map(function (r) { return r.fuelPerNm; }));
    var byVessel = {};
    groupByVessel(rows).forEach(function (g) {
      var underway = g.rows.filter(function (r) { return r.fuelPerNm !== null; });
      byVessel[g.key] = underway.length >= 4
        ? median(underway.map(function (r) { return r.fuelPerNm; }))
        : overallMedian;
    });

    return rows.map(function (r) {
      var flags = r.flags.slice();
      var med = byVessel[r.vessel];
      if (r.fuelPerNm !== null && med) {
        var ratio = r.fuelPerNm / med;
        if (ratio > ANOMALY_HIGH) {
          flags.push({ kind: 'high', text: 'Fuel per mile is ' + ratio.toFixed(1) +
            '× the median for this selection — check weather, hull condition and the noon report figures.' });
        } else if (ratio < ANOMALY_LOW) {
          flags.push({ kind: 'low', text: 'Fuel per mile is only ' + Math.round(ratio * 100) +
            '% of the median — check for under-reported fuel or overstated distance.' });
        }
      }
      if (r.distanceNm === 0 && r.fuelTonnes > 0) {
        flags.push({ kind: 'port', text: 'In port / at anchor: fuel burned with no distance covered.' });
      }
      var copy = {};
      Object.keys(r).forEach(function (k) { copy[k] = r[k]; });
      copy.flags = flags;
      return copy;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Export helpers                                                      */
  /* ------------------------------------------------------------------ */

  function csvEscape(value) {
    var s = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function round(value, places) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '';
    var p = Math.pow(10, places);
    return Math.round(value * p) / p;
  }

  function buildSummaryCsv(rows) {
    var header = ['scope', 'records', 'fuel_tonnes', 'co2_tonnes', 'distance_nm',
      'hours_underway', 'avg_speed_kn', 'fuel_t_per_nm', 'co2_kg_per_nm', 'in_port_fuel_tonnes'];
    var lines = [header.join(',')];
    function line(scope, s) {
      return [csvEscape(scope), s.records, round(s.totalFuelTonnes, 3), round(s.totalCo2Tonnes, 3),
        round(s.totalDistanceNm, 1), round(s.totalHoursUnderway, 1), round(s.avgSpeedKn, 2),
        round(s.fuelPerNm, 4), round(s.co2KgPerNm, 1), round(s.inPortFuelTonnes, 3)].join(',');
    }
    groupByVessel(rows).forEach(function (g) { lines.push(line(g.key, g.summary)); });
    lines.push(line('ALL VESSELS', summarise(rows)));
    return lines.join('\n') + '\n';
  }

  function buildExportJson(rows, meta) {
    return {
      generatedAt: (meta && meta.generatedAt) || null,
      source: (meta && meta.source) || 'unknown',
      note: 'Tank-to-wake CO2 only, using default IMO/EU factors. Operational logbook figures — not IMO DCS, CII, EU MRV or EU ETS compliance data.',
      summary: summarise(rows),
      byVessel: groupByVessel(rows).map(function (g) {
        return { vessel: g.key, summary: g.summary };
      }),
      records: rows
    };
  }

  var api = {
    EMISSION_FACTORS: EMISSION_FACTORS,
    REQUIRED_COLUMNS: REQUIRED_COLUMNS,
    OPTIONAL_COLUMNS: OPTIONAL_COLUMNS,
    ANOMALY_HIGH: ANOMALY_HIGH,
    ANOMALY_LOW: ANOMALY_LOW,
    normaliseFuelType: normaliseFuelType,
    co2Tonnes: co2Tonnes,
    parseCsv: parseCsv,
    validateRows: validateRows,
    median: median,
    quantile: quantile,
    derivedDistanceNm: derivedDistanceNm,
    avgSpeedKn: avgSpeedKn,
    co2PerFuelTonne: co2PerFuelTonne,
    summarise: summarise,
    groupByDay: groupByDay,
    groupByVessel: groupByVessel,
    filterRows: filterRows,
    detectAnomalies: detectAnomalies,
    buildSummaryCsv: buildSummaryCsv,
    buildExportJson: buildExportJson
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.VoyageCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
