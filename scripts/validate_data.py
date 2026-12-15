#!/usr/bin/env python3
"""Validate the committed real-data CSVs against their manifests.

Checks: exact schema, typed/ranged values, IMO number format and uniqueness,
derived-metric arithmetic, month completeness, and SHA-256 checksums.
Exits non-zero on the first failure. Run in CI on every push; no network.
Stdlib only, so CI does not need pandas for this step.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REAL = ROOT / "data" / "real"

MRV_COLUMNS = [
    "imo_number", "ship_name", "ship_type", "port_of_registry",
    "reporting_year", "fuel_tonnes", "co2_tonnes", "co2eq_tonnes",
    "distance_nm_derived", "hours_at_sea", "avg_speed_kn_derived",
    "fuel_kg_per_nm", "co2_kg_per_nm", "co2_per_fuel_tonne",
]
NG_COLUMNS = [
    "port_id", "port_name", "country", "year", "month", "year_month",
    "days_in_source", "portcalls", "portcalls_container",
    "portcalls_dry_bulk", "portcalls_general_cargo", "portcalls_roro",
    "portcalls_tanker", "portcalls_cargo",
    "import_container_tonnes_est", "import_dry_bulk_tonnes_est",
    "import_general_cargo_tonnes_est", "import_roro_tonnes_est",
    "import_tanker_tonnes_est", "import_cargo_tonnes_est",
    "import_tonnes_est",
    "export_container_tonnes_est", "export_dry_bulk_tonnes_est",
    "export_general_cargo_tonnes_est", "export_roro_tonnes_est",
    "export_tanker_tonnes_est", "export_cargo_tonnes_est",
    "export_tonnes_est",
]


def fail(msg: str) -> None:
    print(f"VALIDATION FAILED: {msg}", file=sys.stderr)
    sys.exit(1)


def read_csv(path: Path, expected: list[str]) -> list[dict]:
    with path.open(newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames != expected:
            fail(f"{path.name}: schema mismatch\n  got:      {reader.fieldnames}\n"
                 f"  expected: {expected}")
        return list(reader)


def check_manifest(csv_path: Path, manifest_path: Path, rows: int) -> dict:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    digest = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    if digest != manifest["derived_sha256"]:
        fail(f"{csv_path.name}: SHA-256 {digest} != manifest "
             f"{manifest['derived_sha256']} (file changed without regenerating?)")
    if rows != manifest["derived_rows"]:
        fail(f"{csv_path.name}: {rows} rows != manifest {manifest['derived_rows']}")
    return manifest


def validate_mrv() -> None:
    path = REAL / "eu_mrv_2025_cargo_cohort.csv"
    rows = read_csv(path, MRV_COLUMNS)
    manifest = check_manifest(path, REAL / "eu_mrv_2025_manifest.json", len(rows))
    imos = set()
    total_fuel = total_co2 = 0.0
    for i, r in enumerate(rows, start=2):
        if not re.fullmatch(r"\d{7}", r["imo_number"]):
            fail(f"MRV line {i}: IMO number {r['imo_number']!r} is not 7 digits")
        if r["imo_number"] in imos:
            fail(f"MRV line {i}: duplicate IMO {r['imo_number']}")
        imos.add(r["imo_number"])
        if r["ship_type"] not in manifest["cohort_ship_types"]:
            fail(f"MRV line {i}: ship type {r['ship_type']!r} outside cohort")
        fuel, co2 = float(r["fuel_tonnes"]), float(r["co2_tonnes"])
        dist, hours = float(r["distance_nm_derived"]), float(r["hours_at_sea"])
        speed, fuel_nm = float(r["avg_speed_kn_derived"]), float(r["fuel_kg_per_nm"])
        if min(fuel, co2, dist, hours, fuel_nm) <= 0:
            fail(f"MRV line {i}: non-positive fuel/CO2/distance/hours")
        if not (1.0 <= speed <= 25.0):
            fail(f"MRV line {i}: avg speed {speed} kn outside cohort window")
        # Derived arithmetic must reconcile within rounding.
        if abs(fuel * 1000 / fuel_nm - dist) > max(2.0, dist * 0.01):
            fail(f"MRV line {i}: distance does not reconcile with fuel/per-mile")
        if abs(dist / hours - speed) > 0.05:
            fail(f"MRV line {i}: speed does not reconcile with distance/hours")
        total_fuel += fuel
        total_co2 += co2
    print(f"EU MRV cohort OK: {len(rows)} ships, fuel {total_fuel:,.0f} t, "
          f"CO2 {total_co2:,.0f} t, checksums match manifest.")


def validate_nigeria() -> None:
    path = REAL / "nigeria_portwatch_monthly.csv"
    rows = read_csv(path, NG_COLUMNS)
    manifest = check_manifest(path, REAL / "nigeria_portwatch_manifest.json", len(rows))
    seen = set()
    months = set()
    for i, r in enumerate(rows, start=2):
        key = (r["port_id"], r["year_month"])
        if key in seen:
            fail(f"Nigeria line {i}: duplicate port/month {key}")
        seen.add(key)
        months.add(r["year_month"])
        if r["country"] != "Nigeria":
            fail(f"Nigeria line {i}: country {r['country']!r}")
        if not re.fullmatch(r"\d{4}-\d{2}", r["year_month"]):
            fail(f"Nigeria line {i}: bad year_month {r['year_month']!r}")
        if r["year_month"] != f"{int(r['year']):04d}-{int(r['month']):02d}":
            fail(f"Nigeria line {i}: year/month disagree with year_month")
        if not (1 <= int(r["days_in_source"]) <= 31):
            fail(f"Nigeria line {i}: days_in_source out of range")
        for col in NG_COLUMNS[7:]:
            if r[col] != "" and float(r[col]) < 0:
                fail(f"Nigeria line {i}: negative value in {col}")
    if min(months) != manifest["first_month"] or max(months) != manifest["last_month"]:
        fail("Nigeria month range disagrees with manifest")
    ports = {r["port_name"] for r in rows}
    if len(ports) != manifest["port_count"]:
        fail("Nigeria port count disagrees with manifest")
    print(f"Nigeria PortWatch OK: {len(rows)} port-months, {len(ports)} ports, "
          f"{min(months)} to {max(months)}, checksums match manifest.")


if __name__ == "__main__":
    validate_mrv()
    validate_nigeria()
    print("All real-data validation checks passed.")
