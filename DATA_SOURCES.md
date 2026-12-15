# Data sources, terms and limits

This repository contains three kinds of data, and they are not the same thing.
They are kept in separate places and labelled separately on the page:

1. **Real, verified register data** — EU MRV emission reports published by the
   European Maritime Safety Agency (EMSA).
2. **Real, estimated activity data** — Nigeria port activity estimated by
   IMF PortWatch from AIS ship-tracking data.
3. **Invented demo data** — noon reports I made up so the import tool can be
   judged before anyone trusts it with real figures.

The code is MIT-licensed (see `LICENSE`). **That licence covers my code, not
the data.** Each dataset stays under its source's terms, stated below.

---

## 1. EU MRV emission reports (EMSA THETIS-MRV)

- **What it is.** Annual ship-level reports filed under Regulation (EU)
  2015/757 (the EU MRV Regulation) by ships over 5,000 GT calling at EEA
  ports, published by EMSA under Article 21 of that regulation.
- **Where it came from.** Public page:
  <https://mrv.emsa.europa.eu/#public/emission-report>. The pipeline calls
  the same public JSON endpoints the page itself uses
  (`/api/public-emission-report/downloadable-files`, then
  `/api/public-emission-report/reporting-period-document/binary/{year}/{version}`).
  No login, no scraping of anything non-public.
- **Snapshot used.** Reporting year **2025**, file **version 112**, generated
  by EMSA on **15 December 2026**, downloaded **15 December 2026 (UTC)**.
  The publication file is regenerated as amended reports arrive, so the
  version and the SHA-256 checksum in
  `data/real/eu_mrv_2025_manifest.json` are what pin this snapshot down.
  Source spreadsheet SHA-256:
  `ede9d6d055eac0bcc31eaefa0218a481233244111e6aef9ab96d14d831f1a015`.
  The raw spreadsheet is not committed (it is ~12 MB and EMSA serves it to
  anyone); the fetch script re-downloads it into `data/raw/`, which is
  gitignored.
- **Terms.** EMSA's copyright notice states that its contents may be
  reproduced, adapted and/or distributed, in whole or in part, provided EMSA
  is always acknowledged as the original source, with the acknowledgement
  included in each copy; EMSA states its copyright is compatible with
  CC BY 4.0. Third-party elements are excluded from that permission. The
  attribution used here, on the page and in the README:
  *Source: European Maritime Safety Agency (EMSA), THETIS-MRV, EU MRV
  publication of information. © European Union / EMSA.*
- **Cohort.** From 17,544 full emission reports, the derived CSV keeps the
  twelve cargo ship types (bulk, container, oil/chemical/gas/LNG tankers,
  general cargo, vehicle and ro-ro carriers, refrigerated, container/ro-ro,
  combination) — 15,812 ships. Passenger, ro-pax, offshore and "other" types
  are excluded because their per-mile figures are not comparable with cargo
  operations. Reports with missing or non-positive fuel, CO₂, hours at sea or
  per-mile figures (1,997) and nine reports with implausible derived average
  speed (outside 1–25 knots, almost certainly tiny-EEA-exposure artefacts)
  are excluded. **Final cohort: 13,806 ships.** Every step is counted in the
  manifest's `filter_log`; no row is dropped silently. There were no
  duplicate IMO numbers.
- **Nigeria check.** I searched port of registry for Nigeria, Lagos, Apapa,
  Onne, Port Harcourt, Calabar and Warri (word-boundary match) across all
  17,544 reports: **zero Nigeria-registered ships** in the 2025 register.
  That is a finding, not a failure — it is why the Nigeria section uses port
  activity data instead.
- **Scope limit.** MRV figures cover voyages to, from and between EEA ports
  plus time at berth in those ports. They are **not** a ship's whole year and
  **not** global trade. A ship that spent eleven months in the Pacific and
  one month in Rotterdam looks small here. Comparisons between ship types are
  comparisons within that EEA scope.
- **Derived columns.** The publication file has no total-distance column, so:
  - `distance_nm_derived = fuel_tonnes × 1000 ÷ fuel_kg_per_nm`
  - `avg_speed_kn_derived = distance_nm_derived ÷ hours_at_sea`
  - `co2_per_fuel_tonne = co2_tonnes ÷ fuel_tonnes`

  I cross-checked fuel-derived distance against CO₂-derived distance
  (`co2_tonnes × 1000 ÷ co2_kg_per_nm`) on the positive rows: mean difference
  about −0.00002%, standard deviation 0.006%, worst case −0.22%. The two
  published per-mile indicators are consistent; the derivation is sound
  within rounding.
- **What the per-mile figures cannot say.** There is no cargo denominator in
  this cohort, so kg CO₂/nm compares the cost of moving the ship, not the
  efficiency of moving cargo. A large, fast container ship will always look
  "worse" than a small general cargo ship on this measure. The page says so
  next to the chart.

### Columns: `data/real/eu_mrv_2025_cargo_cohort.csv` (13,806 rows, ~1.5 MB)

| Column | Unit / type | Meaning |
|---|---|---|
| `imo_number` | 7-digit integer | IMO ship identification number, unique in the file |
| `ship_name` | text | As reported; names change, IMO numbers do not |
| `ship_type` | text | One of the twelve cargo types listed above |
| `port_of_registry` | text | As reported in the register |
| `reporting_year` | year | 2025 |
| `fuel_tonnes` | metric tonnes | Total fuel consumption in MRV scope |
| `co2_tonnes` | metric tonnes | Total CO₂ emissions in MRV scope |
| `co2eq_tonnes` | metric tonnes | Total CO₂-equivalent (includes CH₄/N₂O as reported) |
| `distance_nm_derived` | nautical miles | Derived, see formula above |
| `hours_at_sea` | hours | Time spent at sea in MRV scope |
| `avg_speed_kn_derived` | knots | Derived, see formula above |
| `fuel_kg_per_nm` | kg/nm | Published fuel consumption per distance |
| `co2_kg_per_nm` | kg/nm | Published CO₂ emissions per distance |
| `co2_per_fuel_tonne` | t/t | Derived; ~3.13–3.20 for oil fuels, ~2.75 for LNG |

## 2. Nigeria port activity (IMF PortWatch)

- **What it is.** Daily estimates of port calls and import/export volumes for
  29 Nigerian ports and terminals, built by the IMF PortWatch team from
  satellite AIS data provided by Kpler through the UN Global Platform.
- **Where it came from.** The official PortWatch ArcGIS REST service
  (`Daily_Ports_Data`, table 0) at
  `https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Ports_Data/FeatureServer/0/query`,
  queried once with server-side monthly aggregation (`outStatistics` sums
  grouped by port, year and month). This repository therefore holds a small
  **derived monthly aggregate** (2,784 port-months, ~0.4 MB), not a bulk copy
  of the daily database. Downloaded **15 December 2026 (UTC)**; checksum and
  coverage in `data/real/nigeria_portwatch_manifest.json`. PortWatch updates
  weekly (Tuesdays 09:00 ET) and reprocesses history, so figures are pinned
  to the download date.
- **Attribution (as PortWatch asks):**
  *Sources: Kpler; UN Global Platform; IMF PortWatch (portwatch.imf.org).*
- **Terms — read this before reusing.** IMF content is subject to IMF
  copyright and usage terms. The PortWatch FAQ directs questions about
  **commercial redistribution** to `copyright@imf.org`. This aggregate is
  included for non-commercial research and portfolio demonstration with
  attribution. If you fork this project for commercial use, get IMF guidance
  first; do not assume the MIT licence on my code covers this data. It does
  not.
- **Coverage.** January 2019 to December 2026, all 29 Nigerian ports and
  terminals in PortWatch: Lagos, Lekki, Onne, Port Harcourt, Bonny, Warri,
  Calabar, Koko, Sapele, Okrika, Escravos (Oil Terminal), and eighteen
  offshore oil terminals. December 2026 is a partial month (11 days in
  source at download); the CSV keeps it with `days_in_source` so nobody
  mistakes it for a collapse, and the page's trend line stops at the last
  complete month (November 2026).
- **Scope limits.** These are **estimates, not customs or NPA records**.
  A port call is a vessel arrival at berth as detected from AIS; bunkering-only
  stops are excluded as far as possible. Import/export volumes are inferred
  from draught changes and are proxy tonnages — PortWatch itself advises
  focusing on relative changes, smoothing daily figures, and aggregating.
  That is why the page leads with port calls and shares, and labels every
  tonnage "est." Known AIS anomaly/blackout days (2022-05-12, 2023-02-14,
  2024-01-09) and receiver-coverage changes can move the series; monthly
  aggregation reduces but does not remove their effect. Only net import or
  export per vessel can be identified, and crew-entered draught data can be
  wrong.

### Columns: `data/real/nigeria_portwatch_monthly.csv` (2,784 rows)

`port_id`, `port_name`, `country`, `year`, `month`, `year_month`
(`YYYY-MM`), `days_in_source`, then monthly sums: `portcalls` overall and by
vessel class (`portcalls_container`, `_dry_bulk`, `_general_cargo`, `_roro`,
`_tanker`, `_cargo`), and estimated volumes in metric tonnes with the same
class split (`import_*_tonnes_est`, `export_*_tonnes_est`, plus
`import_tonnes_est` / `export_tonnes_est` totals). The `_est` suffix is
deliberate: these are estimates and the column names should say so wherever
the file travels.

## 3. Demo noon reports (invented)

`data/demo-noon-reports.csv` — 21 rows, three fictional vessels on
illustrative West African coastal routes, November 2026. Every figure was
invented by me, including one deliberately fuel-heavy row so the anomaly
flags are visible. It is labelled "demo data" on the page, in the export
metadata, and here. It proves nothing about any real ship.

## 4. The gap I could not fill

I searched for a public Nigerian vessel fuel-consumption or noon-report
dataset with defensible provenance — NIMASA publications, Nigerian Ports
Authority statistics, academic datasets, open-data portals. I found
references to fuel-monitoring pilots (for example NIMASA's 2019 Thorium-X
tablet trial) and small unattributed tables in journal articles, but **no
public, downloadable, well-documented Nigerian noon-report/fuel dataset**.
Mirrors of unknown provenance on dataset-sharing sites were not used: a
repository that asks to be trusted cannot build on data whose origin nobody
can state. If NIMASA, the NPA, or a Nigerian operator ever publishes such a
dataset, this page is ready for it — the import tool already speaks noon
report.

## 5. Reproducing all of this

```sh
pip install pandas openpyxl   # only the EMSA spreadsheet step needs these
python3 scripts/build_real_data.py            # fetch both sources, rebuild, validate
python3 scripts/build_real_data.py --offline  # rebuild embedded JS from committed CSVs
python3 scripts/validate_data.py              # schema, ranges, IMO checks, checksums
npm test                                      # calculation unit tests
```

`scripts/fetch_eu_mrv.py` and `scripts/fetch_nigeria_portwatch.py` can also
be run individually; each writes its CSV and manifest and prints its filter
counts. `js/real-data.js` is generated from the CSVs (aggregates plus a
deterministic stratified scatter sample) so the page works from `file://`
with no network and no tracking. Do not edit it by hand.
