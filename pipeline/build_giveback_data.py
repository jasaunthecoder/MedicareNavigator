"""
Part B Giveback Map: data pipeline
==================================

What this script does, in plain words:
    It reads the free Medicare plan files that CMS publishes every year and
    builds two lists for every county:
      - "giveback": plans that give money back on the Part B premium
        (for people with Medicare only)
      - "dsnp": Dual Special Needs Plans (for people with Medicare AND
        Medicaid) and how much their food card / grocery allowance is
    Then it writes small JSON files the map page can load.

The steps (each one is a function below):
    1. EXTRACT    Open the CMS zip and read the 4 files we need.
    2. CLEAN      Drop employer/union-only plans, work out each plan's
                  giveback and monthly food card amount, and keep the plans
                  that belong on one of the two lists.
    3. JOIN       Connect each plan to its counties (CMS uses "SSA" county
                  codes, maps use "FIPS" codes, so we translate).
    4. AGGREGATE  For each county, list the plans and the highest amounts.
    5. LOAD       Write JSON files into data/giveback/<year>/ for the website.

Run it (from the repo's top folder):
    python pipeline/build_giveback_data.py --year 2027

To refresh next year: download the new CMS zip into pipeline/raw/, then run
the same command with the new year. Nothing else changes.

Needs: Python 3.10+ and pandas  (pip install pandas)
"""

from __future__ import annotations

import argparse
import json
import re
import zipfile
from datetime import date
from pathlib import Path

import pandas as pd

REPO = Path(__file__).resolve().parent.parent
RAW = REPO / "pipeline" / "raw"
OUT_ROOT = REPO / "data" / "giveback"

# Plan type codes from the CMS data dictionary (PBP_Benefits_<year>_dictionary.xlsx)
PLAN_TYPES = {
    "01": "HMO",
    "02": "HMO-POS",
    "04": "Local PPO",
    "09": "PFFS",
    "31": "Regional PPO",
}
# Combined-benefit package columns in Section D (there are up to 5 packages per plan)
COMBO_FIELDS = ["grp_name", "19b_ssbci_nm_cats", "max_plan_ben_amt", "max_plan_period"]
# How many months each "periodicity" code covers (from the data dictionary). 6 = "Other" (unknown).
PERIOD_MONTHS = {"1": 36, "2": 24, "3": 12, "4": 6, "5": 3, "7": 1}

SNP_TYPES = {"1": "Institutional", "3": "Dual-Eligible", "4": "Chronic Condition"}

STATE_NAMES = {
    "Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR", "California": "CA",
    "Colorado": "CO", "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC",
    "Florida": "FL", "Georgia": "GA", "Hawaii": "HI", "Idaho": "ID", "Illinois": "IL",
    "Indiana": "IN", "Iowa": "IA", "Kansas": "KS", "Kentucky": "KY", "Louisiana": "LA",
    "Maine": "ME", "Maryland": "MD", "Massachusetts": "MA", "Michigan": "MI", "Minnesota": "MN",
    "Mississippi": "MS", "Missouri": "MO", "Montana": "MT", "Nebraska": "NE", "Nevada": "NV",
    "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
    "North Carolina": "NC", "North Dakota": "ND", "Ohio": "OH", "Oklahoma": "OK", "Oregon": "OR",
    "Pennsylvania": "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD",
    "Tennessee": "TN", "Texas": "TX", "Utah": "UT", "Vermont": "VT", "Virginia": "VA",
    "Washington": "WA", "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY",
    "Puerto Rico": "PR",
}


def read_tab(zf: zipfile.ZipFile, name: str, columns: list[str]) -> pd.DataFrame:
    """Read one tab-separated file out of the CMS zip, as text (so codes like '01' keep their zero)."""
    # CMS capitalizes file names differently from year to year, so match case-insensitively.
    match = next(n for n in zf.namelist() if n.lower() == name.lower())
    with zf.open(match) as f:
        return pd.read_csv(f, sep="\t", dtype=str, encoding="latin-1", usecols=columns)


# ---------------------------------------------------------------- 1. EXTRACT
def extract(year: int) -> dict[str, pd.DataFrame]:
    zip_path = RAW / f"pbp-benefits-{year}.zip"
    print(f"1. EXTRACT  reading {zip_path.name}")
    with zipfile.ZipFile(zip_path) as zf:
        data = {
            # Section A: who the plan is (name, company, type, employer-only?, special needs?)
            "plans": read_tab(zf, "pbp_Section_A.txt", [
                "bid_id", "pbp_a_plan_name", "pbp_a_org_marketing_name", "pbp_a_plan_type",
                "pbp_a_eghp_yn", "pbp_a_special_need_flag", "pbp_a_special_need_plan_type",
            ]),
            # Section D: the giveback question (yn: 1 = yes, 2 = no) and the monthly amount,
            # plus "combined benefit" packages (like a grocery + over-the-counter allowance card)
            "premiums": read_tab(zf, "pbp_Section_D.txt", [
                "bid_id", "pbp_d_mco_pay_reduct_yn", "pbp_d_mco_pay_reduct_amt",
            ] + [f"pbp_d_combo_{f}_{i}" for i in range(1, 6) for f in COMBO_FIELDS]),
            # Special supplemental benefits (SSBCI): "Food and Produce" is the food card
            "food": read_tab(zf, "pbp_b13i_b19b_services_vbid_ssbci.txt", [
                "bid_id", "pbp_b13i_fd_bendesc_yn", "pbp_b13i_fd_maxplan_amt", "pbp_b13i_fd_maxplan_per",
            ]),
            # Extras seniors ask about: dental, eyewear, hearing aids, and whether the plan has drug coverage
            "dental": read_tab(zf, "pbp_b16_dental.txt", [
                "bid_id", "pbp_b16b_maxplan_pv_amt", "pbp_b16b_maxplan_pv_per",
                "pbp_b16c_maxplan_cmp_amt", "pbp_b16c_maxplan_cmp_per", "pbp_b16b_bendesc_oe_amo", "pbp_b16c_bendesc_rs_amo",
            ]),
            "vision": read_tab(zf, "pbp_b17_eye_exams_wear.txt", [
                "bid_id", "pbp_b17b_bendesc_yn", "pbp_b17b_comb_maxplan_amt", "pbp_b17b_comb_maxplan_per",
            ]),
            "hearing": read_tab(zf, "pbp_b18_hearing_exams_aids.txt", [
                "bid_id", "pbp_b18b_bendesc_yn", "pbp_b18b_maxplan_amt", "pbp_b18b_maxplan_per",
            ]),
            "drugs": read_tab(zf, "pbp_mrx.txt", ["bid_id", "mrx_drug_ben_yn"]),
            # PlanArea: one row per plan per county it is sold in (big file, ~170 MB)
            "areas": read_tab(zf, "PlanArea.txt", [
                "bid_id", "county_code", "partial_flag", "eghp_flag", "county", "stcd",
            ]),
            # PlanRegionArea: Regional PPOs are sold by region (whole states), not county
            "regions": read_tab(zf, "PlanRegionArea.txt", [
                "bid_id", "region_type", "region", "eghp_flag",
            ]),
        }
    for k, df in data.items():
        print(f"           {k:<9} {len(df):>10,} rows")
    return data


# ------------------------------------------------------------------ 2. CLEAN
def food_card(data: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """Work out each plan's food card amount, per month.

    Plans file it one of two ways:
      a) on its own: "Food and Produce, up to $X every <period>"
      b) inside a combined package with other things (often over-the-counter items),
         e.g. "Healthy Options Allowance: $1,500 every year" that covers food AND more.
    """
    food = data["food"]
    food = food[food["pbp_b13i_fd_bendesc_yn"] == "1"].copy()
    food["amt"] = pd.to_numeric(food["pbp_b13i_fd_maxplan_amt"], errors="coerce")
    food["months"] = food["pbp_b13i_fd_maxplan_per"].map(PERIOD_MONTHS)
    food["label"] = "Food and produce"
    food["combined"] = False
    alone = food[["bid_id", "amt", "months", "label", "combined"]]

    # Combined packages that include category 13i1 (Food and Produce)
    d = data["premiums"]
    packs = []
    for i in range(1, 6):
        cols = [f"pbp_d_combo_{f}_{i}" for f in COMBO_FIELDS]
        if not all(c in d.columns for c in cols):
            continue
        p = d[["bid_id"] + cols].copy()
        p.columns = ["bid_id", "label", "cats", "amt", "period"]
        p = p[p["cats"].fillna("").str.contains(r"(?:^|;)13i1\|")]
        p["amt"] = pd.to_numeric(p["amt"], errors="coerce")
        p["months"] = p["period"].map(PERIOD_MONTHS)
        # "combined" = the package also covers things other than food
        p["combined"] = p["cats"].str.count(";") > 1
        packs.append(p[["bid_id", "amt", "months", "label", "combined"]])
    combo = pd.concat(packs) if packs else alone.iloc[0:0]
    combo = combo[combo["bid_id"].isin(food["bid_id"])]

    allrows = pd.concat([alone, combo], ignore_index=True)
    allrows["monthly"] = (allrows["amt"] / allrows["months"]).round(2)
    allrows = allrows.sort_values("monthly", ascending=False, na_position="last")
    best = allrows.drop_duplicates("bid_id")  # one food card per plan: the biggest known amount
    print(f"           {len(food):,} plans offer a food card; "
          f"{best['monthly'].gt(0).sum():,} list a dollar amount")
    return best.set_index("bid_id")


def allowance_text(amt, per) -> str | None:
    """'2000.00', '3' -> '$2,000 a year'"""
    a = pd.to_numeric(amt, errors="coerce")
    if pd.isna(a) or a <= 0:
        return None
    words = {"1": "every 3 years", "2": "every 2 years", "3": "a year", "4": "every 6 months", "5": "every 3 months", "7": "a month"}
    return f"${a:,.0f} {words.get(per, '')}".strip()


def extras(data: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """Dental, eyewear and hearing aid allowances, and whether the plan includes Part D drug coverage.
    A value of True means 'covered, but no dollar limit was listed'."""
    out = {}
    d = data["dental"].set_index("bid_id")
    for bid, r in d.iterrows():
        txt = allowance_text(r["pbp_b16c_maxplan_cmp_amt"], r["pbp_b16c_maxplan_cmp_per"]) or \
              allowance_text(r["pbp_b16b_maxplan_pv_amt"], r["pbp_b16b_maxplan_pv_per"])
        covered = pd.notna(r["pbp_b16b_bendesc_oe_amo"]) or pd.notna(r["pbp_b16c_bendesc_rs_amo"]) or txt
        if covered:
            out.setdefault(bid, {})["dental"] = txt or True
    v = data["vision"].set_index("bid_id")
    for bid, r in v[v["pbp_b17b_bendesc_yn"] == "1"].iterrows():
        out.setdefault(bid, {})["vision"] = allowance_text(r["pbp_b17b_comb_maxplan_amt"], r["pbp_b17b_comb_maxplan_per"]) or True
    h = data["hearing"].set_index("bid_id")
    for bid, r in h[h["pbp_b18b_bendesc_yn"] == "1"].iterrows():
        out.setdefault(bid, {})["hearing"] = allowance_text(r["pbp_b18b_maxplan_amt"], r["pbp_b18b_maxplan_per"]) or True
    no_rx = set(data["drugs"].loc[data["drugs"]["mrx_drug_ben_yn"] == "2", "bid_id"])
    rows = [{"bid_id": b, "extras": out.get(b, {}), "no_rx": b in no_rx}
            for b in set(out) | no_rx | set(data["drugs"]["bid_id"])]
    print(f"           extras: {sum('dental' in e for e in out.values()):,} dental, "
          f"{sum('vision' in e for e in out.values()):,} eyewear, {sum('hearing' in e for e in out.values()):,} hearing aids, "
          f"{len(no_rx):,} without drug coverage")
    return pd.DataFrame(rows).set_index("bid_id")


def clean(data: dict[str, pd.DataFrame]) -> pd.DataFrame:
    print("2. CLEAN    keeping plans open to individuals")
    plans = data["plans"].merge(data["premiums"], on="bid_id", how="inner")
    plans = plans[plans["pbp_a_eghp_yn"] != "1"].copy()  # 1 = employer/union group only
    print(f"           {len(plans):,} plans after dropping employer/union-only plans")

    plans["type"] = plans["pbp_a_plan_type"].map(PLAN_TYPES).fillna("Other")
    plans["snp"] = plans["pbp_a_special_need_plan_type"].map(SNP_TYPES).where(
        plans["pbp_a_special_need_flag"] == "1")
    plans["is_dsnp"] = plans["snp"].eq("Dual-Eligible")

    plans["amount"] = pd.to_numeric(plans["pbp_d_mco_pay_reduct_amt"], errors="coerce")
    plans["has_giveback"] = plans["pbp_d_mco_pay_reduct_yn"].eq("1") & plans["amount"].gt(0)
    print(f"           {plans['has_giveback'].sum():,} have a Part B giveback; "
          f"{plans['is_dsnp'].sum():,} are D-SNPs (Medicare + Medicaid)")

    food = food_card(data)
    plans = plans.join(food[["monthly", "amt", "months", "label", "combined"]].add_prefix("food_"), on="bid_id")
    plans["has_food"] = plans["bid_id"].isin(food.index)

    plans = plans.join(extras(data), on="bid_id")

    keep = plans["has_giveback"] | plans["is_dsnp"] | plans["snp"].eq("Chronic Condition")
    return plans[keep]


# ------------------------------------------------------------------- 3. JOIN
def load_crosswalk() -> pd.DataFrame:
    """CMS lists counties by SSA code; maps and ZIP files use FIPS. This file translates.
    The first 2 digits of a FIPS county code are the state (12 = Florida)."""
    xw = pd.read_csv(RAW / "ssa_fips_state_county.csv", dtype=str)
    xw["ssacd"] = xw["ssacd"].str.zfill(5)
    xw["fipscounty"] = xw["fipscounty"].str.zfill(5)
    xw["state_fips"] = xw["fipscounty"].str[:2]
    return xw


def load_county_names() -> pd.DataFrame:
    """Census county list (FIPS, state, name), used as a backup when an SSA code isn't in the crosswalk."""
    gj = json.loads((RAW / "counties.geojson").read_text())
    rows = [{"fips": f["properties"]["STATE"] + f["properties"]["COUNTY"],
             "name": f["properties"]["NAME"]} for f in gj["features"]]
    return pd.DataFrame(rows)


def norm(name: str) -> str:
    """'St. Johns County' -> 'saint johns' so names from different sources line up."""
    n = name.lower().replace("st.", "saint").replace("ste.", "sainte")
    n = re.sub(r"\b(county|parish|borough|census area|municipality|city and borough)\b", "", n)
    return re.sub(r"[^a-z]", "", n)


def join(plans: pd.DataFrame, data: dict[str, pd.DataFrame]) -> pd.DataFrame:
    print("3. JOIN     connecting plans to counties")
    xw = load_crosswalk()
    ssa_to_fips = dict(zip(xw["ssacd"], xw["fipscounty"]))
    abbr_to_statefips = dict(zip(xw["state"], xw["state_fips"]))

    # 3a. Normal plans: PlanArea lists their counties directly.
    areas = data["areas"]
    areas = areas[(areas["bid_id"].isin(plans["bid_id"])) & (areas["eghp_flag"] != "1")].copy()
    areas["fips"] = areas["county_code"].str.zfill(5).map(ssa_to_fips)

    # Backup: match by state + county name for codes the crosswalk doesn't know (newer counties).
    missing = areas["fips"].isna()
    if missing.any():
        names = load_county_names()
        names["key"] = names["fips"].str[:2] + names["name"].map(norm)
        lookup = dict(zip(names["key"], names["fips"]))
        keys = areas.loc[missing, "stcd"].map(abbr_to_statefips) + areas.loc[missing, "county"].map(norm)
        areas.loc[missing, "fips"] = keys.map(lookup)
        still = areas["fips"].isna()
        print(f"           {missing.sum():,} county rows matched by name instead of code; "
              f"{still.sum():,} could not be placed (left out)")
        if still.any():
            print("           not placed:", sorted(set(areas.loc[still, "county"] + ", " + areas.loc[still, "stcd"]))[:15])
        areas = areas[~still]
    areas["partial"] = areas["partial_flag"].eq("*")
    county_rows = areas[["bid_id", "fips", "partial"]]

    # 3b. Regional PPOs: their region names list whole states ("Illinois and Wisconsin").
    regions = data["regions"]
    regions = regions[(regions["region_type"] == "MA") & regions["bid_id"].isin(plans["bid_id"])]
    # Use the real county list from the map file (the crosswalk also has "unknown county" codes like 12990).
    all_fips = load_county_names()["fips"]
    extra = []
    for bid, region in zip(regions["bid_id"], regions["region"]):
        states = [s.strip() for s in re.split(r",| and ", region) if s.strip()]
        for s in states:
            prefix = abbr_to_statefips.get(STATE_NAMES.get(s, ""))
            if prefix is None:
                print(f"           warning: unknown state '{s}' in region '{region}'")
                continue
            for f in all_fips[all_fips.str.startswith(prefix)]:
                extra.append({"bid_id": bid, "fips": f, "partial": False})
    if extra:
        print(f"           {regions['bid_id'].nunique()} regional PPOs added across their whole states")
        county_rows = pd.concat([county_rows, pd.DataFrame(extra)], ignore_index=True)

    joined = county_rows.drop_duplicates(["bid_id", "fips"]).merge(plans, on="bid_id")
    print(f"           {len(joined):,} plan-county pairs in {joined['fips'].nunique():,} counties")
    return joined


# -------------------------------------------------------------- 4. AGGREGATE
PERIOD_WORDS = {36: "every 3 years", 24: "every 2 years", 12: "a year", 6: "every 6 months",
                3: "every 3 months", 1: "a month"}


def plan_record(r, partial: bool) -> dict:
    rec = {"name": r.pbp_a_plan_name, "company": r.pbp_a_org_marketing_name,
           "id": r.bid_id.replace("_", "-"), "type": r.type}
    if r.has_giveback:
        rec["amount"] = round(float(r.amount), 2)
    if isinstance(r.snp, str):
        rec["snp"] = r.snp
    if r.has_food:
        food = {"label": r.food_label, "combined": bool(r.food_combined)}
        if pd.notna(r.food_monthly) and r.food_monthly > 0:
            food["monthly"] = float(r.food_monthly)
            food["filed"] = f"${r.food_amt:,.2f} {PERIOD_WORDS.get(int(r.food_months), '')}".strip()
        rec["food"] = food
    if isinstance(r.extras, dict) and r.extras:
        rec["extras"] = r.extras
    if r.no_rx is True:
        rec["noRx"] = True
    if partial:
        rec["partial"] = True
    return rec


def aggregate(joined: pd.DataFrame) -> dict[str, dict]:
    print("4. AGGREGATE one record per county")
    names = load_county_names().set_index("fips")["name"].to_dict()
    xw = load_crosswalk()
    statefips_to_abbr = dict(zip(xw["state_fips"], xw["state"]))

    def food_sort(df):
        return df.assign(_m=df["food_monthly"].fillna(-1)).sort_values(["_m", "pbp_a_plan_name"], ascending=[False, True])

    counties = {}
    for fips, grp in joined.groupby("fips"):
        gb = grp[grp["has_giveback"] & ~grp["is_dsnp"]].sort_values(["amount", "pbp_a_plan_name"], ascending=[False, True])
        ds = food_sort(grp[grp["is_dsnp"]])
        cs = food_sort(grp[grp["snp"].eq("Chronic Condition")])  # C-SNPs: for people with a chronic condition
        counties[fips] = {
            "fips": fips,
            "county": names.get(fips, fips),
            "state": statefips_to_abbr.get(fips[:2], ""),
            "givebackMax": round(float(gb["amount"].max()), 2) if len(gb) else 0,
            "foodMax": round(float(ds["food_monthly"].max()), 2) if ds["food_monthly"].notna().any() else 0,
            "giveback": [plan_record(r, r.partial) for r in gb.itertuples()],
            "dsnp": [plan_record(r, r.partial) for r in ds.itertuples()],
            "csnpFoodMax": round(float(cs["food_monthly"].max()), 2) if cs["food_monthly"].notna().any() else 0,
            "csnp": [plan_record(r, r.partial) for r in cs.itertuples()],
        }
    return counties


def load_zip_index() -> dict[str, list[str]]:
    """Census 2020 ZIP-code-area to county file. Some ZIPs cross county lines, so a ZIP can list 2+ counties."""
    path = RAW / "zcta_county_2020.csv"
    z = pd.read_csv(path, dtype=str, sep=None, engine="python")
    # Accept either the original Census column names or short ones.
    z = z.rename(columns={"GEOID_ZCTA5_20": "zcta", "GEOID_COUNTY_20": "county_fips"})
    z = z.dropna(subset=["zcta", "county_fips"])
    return z.groupby("zcta")["county_fips"].apply(lambda s: sorted(set(s))).to_dict()


# ------------------------------------------------------------------- 5. LOAD
def load(counties: dict[str, dict], year: int) -> None:
    out = OUT_ROOT / str(year)
    (out / "counties").mkdir(parents=True, exist_ok=True)
    for old in (out / "counties").glob("*.json"):
        old.unlink()  # start clean so counties that lost their givebacks disappear
    print(f"5. LOAD     writing JSON to {out.relative_to(REPO)}")

    for fips, rec in counties.items():
        (out / "counties" / f"{fips}.json").write_text(json.dumps(rec, separators=(",", ":")))

    # Names for every county (even ones with no givebacks), so the page can always say where you are.
    xw = load_crosswalk()
    statefips_to_abbr = dict(zip(xw["state_fips"], xw["state"]))
    names = load_county_names()
    all_names = {r.fips: [r.name, statefips_to_abbr.get(r.fips[:2], "")] for r in names.itertuples()}

    summary = {
        "planYear": year,
        "asOf": date.today().isoformat(),
        "source": f"CMS PBP Benefits {year} (cms.gov), Census 2020 ZIP-to-county file",
        # per county: [name, state, highest giveback, # giveback plans, highest D-SNP food card/month, # D-SNPs,
        #              highest C-SNP food card/month, # C-SNPs]
        "counties": {f: [r["county"], r["state"], r["givebackMax"], len(r["giveback"]), r["foodMax"], len(r["dsnp"]),
                         r["csnpFoodMax"], len(r["csnp"])]
                     for f, r in counties.items()},
        "names": all_names,
    }
    (out / "summary.json").write_text(json.dumps(summary, separators=(",", ":")))

    (out / "zips.json").write_text(json.dumps(load_zip_index(), separators=(",", ":")))
    print(f"           {len(counties):,} county files, summary.json, zips.json")


def simplify_map() -> None:
    """Shrink the county shapes file: round coordinates to ~100 m, which is plenty for a state view."""
    target = OUT_ROOT / "counties.geojson"
    gj = json.loads((RAW / "counties.geojson").read_text())

    def rnd(coords):
        if isinstance(coords[0], (int, float)):
            return [round(coords[0], 3), round(coords[1], 3)]
        out = [rnd(c) for c in coords]
        if out and isinstance(out[0][0], (int, float)):  # a ring: drop repeated points
            out = [p for i, p in enumerate(out) if i == 0 or p != out[i - 1]]
        return out

    feats = [{"type": "Feature", "id": f["properties"]["STATE"] + f["properties"]["COUNTY"],
              "properties": {}, "geometry": {"type": f["geometry"]["type"],
                                              "coordinates": rnd(f["geometry"]["coordinates"])}}
             for f in gj["features"]]
    target.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print(f"           counties.geojson {target.stat().st_size / 1e6:.1f} MB")


def states_and_cities() -> None:
    """State outlines for the first (whole country) view, and big-city dots for the state view."""
    gj = json.loads((RAW / "states.geojson").read_text())
    feats = [{"type": "Feature", "id": f["id"], "properties": {"name": f["properties"]["name"]},
              "geometry": f["geometry"]} for f in gj["features"]]
    (OUT_ROOT / "states.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats},
                                                        separators=(",", ":")))
    cities = pd.read_csv(RAW / "cities.csv")
    cities["st"] = cities["State"].map(STATE_NAMES)
    cities = cities.dropna(subset=["st"]).sort_values("Population", ascending=False)
    # The 8 biggest cities in each state (plenty of dots without crowding the map)
    top = cities.groupby("st").head(8)
    rows = [[r.City, r.st, round(r.lat, 3), round(r.lon, 3)] for r in top.itertuples()]
    (OUT_ROOT / "cities.json").write_text(json.dumps(rows, separators=(",", ":")))
    print(f"           states.geojson, cities.json ({len(rows)} cities)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the Part B Giveback Map data.")
    parser.add_argument("--year", type=int, required=True, help="plan year, e.g. 2027")
    args = parser.parse_args()

    data = extract(args.year)
    plans = clean(data)
    joined = join(plans, data)
    counties = aggregate(joined)
    load(counties, args.year)
    simplify_map()
    states_and_cities()
    print("Done.")


if __name__ == "__main__":
    main()
