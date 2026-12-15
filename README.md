# Voyage Fuel & Emissions Log

Real shipping data, read plainly: **13,806 cargo ships** from the EU MRV
register for 2025 (40.6 million tonnes of fuel, 125.3 million tonnes of CO₂),
and monthly port activity for **29 Nigerian ports** from IMF PortWatch. Below
the registers sits a small browser tool that reads your own vessel **noon
reports** the same way — fuel use and CO₂ emissions, vessel by vessel.

## Screenshots

![Voyage Fuel & Emissions Log home view](screenshots/home.png)

![Real-data findings section: 13,806 EU MRV cargo ships and Nigerian port activity](screenshots/real-data.png)

Small fleets still run on noon reports and spreadsheets. The figures are already
being collected every day — fuel burned, distance steamed, hours underway — but
they sit in separate files, and nobody sees the pattern until the bunker bill
arrives. This tool reads those figures from a CSV file and answers the plain
questions: how much fuel did we burn, how much CO₂ did that make, which vessel
is heavy on fuel per mile, and which days deserve a second look?

Everything runs in your browser. Your data is never uploaded anywhere. There
are no dependencies, no build step, no CDN and no tracking; the page works
opened straight from disk.

## The real data, and what it says

I wanted real numbers, so the page is built on two public registers,
downloaded from the official sources. Both datasets are in
[`data/real/`](data/real/) with manifests, checksums and a reproducible
pipeline; provenance, terms and limits are in
[DATA_SOURCES.md](DATA_SOURCES.md).

**EU MRV, reporting year 2025** (EMSA THETIS-MRV publication, version 112,
generated 15 December 2026). From 17,544 full emission reports I kept the
twelve cargo ship types, removed reports with missing/non-positive figures and
nine with implausible average speeds, and was left with **13,806 ships** that
burned **40.6 million tonnes of fuel** and emitted **125.3 million tonnes of
CO₂** in EEA scope. Every exclusion is counted in the manifest — nothing was
dropped quietly. A few things the register says, with medians rather than
means so a few very large ships cannot drag the story around:

- **A mile costs very different amounts depending on the ship.** Median CO₂
  per nautical mile runs from 546 kg for container ships and 523 kg for LNG
  carriers down to 110 kg for general cargo ships. That is mostly size and
  speed, not a verdict on efficiency — there is no cargo denominator here.
- **Speed is the expensive habit.** The fastest third of container ships
  (median 15.5 knots) burned a median 252 kg of fuel per nautical mile; the
  slowest third (median 10.3 knots) burned 100 kg. Two and a half times as
  much per mile, visible in 2,238 real annual reports.
- **Container ships dominate the totals.** Sixteen percent of the cohort by
  count, 41% of its fuel (16.6 of 40.6 million tonnes).
- **The fuel signature is readable in the data.** CO₂ per tonne of fuel sits
  at 3.13–3.20 for the oil-fuelled types and 2.75 for LNG carriers — the same
  default factors this tool uses, recovered from reported figures. (The LNG
  figure excludes methane slip; the register's CO₂-equivalent column is kept
  in the CSV for anyone who wants that argument properly.)
- **No Nigeria-registered ships.** I searched the register for Lagos, Apapa,
  Onne, Port Harcourt, Calabar and Warri as ports of registry: zero. Which is
  why the Nigeria half comes from port activity instead.

**Nigeria port activity, January 2019 – November 2026** (IMF PortWatch,
AIS-derived estimates; monthly aggregate of 2,784 port-months across 29 ports
and terminals):

- **Lagos is the country's front door**: 1,956 of 4,526 recorded port calls
  in 2025 (43%) and about 70% of estimated import volume. Onne (550), Bonny
  (318) and Port Harcourt (307) follow.
- **Tankers are nearly half the traffic** — 2,041 of 4,526 calls in 2025.
- **2025 was the busiest year in the series**: 4,526 calls, up from 4,164 in
  2024 and above the previous high of 4,508 in 2021.

Honest limits, stated once here and again where the numbers appear: MRV covers
EEA voyages and berth time only, not a ship's whole year; distance in the
cohort is derived from the published per-mile figures because the register
publishes no total-distance column (cross-checked to within 0.25%); PortWatch
volumes are draught-based estimates, not customs records. And I searched for a
public Nigerian noon-report or vessel fuel dataset with defensible provenance
and did not find one — that gap is documented in
[DATA_SOURCES.md](DATA_SOURCES.md), not papered over.

## Download the datasets

The real datasets behind every figure above are in this repo, free to
download and check:

- [EU MRV 2025 cargo cohort — 13,806 verified ships (CSV, 1.5 MB)](data/real/eu_mrv_2025_cargo_cohort.csv)
  · [manifest with checksum](data/real/eu_mrv_2025_manifest.json)
- [Nigeria PortWatch monthly port activity 2019–2026 — 29 ports (CSV, 426 KB)](data/real/nigeria_portwatch_monthly.csv)
  · [manifest with checksum](data/real/nigeria_portwatch_manifest.json)

Sources: EMSA THETIS-MRV (acknowledge EMSA as original source) and
Kpler; UN Global Platform; IMF PortWatch (portwatch.imf.org). Provenance,
licences and reproduction steps: [DATA_SOURCES.md](DATA_SOURCES.md).

## KPI insights

The KPIs I defined for this project, how each is calculated, and what the
real data says:

| KPI | Formula | Result | Insight |
|---|---|---|---|
| CO₂ intensity | CO₂ tonnes ÷ distance (nm), median by ship type | Container 546 kg/nm · LNG 523 · oil tanker 403 · bulk 261 · general cargo 110 | A mile costs very different amounts by ship type — mostly size and speed, not an efficiency verdict (no cargo denominator). |
| Fuel intensity | Fuel tonnes ÷ distance (nm), median | Fastest third of container ships 252 kg/nm vs slowest third 100 kg/nm | Speed is the expensive habit: 2.5× the fuel per mile at 15.5 kn vs 10.3 kn median. Slow steaming is the cheapest emissions lever in the data. |
| Fleet fuel share | Ship-type fuel ÷ cohort fuel | Container ships: 16% of ships, 41% of fuel (16.6 of 40.6 Mt) | Decarbonisation effort aimed at container shipping moves the total most. |
| Emission factor check | CO₂ tonnes ÷ fuel tonnes | 3.13–3.20 oil types · 2.75 LNG | Reported data recovers the IMO/EU default factors the tool uses — the register is internally consistent. |
| Port concentration | Lagos calls ÷ Nigeria calls (2025) | 1,956 ÷ 4,526 = 43%; ~70% of estimated import volume | Lagos is Nigeria's front door; congestion or disruption there is a national trade risk, not a local one. |
| Tanker share | Tanker calls ÷ total calls (2025) | 2,041 ÷ 4,526 = 45% | Nearly half of Nigerian port traffic is tankers — energy logistics dominate the port system. |
| Traffic growth | 2025 calls vs 2024 and prior peak | 4,526 vs 4,164 in 2024 (+8.7%); above 2021 peak of 4,508 | 2025 was the busiest year in the 2019–2026 series. |
| Data-gap KPI | Nigeria-registered ships in EU MRV register | 0 of 17,544 reports | Nigerian-flagged shipping is invisible in the best verified emissions register — a measurement gap worth closing. |

Tools used for this analysis: Python (pandas) for the reproducible data
pipeline, with Excel/SQL/Power BI skills from TWDP training applied to
checking, querying and presenting the same KPIs. Sources and limits are in
[DATA_SOURCES.md](DATA_SOURCES.md).

## Who it is for

- Small fleet and vessel operators who keep noon reports in spreadsheets
- Marine engineers and superintendents who want a quick, honest read on
  fuel per mile without buying a fleet-performance platform
- Students and cadets learning how fuel, speed and emissions hang together

## What it does

- **Real registers up front** — EU MRV cohort and Nigeria port activity,
  with charts and tables whose every figure can be traced to a CSV in this
  repository
- **CSV import** with row-by-row validation: bad rows are reported with their
  line number and the reason, good rows still load
- **Filters** by vessel, fuel type and date range
- **Totals ledger** — fuel burned, CO₂ emitted, distance steamed, average
  speed, fuel per nautical mile, CO₂ per nautical mile
- **Charts drawn as inline SVG** (no libraries): fuel and CO₂ by day, speed
  against fuel per mile, CO₂ by vessel; median/IQR by ship type, fuel against
  distance, and the Nigeria monthly trend for the real data
- **Anomaly flags** — a noon report whose fuel per mile is far from the
  vessel's median is flagged for a second look (weather, hull fouling,
  laden/ballast condition, or a figure copied wrongly at midnight)
- **Export** — a per-vessel summary CSV, or the full enriched data as JSON
- **Methodology on the page** — every formula and factor shown, short enough
  to verify with a pencil

## How to run it

No build step, no dependencies, no server required:

1. Download or clone this repository.
2. Open `index.html` in a browser.
3. Read the real registers, then import your own noon-report CSV if you
   want your fleet read the same way.

If you prefer a local server (`npm start` runs Python's built-in one), that
works too — the tool behaves the same either way.

Tests and data validation:

```sh
npm test                          # calculation unit tests (Node, nothing to install)
python3 scripts/validate_data.py  # schema, ranges, IMO checks, checksums (stdlib only)
```

Rebuilding the real data from the official sources (one command; the EMSA
spreadsheet step needs `pip install pandas openpyxl`):

```sh
python3 scripts/build_real_data.py            # fetch fresh, rebuild, validate
python3 scripts/build_real_data.py --offline  # rebuild embedded JS from committed CSVs
```

## CSV format (noon-report import)

One row per noon report, or per leg. Required columns:

```csv
date,vessel,fuel_type,fuel_tonnes,distance_nm,hours_underway
```

Optional columns: `voyage`, `from_port`, `to_port`, `cargo_tonnes`, `notes`.
A ready-made template with the column headings is in
[`data/noon-report-template.csv`](data/noon-report-template.csv).

Rules the importer applies:

- Dates as `YYYY-MM-DD`; numbers plain (`12.4`, not `12,4`)
- Fuel types: `HFO`, `LFO`, `MDO`, `MGO`, `LNG`, `LPG_PROPANE`, `LPG_BUTANE`,
  `METHANOL`, `ETHANOL`. `VLSFO` is accepted and treated as `LFO`
- A row with **zero distance** is read as in-port or at-anchor consumption:
  its fuel and CO₂ count in the totals, but it is kept out of the per-mile
  figures so harbour days do not distort the steaming numbers
- Implausible rows (negative figures, unknown fuel, average speed above
  35 knots) are rejected or warned about, never silently swallowed

## Methodology

**CO₂ (tonnes) = fuel burned (tonnes) × emission factor**, using published
default tank-to-wake factors:

| Fuel | Grades | t CO₂ / t fuel |
|---|---|---:|
| Heavy fuel oil (HFO) | ISO 8217 RME–RMK | 3.114 |
| Light fuel oil / VLSFO (LFO) | ISO 8217 RMA–RMD | 3.151 |
| Marine diesel oil (MDO) | ISO 8217 DMX–DMB | 3.206 |
| Marine gas oil (MGO) | ISO 8217 DMX–DMB | 3.206 |
| Liquefied natural gas (LNG) | CO₂ only — methane slip excluded | 2.750 |
| LPG — propane | | 3.000 |
| LPG — butane | | 3.030 |
| Methanol (fossil) | | 1.375 |
| Ethanol | | 1.913 |

Sources: IMO resolution **MEPC.364(79)**, *2022 Guidelines on the method of
calculation of the attained EEDI*, Table 1 (the same Cf values used in CII
calculations); and **Regulation (EU) 2015/757** (EU MRV), Annex I, as amended
by Commission Delegated Regulation (EU) 2023/2776, which lists the same
default tank-to-wake factors. The two regimes agree on these numbers, which
is why a small tool can use one table honestly.

Other definitions:

- **Average speed** = total distance ÷ total hours underway (distance-weighted,
  so a slow day counts for what it is)
- **Fuel per nautical mile** and **CO₂ per nautical mile** use underway rows
  only; in-port fuel is reported separately
- **Flags**: fuel per mile above 1.5× or below 0.5× the median for the same
  vessel (whole selection if a vessel has fewer than four underway rows).
  Deliberately coarse — a prompt to check the noon report, not a verdict
- **Real-data summaries** use medians and interquartile ranges (linear
  interpolation, the pandas/numpy definition, implemented identically in
  `js/calc.js` and tested against it)
- Where `cargo_tonnes` is supplied, the JSON export includes CO₂ grams per
  cargo-tonne-nautical-mile as an *operational intensity* figure

### Honest limits

- **CO₂ only** in the noon-report tool. No methane slip for LNG, no N₂O, no
  well-to-tank emissions. (The EU MRV cohort CSV keeps the register's
  CO₂-equivalent column; the page's headline figures are CO₂.)
- **Not a compliance instrument.** Nothing here produces IMO DCS, CII, EU MRV
  or EU ETS figures, and nothing is certified. For anything a regulator will
  read, use your verified monitoring plan.
- **Default factors are averages.** The fuel in your tanks differs slightly
  batch by batch; bunker delivery notes carry the real density and, where
  available, carbon content.
- **Noon reports are only as good as the noon report.** Tank soundings,
  flow-meter readings and distance-over-ground versus distance-through-water
  all carry error. The flags help you spot the worst of it; they cannot fix it.
- **Real data only.** Every figure on the page comes from the registers
  named above, labelled with source, version and download date, or from a
  CSV you import yourself.

## Roadmap

- [ ] Bunker delivery note fields (density, sulphur) for users who have them
- [ ] Laden/ballast marker per row, so flags compare like with like
- [ ] Rolling 30-day fuel-per-mile trend per vessel
- [ ] A second MRV reporting year, so change over time can be read honestly
- [ ] Nigerian data the day a public, documented source exists

## What I learned building this

I came to software from the engine room: a B.Eng in Marine Engineering from
the Federal University of Petroleum Resources, Effurun, and Engineer Cadet
time with the Nigerian Ports Authority at Lagos Port Complex, Apapa —
watch-keeping, main engine and auxiliary maintenance, pumps and generators.
Front-end development came after, and this project is where the two trades
meet. It is also the ground I want to study further: naval architecture and
ocean engineering, with sustainable ships and maritime data at the centre.

Building it taught me to keep the arithmetic separate from the presentation:
every calculation lives in one dependency-free file (`js/calc.js`) with unit
tests, and the page only renders what that file returns. Adding the real data
taught me the rest of the discipline: pin a snapshot with a version and a
checksum, count every row you exclude and say why, use medians when a few
giants would bend a mean, and write the limits next to the numbers instead of
in a footnote nobody reads. Honest labelling is a feature, not a disclaimer.

## Project structure

```
index.html                  the page
css/styles.css              paper-and-ink editorial styling, no framework
js/calc.js                  all calculations — pure functions, no DOM
js/real-data.js             generated real-data aggregates (do not edit by hand)
js/app.js                   noon-report wiring: import, render, export
js/real.js                  real-data section rendering
data/noon-report-template.csv
data/real/                  derived real-data CSVs + manifests with checksums
scripts/                    fetch/build/validate pipeline (see DATA_SOURCES.md)
tests/calc.test.js          unit tests (node --test)
DATA_SOURCES.md             provenance, terms, column definitions, limits
```

## Licence

Code: MIT — see [LICENSE](LICENSE). Data: **not** MIT. The EU MRV cohort is
reproduced with attribution under EMSA's copyright notice (compatible with
CC BY 4.0); the Nigeria aggregate is included for non-commercial use under IMF
terms with the attribution PortWatch asks for, and commercial redistribution
needs IMF guidance. Details in [DATA_SOURCES.md](DATA_SOURCES.md).

Attribution: *Source: European Maritime Safety Agency (EMSA), THETIS-MRV, EU
MRV publication of information. © European Union / EMSA.* *Sources: Kpler;
UN Global Platform; IMF PortWatch (portwatch.imf.org).*
