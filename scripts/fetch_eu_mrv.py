#!/usr/bin/env python3
"""Fetch the EMSA THETIS-MRV public emission-report spreadsheet and build a
derived, analysis-ready CSV cohort.

Source: European Maritime Safety Agency (EMSA), THETIS-MRV — publication of
information under Article 21 of Regulation (EU) 2015/757.
Public page: https://mrv.emsa.europa.eu/#public/emission-report
The public JSON endpoints used here are the same ones the public page calls:
  GET /api/public-emission-report/downloadable-files
  GET /api/public-emission-report/reporting-period-document/binary/{year}/{version}

Reuse: EMSA copyright notice — contents may be reproduced, adapted and/or
distributed provided EMSA is always acknowledged as the original source;
EMSA states its copyright is compatible with CC BY 4.0. Attribution is kept in
DATA_SOURCES.md, the README and the web page.

Scope limit that matters: EU MRV figures cover voyages to, from and between
EEA ports plus time at berth there — not a ship's whole year, and not global
trade. Derived distance is recovered from the published per-distance
indicators because the publication file has no total-distance column:
  distance_nm = fuel_tonnes * 1000 / fuel_kg_per_nm
Cross-checked against CO2-derived distance in validation (agreement <0.25%).

Requires: pandas + openpyxl (pip install pandas openpyxl).
Raw spreadsheet is saved under data/raw/ (gitignored); only the derived CSV
and manifest are committed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from datetime import date
from pathlib import Path

import pandas as pd

BASE = "https://mrv.emsa.europa.eu"
ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
REAL_DIR = ROOT / "data" / "real"

# Cargo ship types relevant to a noon-report / fuel-efficiency tool.
# Passenger, ro-pax, offshore and "other" types are excluded from the cohort
# because their per-mile figures are not comparable with cargo operations;
# the exclusion is counted and logged, never silent.
COHORT_TYPES = [
    "Bulk carrier",
    "Chemical tanker",
    "Combination carrier",
    "Container ship",
    "Container/ro-ro cargo ship",
    "Gas carrier",
    "General cargo ship",
    "LNG carrier",
    "Oil tanker",
    "Refrigerated cargo carrier",
    "Ro-ro ship",
    "Vehicle carrier",
]

# Column positions in the "Full ERs" sheet (header is row 3, 0-indexed 2).
# Positions are used because several header labels repeat ("Name", "D").
COLUMNS = {
    0: "imo_number",
    1: "ship_name",
    2: "ship_type",
    3: "reporting_year",
    5: "port_of_registry",
    23: "fuel_tonnes",
    28: "co2_tonnes",
    58: "co2eq_tonnes",
    70: "hours_at_sea",
    72: "fuel_kg_per_nm",
    85: "co2_kg_per_nm",
}


def http_get(url: str) -> bytes:
    req = urllib.request.Request(
        url, headers={"User-Agent": "voyage-fuel-emissions-log data pipeline"}
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        return resp.read()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def latest_file_meta(year: int) -> dict:
    payload = json.loads(http_get(f"{BASE}/api/public-emission-report/downloadable-files"))
    for row in payload["results"]:
        if int(row["reportingPeriod"]) == year:
            return row
    raise SystemExit(f"No downloadable EMSA file for reporting period {year}")


def build_cohort(xlsx_path: Path, year: int) -> tuple[pd.DataFrame, dict]:
    sheet = f"{year} Full ERs"
    raw = pd.read_excel(
        xlsx_path, sheet_name=sheet, header=2, usecols=sorted(COLUMNS)
    )
    raw.columns = [COLUMNS[c] for c in sorted(COLUMNS)]
    log: dict[str, int] = {"source_rows_full_ers": int(len(raw))}

    for col in ["reporting_year", "fuel_tonnes", "co2_tonnes", "co2eq_tonnes",
                "hours_at_sea", "fuel_kg_per_nm", "co2_kg_per_nm"]:
        raw[col] = pd.to_numeric(raw[col], errors="coerce")
    raw["imo_number"] = pd.to_numeric(raw["imo_number"], errors="coerce")

    df = raw[raw["ship_type"].isin(COHORT_TYPES)].copy()
    log["after_cargo_type_cohort"] = int(len(df))

    df = df.dropna(subset=["imo_number"])
    df["imo_number"] = df["imo_number"].astype(int)
    dupes = int(df.duplicated(subset=["imo_number"]).sum())
    df = df.drop_duplicates(subset=["imo_number"], keep="first")
    log["duplicate_imo_rows_dropped"] = dupes
    log["after_imo_dedupe"] = int(len(df))

    positive = (
        (df["fuel_tonnes"] > 0) & (df["co2_tonnes"] > 0)
        & (df["hours_at_sea"] > 0) & (df["fuel_kg_per_nm"] > 0)
        & (df["co2_kg_per_nm"] > 0)
    )
    log["excluded_nonpositive_or_missing"] = int((~positive).sum())
    df = df[positive].copy()
    log["after_positive_values"] = int(len(df))

    # Derived metrics (formulas also stated in DATA_SOURCES.md and README).
    df["distance_nm_derived"] = df["fuel_tonnes"] * 1000.0 / df["fuel_kg_per_nm"]
    df["avg_speed_kn_derived"] = df["distance_nm_derived"] / df["hours_at_sea"]
    df["co2_per_fuel_tonne"] = df["co2_tonnes"] / df["fuel_tonnes"]

    # Plausibility window for annual-average speed. Rows outside it are
    # almost certainly reporting artefacts (e.g. tiny EEA exposure); they are
    # excluded from the cohort and counted here, not silently dropped.
    plausible = df["avg_speed_kn_derived"].between(1.0, 25.0)
    log["excluded_implausible_avg_speed"] = int((~plausible).sum())
    df = df[plausible].copy()
    log["final_cohort_rows"] = int(len(df))

    nigeria_registry = df["port_of_registry"].astype(str).str.contains(
        r"\b(Nigeria|Lagos|Apapa|Onne|Port Harcourt|Calabar|Warri)\b",
        case=False, na=False,
    )
    log["nigeria_registry_rows_in_cohort"] = int(nigeria_registry.sum())
    log["nigeria_registry_rows_in_source"] = int(
        raw["port_of_registry"].astype(str).str.contains(
            r"\b(Nigeria|Lagos|Apapa|Onne|Port Harcourt|Calabar|Warri)\b",
            case=False, na=False,
        ).sum()
    )

    out = df[[
        "imo_number", "ship_name", "ship_type", "port_of_registry",
        "reporting_year", "fuel_tonnes", "co2_tonnes", "co2eq_tonnes",
        "distance_nm_derived", "hours_at_sea", "avg_speed_kn_derived",
        "fuel_kg_per_nm", "co2_kg_per_nm", "co2_per_fuel_tonne",
    ]].copy()
    out["reporting_year"] = out["reporting_year"].astype(int)
    for col in ["fuel_tonnes", "co2_tonnes", "co2eq_tonnes"]:
        out[col] = out[col].round(2)
    out["distance_nm_derived"] = out["distance_nm_derived"].round(1)
    out["hours_at_sea"] = out["hours_at_sea"].round(1)
    out["avg_speed_kn_derived"] = out["avg_speed_kn_derived"].round(2)
    out["fuel_kg_per_nm"] = out["fuel_kg_per_nm"].round(2)
    out["co2_kg_per_nm"] = out["co2_kg_per_nm"].round(2)
    out["co2_per_fuel_tonne"] = out["co2_per_fuel_tonne"].round(4)
    out = out.sort_values(["ship_type", "imo_number"]).reset_index(drop=True)
    return out, log


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--year", type=int, default=2025,
                    help="reporting period (default: 2025, latest complete)")
    ap.add_argument("--from-file", type=Path, default=None,
                    help="use an already-downloaded EMSA xlsx instead of fetching")
    args = ap.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    REAL_DIR.mkdir(parents=True, exist_ok=True)
    download_date = date.today().isoformat()

    if args.from_file:
        xlsx_path = args.from_file
        import re
        m = re.search(r"_v(\d+)", xlsx_path.name)
        meta = {"reportingPeriod": args.year,
                "version": int(m.group(1)) if m else None,
                "generationDate": None, "fileName": xlsx_path.name}
        raw_bytes = xlsx_path.read_bytes()
    else:
        meta = latest_file_meta(args.year)
        url = (f"{BASE}/api/public-emission-report/reporting-period-document"
               f"/binary/{args.year}/{meta['version']}")
        print(f"Downloading EMSA {args.year} v{meta['version']} "
              f"(generated {meta['generationDate']}) …")
        raw_bytes = http_get(url)
        xlsx_path = RAW_DIR / f"thetis_mrv_{args.year}_v{meta['version']}.xlsx"
        xlsx_path.write_bytes(raw_bytes)

    cohort, log = build_cohort(xlsx_path, args.year)
    out_path = REAL_DIR / f"eu_mrv_{args.year}_cargo_cohort.csv"
    cohort.to_csv(out_path, index=False)
    derived_bytes = out_path.read_bytes()

    manifest = {
        "source": "EMSA THETIS-MRV public emission reports",
        "source_url": f"{BASE}/#public/emission-report",
        "reporting_year": args.year,
        "source_file_version": meta.get("version"),
        "source_file_generated": meta.get("generationDate"),
        "source_file_name": meta.get("fileName"),
        "downloaded_on": download_date,
        "source_sha256": sha256(raw_bytes),
        "derived_file": out_path.name,
        "derived_sha256": sha256(derived_bytes),
        "derived_rows": int(len(cohort)),
        "cohort_ship_types": COHORT_TYPES,
        "filter_log": log,
        "attribution": "Source: European Maritime Safety Agency (EMSA), "
                       "THETIS-MRV, EU MRV publication of information. "
                       "© European Union / EMSA.",
    }
    (REAL_DIR / f"eu_mrv_{args.year}_manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2))
    print(f"Wrote {out_path} ({len(derived_bytes)/1e6:.2f} MB, {len(cohort)} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
