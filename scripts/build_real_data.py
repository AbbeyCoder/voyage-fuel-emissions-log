#!/usr/bin/env python3
"""One-command real-data pipeline.

  python3 scripts/build_real_data.py              # fetch fresh + build + validate
  python3 scripts/build_real_data.py --offline    # rebuild embedded JS from committed CSVs

Steps: fetch EMSA EU MRV cohort, fetch IMF PortWatch Nigeria monthly
aggregate, generate js/real-data.js (embedded aggregates + a deterministic
stratified scatter sample, so the page works from file:// with no fetch),
then run scripts/validate_data.py. Nothing is silently dropped: each fetch
script logs its filter counts into a manifest beside the CSV.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
REAL = ROOT / "data" / "real"
MRV_CSV = REAL / "eu_mrv_2025_cargo_cohort.csv"
NG_CSV = REAL / "nigeria_portwatch_monthly.csv"
OUT_JS = ROOT / "js" / "real-data.js"
SCATTER_TARGET = 720  # points; keeps embedded JS small and the chart readable


def q(series: pd.Series, p: float) -> float:
    return round(float(series.quantile(p)), 2)


def mrv_payload() -> dict:
    m = pd.read_csv(MRV_CSV)
    manifest = json.loads((REAL / "eu_mrv_2025_manifest.json").read_text())
    by_type = []
    for ship_type, g in m.groupby("ship_type"):
        by_type.append({
            "shipType": ship_type,
            "ships": int(len(g)),
            "fuelTonnes": round(float(g.fuel_tonnes.sum()), 1),
            "co2Tonnes": round(float(g.co2_tonnes.sum()), 1),
            "distanceNm": round(float(g.distance_nm_derived.sum()), 1),
            "medianCo2KgPerNm": q(g.co2_kg_per_nm, 0.5),
            "q1Co2KgPerNm": q(g.co2_kg_per_nm, 0.25),
            "q3Co2KgPerNm": q(g.co2_kg_per_nm, 0.75),
            "medianFuelKgPerNm": q(g.fuel_kg_per_nm, 0.5),
            "medianSpeedKn": q(g.avg_speed_kn_derived, 0.5),
            "medianCo2PerFuelTonne": round(float(g.co2_per_fuel_tonne.median()), 3),
        })
    by_type.sort(key=lambda r: r["medianCo2KgPerNm"], reverse=True)

    # Deterministic stratified sample for the scatter: within each ship type,
    # sort by IMO number and take every k-th ship. No random seed to lose.
    sample = []
    for ship_type, g in m.groupby("ship_type"):
        g = g.sort_values("imo_number")
        take = max(4, round(SCATTER_TARGET * len(g) / len(m)))
        step = max(1, len(g) // take)
        for _, r in g.iloc[::step].head(take).iterrows():
            sample.append({
                "shipType": ship_type,
                "distanceNm": round(float(r.distance_nm_derived), 1),
                "fuelTonnes": round(float(r.fuel_tonnes), 1),
                "co2KgPerNm": round(float(r.co2_kg_per_nm), 1),
            })

    container = m[m.ship_type == "Container ship"].copy()
    container["speedBand"] = pd.qcut(
        container.avg_speed_kn_derived, 3, labels=["slowest third", "middle third", "fastest third"])
    speed_bands = [{
        "band": str(band),
        "ships": int(len(g)),
        "medianSpeedKn": q(g.avg_speed_kn_derived, 0.5),
        "medianFuelKgPerNm": q(g.fuel_kg_per_nm, 0.5),
    } for band, g in container.groupby("speedBand", observed=True)]

    return {
        "reportingYear": int(m.reporting_year.iloc[0]),
        "sourceVersion": manifest["source_file_version"],
        "sourceGenerated": manifest["source_file_generated"],
        "downloadedOn": manifest["downloaded_on"],
        "sourceRows": manifest["filter_log"]["source_rows_full_ers"],
        "cohortRows": int(len(m)),
        "nigeriaRegistryRows": manifest["filter_log"]["nigeria_registry_rows_in_source"],
        "totalFuelTonnes": round(float(m.fuel_tonnes.sum()), 1),
        "totalCo2Tonnes": round(float(m.co2_tonnes.sum()), 1),
        "totalDistanceNm": round(float(m.distance_nm_derived.sum()), 1),
        "byType": by_type,
        "scatterSample": sample,
        "containerSpeedBands": speed_bands,
    }


def nigeria_payload() -> dict:
    n = pd.read_csv(NG_CSV)
    manifest = json.loads((REAL / "nigeria_portwatch_manifest.json").read_text())
    # Exclude the current partial month from trend series; it is in the CSV
    # with days_in_source so nobody mistakes 11 days for a collapse.
    complete = n[n.days_in_source >= 28]
    monthly = (complete.groupby("year_month")
               .agg(portcalls=("portcalls", "sum"),
                    tankerCalls=("portcalls_tanker", "sum"),
                    importTonnesEst=("import_tonnes_est", "sum"),
                    exportTonnesEst=("export_tonnes_est", "sum"))
               .reset_index())
    yearly = (complete[complete.year <= 2025].groupby("year")
              .agg(portcalls=("portcalls", "sum"),
                   tankerCalls=("portcalls_tanker", "sum"))
              .reset_index())
    ports_2025 = (n[n.year == 2025].groupby("port_name")
                  .agg(portcalls=("portcalls", "sum"),
                       tankerCalls=("portcalls_tanker", "sum"),
                       importTonnesEst=("import_tonnes_est", "sum"),
                       exportTonnesEst=("export_tonnes_est", "sum"))
                  .reset_index().sort_values("portcalls", ascending=False))
    return {
        "downloadedOn": manifest["downloaded_on"],
        "portCount": manifest["port_count"],
        "firstMonth": manifest["first_month"],
        "lastCompleteMonth": str(monthly.year_month.max()),
        "monthly": [{
            "yearMonth": r.year_month,
            "portcalls": int(r.portcalls),
            "tankerCalls": int(r.tankerCalls),
            "importTonnesEst": round(float(r.importTonnesEst), 1),
            "exportTonnesEst": round(float(r.exportTonnesEst), 1),
        } for r in monthly.itertuples()],
        "yearly": [{
            "year": int(r.year), "portcalls": int(r.portcalls),
            "tankerCalls": int(r.tankerCalls),
        } for r in yearly.itertuples()],
        "ports2025": [{
            "portName": r.port_name, "portcalls": int(r.portcalls),
            "tankerCalls": int(r.tankerCalls),
            "importTonnesEst": round(float(r.importTonnesEst), 1),
            "exportTonnesEst": round(float(r.exportTonnesEst), 1),
        } for r in ports_2025.itertuples()],
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--offline", action="store_true",
                    help="skip fetching; rebuild embedded JS from committed CSVs")
    args = ap.parse_args()

    if not args.offline:
        for script in ["fetch_eu_mrv.py", "fetch_nigeria_portwatch.py"]:
            print(f"== {script} ==")
            subprocess.run([sys.executable, str(ROOT / "scripts" / script)],
                           check=True)

    payload = {"euMrv": mrv_payload(), "nigeriaPortwatch": nigeria_payload()}
    OUT_JS.write_text(
        "/* Generated by scripts/build_real_data.py from data/real/*.csv.\n"
        "   Do not edit by hand. Embedded so the page works from file://.\n"
        "   Sources and terms: DATA_SOURCES.md. */\n"
        "window.REAL_DATA = " + json.dumps(payload, separators=(",", ":")) + ";\n",
        encoding="utf-8")
    print(f"Wrote {OUT_JS} ({OUT_JS.stat().st_size/1024:.0f} KB); "
          f"scatter points: {len(payload['euMrv']['scatterSample'])}")

    print("== validate_data.py ==")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "validate_data.py")],
                   check=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
