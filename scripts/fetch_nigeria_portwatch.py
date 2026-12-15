#!/usr/bin/env python3
"""Fetch monthly Nigeria port-activity aggregates from IMF PortWatch.

Source: IMF PortWatch (portwatch.imf.org), daily port activity estimates
derived from AIS data supplied through the UN Global Platform (Kpler).
Official API: ArcGIS REST FeatureServer "Daily_Ports_Data", table 0.
Aggregation to calendar months is done server-side with outStatistics, so
this repository ships a small derived monthly aggregate — not a bulk copy
of the daily database.

Attribution required by PortWatch:
  "Sources: Kpler; UN Global Platform; IMF PortWatch (portwatch.imf.org)."
Terms: IMF content is subject to IMF copyright/terms; PortWatch directs
commercial-redistribution questions to copyright@imf.org. This aggregate is
included for non-commercial research/portfolio use with attribution; see
DATA_SOURCES.md. If you fork this for commercial use, check with the IMF.

Scope limit: port calls and import/export volumes are AIS/draught-derived
estimates, not customs records. Import/export figures are proxy volumes in
metric tons; PortWatch advises focusing on relative changes, smoothing, and
aggregating. Known AIS anomaly days exist (e.g. 2022-05-12, 2023-02-14,
2024-01-09); monthly aggregation reduces but does not remove their effect.

Stdlib only. No API key required.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REAL_DIR = ROOT / "data" / "real"
QUERY_URL = ("https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/"
             "services/Daily_Ports_Data/FeatureServer/0/query")

SUM_FIELDS = [
    "portcalls", "portcalls_container", "portcalls_dry_bulk",
    "portcalls_general_cargo", "portcalls_roro", "portcalls_tanker",
    "portcalls_cargo",
    "import_container", "import_dry_bulk", "import_general_cargo",
    "import_roro", "import_tanker", "import_cargo", "import",
    "export_container", "export_dry_bulk", "export_general_cargo",
    "export_roro", "export_tanker", "export_cargo", "export",
]


def query(params: dict) -> dict:
    body = urllib.parse.urlencode(params).encode("utf-8")
    req = urllib.request.Request(
        QUERY_URL, data=body,
        headers={"User-Agent": "voyage-fuel-emissions-log data pipeline",
                 "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    if "error" in payload:
        raise SystemExit(f"PortWatch API error: {payload['error']}")
    return payload


def fetch_monthly(start_year: int, end_year: int) -> list[dict]:
    stats = [{"statisticType": "sum", "onStatisticField": f,
              "outStatisticFieldName": f} for f in SUM_FIELDS]
    stats.append({"statisticType": "count", "onStatisticField": "date",
                  "outStatisticFieldName": "days_in_source"})
    rows: list[dict] = []
    offset = 0
    while True:
        payload = query({
            "where": (f"country='Nigeria' AND year>={start_year} "
                      f"AND year<={end_year}"),
            "groupByFieldsForStatistics": "portid,portname,year,month",
            "outStatistics": json.dumps(stats),
            "orderByFields": "year,month,portname",
            "resultOffset": offset,
            "resultRecordCount": 5000,
            "maxRecordCountFactor": 5,
            "f": "json",
        })
        features = payload.get("features", [])
        rows.extend(f["attributes"] for f in features)
        print(f"  fetched {len(rows)} monthly rows so far …")
        if not payload.get("exceededTransferLimit") or not features:
            break
        offset += len(features)
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--start-year", type=int, default=2019)
    ap.add_argument("--end-year", type=int, default=date.today().year)
    args = ap.parse_args()
    REAL_DIR.mkdir(parents=True, exist_ok=True)

    rows = fetch_monthly(args.start_year, args.end_year)
    if not rows:
        raise SystemExit("PortWatch returned no Nigeria rows — check API/fields.")

    out_rows = []
    for r in rows:
        out = {
            "port_id": r["portid"],
            "port_name": r["portname"],
            "country": "Nigeria",
            "year": int(r["year"]),
            "month": int(r["month"]),
            "year_month": f"{int(r['year']):04d}-{int(r['month']):02d}",
            "days_in_source": int(r["days_in_source"]),
        }
        for f in SUM_FIELDS:
            value = r.get(f)
            out[f + ("_tonnes_est" if f.startswith(("import", "export")) else "")] = (
                round(float(value), 1) if value is not None else ""
            )
        out_rows.append(out)
    out_rows.sort(key=lambda r: (r["year_month"], r["port_name"]))

    out_path = REAL_DIR / "nigeria_portwatch_monthly.csv"
    fieldnames = list(out_rows[0].keys())
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(out_rows)

    ports = sorted({r["port_name"] for r in out_rows})
    months = sorted({r["year_month"] for r in out_rows})
    manifest = {
        "source": "IMF PortWatch daily port activity (AIS-derived estimates)",
        "source_url": "https://portwatch.imf.org/",
        "api_url": QUERY_URL,
        "aggregation": "Server-side monthly sums by port; derived aggregate only, "
                       "no daily bulk copy.",
        "downloaded_on": date.today().isoformat(),
        "derived_file": out_path.name,
        "derived_sha256": hashlib.sha256(out_path.read_bytes()).hexdigest(),
        "derived_rows": len(out_rows),
        "ports": ports,
        "port_count": len(ports),
        "first_month": months[0],
        "last_month": months[-1],
        "attribution": "Sources: Kpler; UN Global Platform; IMF PortWatch "
                       "(portwatch.imf.org).",
        "terms_note": "IMF copyright/terms apply; commercial redistribution "
                      "questions to copyright@imf.org per PortWatch FAQ.",
    }
    (REAL_DIR / "nigeria_portwatch_manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in
                      ["derived_rows", "port_count", "first_month", "last_month",
                       "derived_sha256"]}, indent=2))
    print(f"Ports: {', '.join(ports)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
