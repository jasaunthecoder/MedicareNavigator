# Part B Giveback Map: data pipeline

This folder turns Medicare's free public plan files into the small data files that power
[`map.html`](../map.html). A senior types a ZIP code and sees which Medicare Advantage plans
in their county give money back on the Part B premium (the "giveback"), and how much. People
who have Medicare **and** Medicaid switch to a second view: Dual Special Needs Plans (D-SNPs)
and how much their food card is.

It's a small **ETL pipeline** (Extract, Transform, Load), the same pattern data engineers use
at work, just on one laptop instead of a cloud warehouse.

## The big picture

```
 CMS plan files (zip)  ─┐
 SSA→FIPS county codes ─┼─►  build_giveback_data.py  ─►  data/giveback/2027/summary.json   (map colors)
 Census ZIP→county     ─┤                                data/giveback/2027/zips.json      (ZIP search)
 County shapes         ─┘                                data/giveback/2027/counties/*.json (plan lists)
                                                         data/giveback/counties.geojson    (map shapes)
```

Think of it like a recipe: raw ingredients go in `pipeline/raw/`, the script cooks them, and the
finished dishes land in `data/giveback/`, where the website picks them up.

## Ingredients (put these in `pipeline/raw/`)

`pipeline/raw/` is ignored by Git because the CMS zip is big. Download these yourself:

| File name to save as | What it is | Where to get it |
|---|---|---|
| `pbp-benefits-2027.zip` | Every Medicare plan's benefits for 2027, from CMS | [CMS Benefits Data](https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data/benefits-data) → "PBP Benefits-2027" (about 23 MB) |
| `ssa_fips_state_county.csv` | Translates CMS county codes (SSA) to map county codes (FIPS) | NBER [SSA to FIPS crosswalk](https://www.nber.org/research/data/ssa-federal-information-processing-series-fips-state-and-county-crosswalk). This build used the 2018 version, copied from [this public repo](https://github.com/StanfordHPDS/medicare_fair_risk_adjustment/blob/main/safe_input/ssa_fips_state_county2018.csv) |
| `zcta_county_2020.csv` | Which county (or counties) each ZIP code area is in | U.S. Census [2020 ZCTA-to-county file](https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt) (save it with this name; the script reads either format). This build used the same Census data packaged in the [zctaCrosswalk](https://github.com/cran/zctaCrosswalk) R package |
| `states.geojson` | State outlines for the first (whole country) view | [PublicaMundi us-states.json](https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json) |
| `cities.csv` | Big cities, for the dots in the state view | [Plotly's top 1,000 US cities](https://raw.githubusercontent.com/plotly/datasets/master/us-cities-top-1k.csv) |
| `counties.geojson` | County outlines for drawing the map | [Plotly's US counties file](https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json) (from the Census) |

## Run it

```bash
pip install pandas
python pipeline/build_giveback_data.py --year 2027
```

- `pip install pandas` installs pandas, the Python library for working with tables (like Excel inside Python).
- `python pipeline/build_giveback_data.py` runs the script.
- `--year 2027` tells it which plan year's zip to read. It takes about 10 seconds.

You should see 5 numbered steps print out, ending with `Done.` If you see a red
`FileNotFoundError`, one of the ingredients is missing or named differently.

## What each step does

1. **Extract.** Opens the CMS zip and reads only the 4 files we need, and only the columns we need.
   `PlanArea.txt` alone is 170 MB with 2.4 million rows (one row per plan per county), so reading
   just 6 of its columns keeps things fast.
   - `pbp_Section_A.txt`: plan name, company, plan type, employer-only flag, special needs flag
   - `pbp_Section_D.txt`: the giveback question `pbp_d_mco_pay_reduct_yn` (1 = yes) and the amount `pbp_d_mco_pay_reduct_amt`
   - `PlanArea.txt`: which counties each plan is sold in
   - `PlanRegionArea.txt`: Regional PPO plans are sold by whole states, not counties
   - `pbp_b13i_b19b_services_vbid_ssbci.txt`: special extra benefits; "Food and Produce" (`pbp_b13i_fd_*`) is the food card
   - `pbp_b16_dental.txt`, `pbp_b17_eye_exams_wear.txt`, `pbp_b18_hearing_exams_aids.txt`: the most each plan pays
     toward dental care, eyewear and hearing aids (for the "Must include" checkboxes)
   - `pbp_mrx.txt`: whether the plan includes Part D drug coverage (`mrx_drug_ben_yn`, 2 = no). Plans
     without it are a common pick for veterans, who get prescriptions from VA or TRICARE
2. **Clean.** Drops employer/union-only plans (regular people can't join those). Keeps plans
   that answered "yes" to the giveback, plus every D-SNP. Works out each plan's food card per
   month. Plans file it two ways: on its own ("Food and Produce: $100 every month"), or inside a
   combined package (Section D `pbp_d_combo_*` columns, like "Healthy Options/OTC Allowance:
   $1,500 every year" that also covers over-the-counter items). We take the biggest one and
   divide by the months it covers, so $1,500 a year becomes about $125 a month.
3. **Join.** Connects each plan to its counties. CMS uses SSA county codes but maps and ZIP files
   use FIPS codes, so we translate with the crosswalk, like matching two spreadsheets with a VLOOKUP.
   If a code isn't in the crosswalk, it falls back to matching by state + county name.
4. **Aggregate.** Groups by county into three lists: C-SNPs (Chronic Condition Special Needs Plans, sorted by food card), plus giveback plans (minus D-SNPs, since people
   with Medicaid usually have their Part B paid by the state) and D-SNPs (sorted by food card).
   It also records the highest amount in each list, which colors the map.
5. **Load.** Writes the JSON files the website reads. One small file per county means the page
   only downloads the county you look at, not the whole country.

## 2027 results (built December 2026)

- 1,413 plans filed a giveback; 1,141 are open to individuals (the rest are employer-only).
- 2,927 counties have at least one giveback plan.
- 1,052 D-SNPs; 2,021 plans of all kinds offer a food card and 1,446 list a dollar amount.
- Filed amounts range from $6.00 to $202.90 a month.

## Refreshing next year

When CMS posts "PBP Benefits-2028" (usually in early October), download it into `pipeline/raw/`,
change `PLAN_YEAR` at the top of `map.js` to 2028, and run:

```bash
python pipeline/build_giveback_data.py --year 2028
```

Keep the 2027 folder and you have what you need for a year-over-year comparison later.

## Known limits (be upfront about these)

- **Food cards need you to qualify.** They are "special supplemental benefits for the chronically
  ill" (SSBCI), so people usually need a qualifying health condition. The file gives one amount
  per plan, not different amounts by Medicaid level.

- **ZIP codes vs. ZIP code areas.** The Census maps "ZIP Code Tabulation Areas", which match
  real ZIP codes almost always but not for every PO box or brand-new ZIP.
- **Partial counties.** Some plans only cover part of a county. We flag them but can't tell
  which part.
- **Amounts are as filed.** CMS files show what plans filed for the year. A plan can't give
  back more than your actual Part B premium, and plans can change mid-year.
- **The SSA crosswalk is from 2018.** Every county with a 2027 giveback plan matched, but
  newer county changes (like Connecticut's 2022 planning regions) aren't in it.
- **Map tiles.** The background map uses free OpenStreetMap tiles. They're fine for a portfolio and
  light traffic; a busy production site should follow OpenStreetMap's tile usage policy or pay for a tile service.
- **"VA or TRICARE" is a view, not a plan type.** CMS has no "veteran plan" flag. The view shows
  every giveback plan and puts plans without drug coverage first, since VA and TRICARE already
  cover prescriptions.
- **No LIS food card data.** The old CMS program (VBID) that let plans give food cards to people
  with Extra Help (LIS) ended after 2025, so the 2027 files have no LIS-based food benefits.
