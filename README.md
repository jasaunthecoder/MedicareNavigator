# MedicareNavigator

A Medicare help website for people 65+. It started as a hand-coded landing page and grew into a full site with an interactive **Part B Giveback & Food Card Map**, built from real government plan data.

By **Jasaun Knight**: former Medicare agent moving into tech as a developer and entrepreneur, training in data analytics (Per Scholas) and data engineering.

---

## Why I built it

Two reasons:

1. **To move into tech.** I wanted a real project that shows I can build a website, work with messy public data and ship something people can use.
2. **To start a side business.** The site is built to bring in people looking for Medicare help, so it can generate leads for insurance agencies.

I picked the topic from my time selling Medicare, when people asked the same two questions every day:

- *"Can I get money back on my Social Security check?"* (a **Part B giveback**)
- *"Can I get that food card I saw on TV?"* (a **food / flex card**)

No free tool showed which plans offer these in each county. Medicare publishes the data every year, but it comes as a 23 MB zip of raw text files. So the map answers those questions, and the data pipeline behind it became the data engineering part of the project.

## How the project grew (git history)

| Stage | Branch | What it is |
|---|---|---|
| 1. My original | `original-hand-coded` (also the first commit on `main`) | The landing page I hand-coded in HTML and CSS: a hero section and a plan-finder card. |
| 2. Redesign | `redesign/senior-friendly` (PR #1) | Bigger text, clearer buttons, trust strip, 3-step section and a compliance footer. |
| 3. The map + full site | `feature/giveback-map` (PR #2) | The giveback/food card map, data pipeline, 8 article pages, working menu and call card. |

Each stage branches off the one before it, so the history shows the site growing out of the original code.

## What's on the site

- **Home page** (`index.html`): type a ZIP and click **See All Plans** to open the map at that ZIP.
- **Part B Giveback & Food Card Map** (`map.html`):
  - Click a state, then a county or city, to see plans that lower your Part B premium.
  - Filters include Medicaid (shows food card plans), number of prescriptions, chronic conditions, VA/TRICARE, and dental, eyewear and hearing.
- **Articles**: what a Part B giveback is, what a food card is, food card plans (D-SNPs), eligibility, how much you can get back, Medicare Advantage costs, Plan F vs Plan G, and Medigap with Medicaid.
- **Call card** (`call.js`): on a phone, the 1-855 number dials. On a computer, a small card opens with the number, the hours, whether we're open now, and a "call me back" form.

## The data pipeline (the data engineering part)

`pipeline/build_giveback_data.py` follows the **extract → transform → load** pattern:

- **Extract:** reads the CMS *Plan Benefit Package (PBP) 2027* files. These are Medicare's official list of every plan's benefits.
- **Transform:**
  - Finds each plan's giveback amount, food card amount, dental, vision and hearing allowances, and drug coverage.
  - Matches each plan to the counties it serves.
  - Links ZIP codes to counties.
- **Load:** writes small JSON files (one per county) that the map reads in the browser. Because of that, the site needs no server or database.

2027 result: **1,141 giveback plans** in **2,927 of 3,221 counties**.

See [`pipeline/README.md`](pipeline/README.md) for the plain-English steps to rerun it when new plan data comes out each fall.

## Tools used

- **HTML, CSS and JavaScript** for the site, with no framework.
- **Leaflet** with OpenStreetMap tiles for the map.
- **Python** for the data pipeline.
- **Data sources:**
  - CMS PBP Benefits 2027
  - Census ZIP-to-county (ZCTA) file
  - SSA-to-FIPS county code crosswalk

## Run it on your computer

```bash
git clone https://github.com/jasaunthecoder/MedicareNavigator.git
cd MedicareNavigator
python -m http.server 8000
```

- `git clone <link>` downloads a copy of the project from GitHub into a new folder.
- `cd MedicareNavigator` moves you into that folder ("change directory").
- `python -m http.server 8000` starts a tiny web server on your computer.
  - `-m` means "run a module that comes with Python."
  - `http.server` is that module.
  - `8000` is the port number, like a door number on your computer.

Then open `http://localhost:8000` in your browser. You need the server because the map loads its data files, and browsers block that when you just double-click the HTML file.

## Not finished yet

- These menu pages aren't written yet:
  - Giveback Companies
  - What is Medicare
  - Original Medicare
  - Parts A B C D Explained
  - Enrollment Periods
  - Supplement Companies
  - About, Privacy Policy, Terms and Contact
- **Forms:** the call-back and lead forms are preview only. They need a form service link (for example, Formspree) and a Privacy Policy, and the consent wording needs a compliance (FMO) review before going live.
- **Article figures:** some articles still use 2025 numbers and need a fact-check for 2027.
- **Footer:** the agency details are placeholders (`[#]`, `[Agency legal name]`).

## Disclaimer

Medicare Navigator is an independent insurance agency, not connected with or endorsed by the U.S. government or the federal Medicare program. Plan benefits vary by plan and area and change every year.
