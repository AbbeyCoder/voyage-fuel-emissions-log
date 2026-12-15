'use strict';
/* Unit tests for js/calc.js — run with: npm test   (or: node --test) */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Calc = require('../js/calc.js');

const HEADER = 'date,vessel,voyage,from_port,to_port,fuel_type,fuel_tonnes,distance_nm,hours_underway,cargo_tonnes,notes';

function load(csv) {
  return Calc.validateRows(Calc.parseCsv(csv));
}

test('emission factors match the published IMO/EU defaults', () => {
  assert.equal(Calc.EMISSION_FACTORS.HFO.factor, 3.114);
  assert.equal(Calc.EMISSION_FACTORS.LFO.factor, 3.151);
  assert.equal(Calc.EMISSION_FACTORS.MDO.factor, 3.206);
  assert.equal(Calc.EMISSION_FACTORS.MGO.factor, 3.206);
  assert.equal(Calc.EMISSION_FACTORS.LNG.factor, 2.750);
  assert.equal(Calc.EMISSION_FACTORS.METHANOL.factor, 1.375);
});

test('co2Tonnes multiplies fuel by the factor and rejects unknown fuels', () => {
  assert.ok(Math.abs(Calc.co2Tonnes('HFO', 10) - 31.14) < 1e-9);
  assert.ok(Math.abs(Calc.co2Tonnes('MGO', 2.5) - 8.015) < 1e-9);
  assert.throws(() => Calc.co2Tonnes('COAL', 1), /Unknown fuel type/);
});

test('fuel aliases normalise, including VLSFO -> LFO', () => {
  assert.equal(Calc.normaliseFuelType('vlsfo'), 'LFO');
  assert.equal(Calc.normaliseFuelType(' Marine Gas Oil '), 'MGO');
  assert.equal(Calc.normaliseFuelType('LPG propane'), 'LPG_PROPANE');
  assert.equal(Calc.normaliseFuelType('diesel'), null);
  assert.equal(Calc.normaliseFuelType(''), null);
});

test('parseCsv handles quotes, commas inside fields, CRLF and BOM', () => {
  const text = '\uFEFF' + HEADER + '\r\n' +
    '2026-11-02,"MV ""Example""",V1,Apapa,Onne,MGO,3.0,90,9,500,"Laden, fair weather"\r\n';
  const parsed = Calc.parseCsv(text);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].vessel, 'MV "Example"');
  assert.equal(parsed.rows[0].notes, 'Laden, fair weather');
  assert.equal(parsed.rows[0]._line, 2);
});

test('parseCsv throws on an unterminated quoted field', () => {
  assert.throws(() => Calc.parseCsv(HEADER + '\n2026-11-02,"MV Example'), /quoted field/);
});

test('validateRows enriches rows with CO2, speed and per-mile figures', () => {
  const { rows, errors } = load(HEADER + '\n' +
    '2026-11-02,MV Test Tanker,D1,Apapa,Onne,VLSFO,12.6,200,20,4000,Laden\n');
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.fuelType, 'LFO');
  assert.ok(Math.abs(r.co2Tonnes - 12.6 * 3.151) < 1e-9);
  assert.equal(r.avgSpeedKn, 10);
  assert.ok(Math.abs(r.fuelPerNm - 0.063) < 1e-9);
  assert.ok(Math.abs(r.co2KgPerNm - (12.6 * 3.151 * 1000) / 200) < 1e-9);
  assert.ok(Math.abs(r.co2GramsPerCargoTonneNm - (12.6 * 3.151 * 1e6) / (4000 * 200)) < 1e-9);
});

test('validateRows reports bad rows with line numbers and keeps good rows', () => {
  const { rows, errors } = load(HEADER + '\n' +
    '2026-11-02,Good Ship,V1,A,B,MGO,3,90,9,,\n' +
    '02/11/2026,Bad Date,V2,A,B,MGO,3,90,9,,\n' +
    '2026-11-03,Bad Fuel,V3,A,B,COAL,3,90,9,,\n' +
    '2026-11-04,Negative,V4,A,B,MGO,-3,90,9,,\n' +
    '2026-11-05,Not A Number,V5,A,B,MGO,three,90,9,,\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].vessel, 'Good Ship');
  assert.equal(errors.length, 4);
  assert.match(errors[0], /line 3/);
  assert.match(errors[1], /line 4.*COAL/);
  assert.match(errors[2], /line 5.*negative/);
  assert.match(errors[3], /line 6.*not a number/);
});

test('validateRows rejects a file missing required columns', () => {
  const { rows, errors } = load('date,vessel,fuel_tonnes\n2026-11-02,Ship,3\n');
  assert.equal(rows.length, 0);
  assert.match(errors[0], /Missing required column/);
});

test('in-port rows count in totals but not in per-mile figures', () => {
  const { rows, warnings } = load(HEADER + '\n' +
    '2026-11-02,Ship,V1,A,B,MGO,6,200,20,,\n' +
    '2026-11-03,Ship,V1,B,B,MGO,2,0,0,,Alongside\n');
  assert.equal(rows[1].fuelPerNm, null);
  assert.ok(warnings.some((w) => /in-port/.test(w)));
  const s = Calc.summarise(rows);
  assert.equal(s.totalFuelTonnes, 8);
  assert.equal(s.inPortFuelTonnes, 2);
  assert.ok(Math.abs(s.fuelPerNm - 6 / 200) < 1e-9);
});

test('average speed is distance-weighted, not the mean of daily speeds', () => {
  const { rows } = load(HEADER + '\n' +
    '2026-11-02,Ship,V1,A,B,MGO,1,100,10,,\n' +   // 10 kn
    '2026-11-03,Ship,V1,B,C,MGO,1,20,10,,\n');    // 2 kn
  const s = Calc.summarise(rows);
  assert.ok(Math.abs(s.avgSpeedKn - 120 / 20) < 1e-9); // 6 kn, not 6.0 by luck of mean (10+2)/2=6 — use asymmetric check below
  const { rows: rows2 } = load(HEADER + '\n' +
    '2026-11-02,Ship,V1,A,B,MGO,1,120,10,,\n' +   // 12 kn
    '2026-11-03,Ship,V1,B,C,MGO,1,30,10,,\n');    // 3 kn; mean of speeds = 7.5, weighted = 7.5 too with equal hours
  assert.ok(Math.abs(Calc.summarise(rows2).avgSpeedKn - 150 / 20) < 1e-9);
  const { rows: rows3 } = load(HEADER + '\n' +
    '2026-11-02,Ship,V1,A,B,MGO,1,120,10,,\n' +   // 12 kn for 10 h
    '2026-11-03,Ship,V1,B,C,MGO,1,30,20,,\n');    // 1.5 kn for 20 h; weighted = 150/30 = 5, mean = 6.75
  assert.ok(Math.abs(Calc.summarise(rows3).avgSpeedKn - 5) < 1e-9);
});

test('median handles odd, even and empty inputs', () => {
  assert.equal(Calc.median([3, 1, 2]), 2);
  assert.equal(Calc.median([1, 2, 3, 4]), 2.5);
  assert.equal(Calc.median([null, undefined]), null);
  assert.equal(Calc.median([]), null);
});

test('detectAnomalies flags a heavy row against the vessel median', () => {
  const lines = [HEADER];
  for (let i = 0; i < 5; i++) {
    lines.push(`2026-11-0${i + 1},Ship,V${i},A,B,MGO,6,100,10,,normal`);
  }
  lines.push('2026-11-09,Ship,V9,A,B,MGO,12,100,10,,heavy weather');
  const { rows } = load(lines.join('\n'));
  const flagged = Calc.detectAnomalies(rows);
  const heavy = flagged.find((r) => r.date === '2026-11-09');
  assert.ok(heavy.flags.some((f) => f.kind === 'high'));
  assert.ok(flagged.filter((r) => r.date !== '2026-11-09')
    .every((r) => !r.flags.some((f) => f.kind === 'high' || f.kind === 'low')));
  // Original rows are not mutated.
  assert.ok(rows.every((r) => r.flags.length === 0));
});

test('filterRows applies vessel, fuel and date filters together', () => {
  const { rows } = load(HEADER + '\n' +
    '2026-11-02,Ship A,V1,A,B,MGO,3,90,9,,\n' +
    '2026-11-05,Ship A,V2,A,B,HFO,9,200,20,,\n' +
    '2026-11-06,Ship B,V3,A,B,MGO,3,90,9,,\n');
  assert.equal(Calc.filterRows(rows, { vessel: 'Ship A' }).length, 2);
  assert.equal(Calc.filterRows(rows, { fuelType: 'MGO' }).length, 2);
  assert.equal(Calc.filterRows(rows, { from: '2026-11-05', to: '2026-11-05' }).length, 1);
  assert.equal(Calc.filterRows(rows, {}).length, 3);
});

test('groupByDay and groupByVessel aggregate in sorted order', () => {
  const { rows } = load(HEADER + '\n' +
    '2026-11-03,Ship B,V1,A,B,MGO,3,90,9,,\n' +
    '2026-11-02,Ship A,V1,A,B,MGO,3,90,9,,\n' +
    '2026-11-03,Ship A,V2,A,B,MGO,3,90,9,,\n');
  assert.deepEqual(Calc.groupByDay(rows).map((g) => g.key), ['2026-11-02', '2026-11-03']);
  const byVessel = Calc.groupByVessel(rows);
  assert.deepEqual(byVessel.map((g) => g.key), ['Ship A', 'Ship B']);
  assert.equal(byVessel[0].summary.records, 2);
});

test('buildSummaryCsv has one line per vessel plus a total', () => {
  const { rows } = load(HEADER + '\n' +
    '2026-11-02,"Ship, A",V1,A,B,MGO,3,90,9,,\n' +
    '2026-11-03,Ship B,V1,A,B,HFO,10,200,20,,\n');
  const csv = Calc.buildSummaryCsv(rows);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 4); // header + 2 vessels + total
  assert.match(lines[1], /^Ship B,1,10,/);
  assert.match(lines[2], /^"Ship, A",1,3,/);
  assert.match(lines[3], /^ALL VESSELS,2,13,/);
});

test('the committed EU MRV cohort is real register data with the published totals', () => {
  const cohortPath = path.join(__dirname, '..', 'data', 'real', 'eu_mrv_2025_cargo_cohort.csv');
  const parsed = Calc.parseCsv(fs.readFileSync(cohortPath, 'utf8'));
  assert.equal(parsed.rows.length, 13806);
  const fuel = parsed.rows.reduce((sum, r) => sum + Number(r.fuel_tonnes), 0);
  const co2 = parsed.rows.reduce((sum, r) => sum + Number(r.co2_tonnes), 0);
  assert.ok(Math.abs(fuel / 1e6 - 40.6) < 0.1, 'fuel total ~40.6 Mt, got ' + fuel);
  assert.ok(Math.abs(co2 / 1e6 - 125.3) < 0.1, 'CO2 total ~125.3 Mt, got ' + co2);
});

test('the noon-report template carries headings only, no sample figures', () => {
  const tplPath = path.join(__dirname, '..', 'data', 'noon-report-template.csv');
  const lines = fs.readFileSync(tplPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^date,vessel,voyage,from_port,to_port,fuel_type,/);
});

/* ------------------------------------------------ real-data helpers */

test('quantile matches the pandas/numpy linear-interpolation definition', () => {
  const values = [1, 2, 3, 4];
  assert.equal(Calc.quantile(values, 0), 1);
  assert.equal(Calc.quantile(values, 0.25), 1.75);
  assert.equal(Calc.quantile(values, 0.5), 2.5);
  assert.equal(Calc.quantile(values, 1), 4);
  assert.equal(Calc.quantile([7], 0.5), 7);
  assert.equal(Calc.quantile([], 0.5), null);
  assert.equal(Calc.quantile(values, 1.5), null);
  assert.equal(Calc.quantile([null, 2, undefined, 4], 0.5), 3);
});

test('EU MRV derived distance recovers distance from the per-mile figure', () => {
  // 1,000 t at 100 kg/nm = 10,000 nm.
  assert.equal(Calc.derivedDistanceNm(1000, 100), 10000);
  assert.equal(Calc.derivedDistanceNm(1000, 0), null);
  assert.equal(Calc.derivedDistanceNm(NaN, 100), null);
});

test('derived average speed and CO2-per-fuel-tonne guard bad inputs', () => {
  assert.equal(Calc.avgSpeedKn(240, 24), 10);
  assert.equal(Calc.avgSpeedKn(240, 0), null);
  assert.ok(Math.abs(Calc.co2PerFuelTonne(3114, 1000) - 3.114) < 1e-9);
  assert.equal(Calc.co2PerFuelTonne(100, 0), null);
});

test('committed real-data CSVs have the expected shape and ranges', () => {
  const realDir = path.join(__dirname, '..', 'data', 'real');
  const mrv = fs.readFileSync(path.join(realDir, 'eu_mrv_2025_cargo_cohort.csv'), 'utf8')
    .trim().split('\n');
  assert.match(mrv[0], /^imo_number,ship_name,ship_type,/);
  assert.ok(mrv.length - 1 > 10000, 'expected a five-figure ship cohort');
  const ng = fs.readFileSync(path.join(realDir, 'nigeria_portwatch_monthly.csv'), 'utf8')
    .trim().split('\n');
  assert.match(ng[0], /^port_id,port_name,country,year,month,year_month,/);
  assert.ok(ng.length - 1 > 2000, 'expected thousands of port-months');
  assert.ok(ng.some((line) => line.includes(',Lagos,')), 'Lagos must be present');
  assert.ok(ng.some((line) => line.includes(',Onne,')), 'Onne must be present');
});
