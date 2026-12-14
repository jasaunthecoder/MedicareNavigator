// Part B Giveback Map
// Loads the small JSON files made by pipeline/build_giveback_data.py and shows them on a map.
// Two views:
//   "giveback" (Medicare only): plans that pay part of your Part B premium
//   "dsnp" (Medicare + Medicaid): Dual Special Needs Plans and their food card amounts

const PLAN_YEAR = 2027;
// Where the Medicaid lead form sends its answers. Paste a Formspree (or similar) form address here,
// like "https://formspree.io/f/abcdwxyz". Left empty, the form shows a "not connected yet" note.
const LEAD_FORM_ENDPOINT = "";
const SHOW_FIRST = 8; // plans shown before the "Show all" button

// Where the data files live. Normally right next to this page. When the page is opened through
// htmlpreview.github.io (for sharing a preview), read the files straight from GitHub instead.
function dataBase() {
  const m = location.search.match(/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\//);
  if (location.hostname === "htmlpreview.github.io" && m) {
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/`;
  }
  return "";
}
const DATA = `${dataBase()}data/giveback/`;

// Each view: which numbers in summary.json to use, and the map's color steps (darker = more money).
// summary.json county row = [name, state, highest giveback, # giveback plans, highest food card/month, # D-SNPs]
const MODES = {
  giveback: {
    max: 2,
    count: 3,
    legend: "Highest Part B giveback in the county (per month):",
    noun: ["giveback plan", "giveback plans"],
    bins: [
      { min: 150, color: "#0b2545", label: "$150 or more" }, // navy (site palette)
      { min: 100, color: "#0e7c86", label: "$100 to $149" }, // teal
      { min: 50, color: "#5fb3ba", label: "$50 to $99" },
      { min: 0.01, color: "#bfe3e6", label: "Under $50" },
    ],
  },
  csnp: {
    max: 6,
    count: 7,
    legend: "Highest food card from chronic condition plans (about per month):",
    noun: ["chronic condition plan", "chronic condition plans"],
    bins: [
      { min: 300, color: "#0b2545", label: "$300 or more" },
      { min: 150, color: "#0e7c86", label: "$150 to $299" },
      { min: 50, color: "#5fb3ba", label: "$50 to $149" },
      { min: 0.01, color: "#bfe3e6", label: "Under $50" },
    ],
  },
  dsnp: {
    max: 4,
    count: 5,
    legend: "Highest food card in the county (about per month):",
    noun: ["D-SNP", "D-SNPs"],
    bins: [
      { min: 300, color: "#0b2545", label: "$300 or more" },
      { min: 150, color: "#0e7c86", label: "$150 to $299" },
      { min: 50, color: "#5fb3ba", label: "$50 to $149" },
      { min: 0.01, color: "#bfe3e6", label: "Under $50" },
    ],
  },
};
MODES.va = { ...MODES.giveback }; // VA / TRICARE view: same giveback numbers and colors
const NONE_COLOR = "#eef1f4";
// The two views that are about Part B givebacks (the others are about food cards)
const isGiveback = () => state.mode === "giveback" || state.mode === "va";

const state = {
  meds: "", medicaid: false, chronic: false, va: false, need: { dental: false, vision: false, hearing: false }, summary: null, zips: null, layers: {}, map: null, mode: "giveback", fips: null, zip: null,
  states: null, stateLayers: {}, stateFips: null, counties: null, cityDots: null, countyShapes: null, cityList: [], stateAbbr: {},
};

const $ = (sel) => document.querySelector(sel);
// "Alachua County, FL", "Orleans Parish, LA". Alaska and Virginia cities have no "County" word.
const placeName = (county, st) =>
  st === "LA" ? `${county} Parish, ${st}` : st === "AK" || / city$/i.test(county) ? `${county}, ${st}` : `${county} County, ${st}`;
const nameOf = (fips) => {
  const n = state.summary.names[fips];
  return n ? placeName(n[0], n[1]) : "this county";
};
const money = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function countyValue(fips) {
  const c = state.summary.counties[fips];
  const m = MODES[state.mode];
  return c ? { max: c[m.max], count: c[m.count] } : { max: 0, count: 0 };
}

function colorFor(max) {
  const bin = MODES[state.mode].bins.find((b) => max >= b.min);
  return bin ? bin.color : NONE_COLOR;
}

async function getJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
}

// ---------- map ----------
// The map starts as a U.S. map split by STATE. Clicking a state (or searching a ZIP) zooms in and
// shows that state's COUNTIES plus dots for its biggest cities. "Whole U.S." zooms back out.
const US_BOUNDS = [[24.5, -124.8], [49.4, -66.9]]; // the lower 48 states

// Leave room for the floating filter card (computers) so it doesn't hide part of the map
function fitPad() {
  const card = document.querySelector("#zip-form");
  const wide = !window.matchMedia("(max-width: 760px)").matches;
  const left = wide && card && !card.classList.contains("is-collapsed") ? card.offsetWidth + 24 : 20;
  return { paddingTopLeft: [left, 20], paddingBottomRight: [20, 20] };
}

function drawLegend() {
  const m = MODES[state.mode];
  $("#legend").innerHTML =
    `<strong>${m.legend}</strong> ` +
    m.bins.map((b) => `<span><span class="sw" style="background:${b.color}"></span>${b.label}</span>`).join("") +
    `<span><span class="sw" style="background:${NONE_COLOR}"></span>None found</span>` +
    `<span><span class="dot"></span>Major city</span>`;
}

function countyTip(fips) {
  const { max, count } = countyValue(fips);
  const m = MODES[state.mode];
  let line;
  if (isGiveback()) {
    line = count ? `Up to ${money(max)}/mo · ${plural(count, m.noun)}` : "No giveback plans found";
  } else {
    line = !count ? `No ${m.noun[1]} found` : max ? `${plural(count, m.noun)} · food card up to about ${money(max)}/mo` : `${plural(count, m.noun)} · no food card amount listed`;
  }
  return `<strong>${esc(nameOf(fips))}</strong><br>${line}`;
}

// A state's value = the best county in it.
function stateValue(st) {
  let max = 0, counties = 0;
  for (const f in state.summary.counties) {
    if (f.slice(0, 2) !== st) continue;
    const v = countyValue(f);
    if (v.count) counties++;
    if (v.max > max) max = v.max;
  }
  return { max, counties };
}

function stateTip(feature) {
  const { max, counties } = stateValue(feature.id);
  const m = MODES[state.mode];
  const what = isGiveback() ? "giveback" : "food card";
  return `<strong>${esc(feature.properties.name)}</strong><br>` +
    (max ? `Highest ${what}: up to ${isGiveback() ? "" : "about "}${money(max)}/mo<br>` : `No ${what} amounts found<br>`) +
    `${counties} ${counties === 1 ? "county" : "counties"} with ${m.noun[1]} · <em>tap to see counties</em>`;
}

function styleState(f) {
  const selected = f.id === state.stateFips;
  return {
    fillColor: colorFor(stateValue(f.id).max),
    fillOpacity: selected ? 0 : state.stateFips ? 0.35 : 0.8,
    color: "#ffffff",
    weight: 1.5,
  };
}

function recolor() {
  if (state.states) {
    state.states.eachLayer((l) => { l.setStyle(styleState(l.feature)); l.setTooltipContent(stateTip(l.feature)); });
  }
  if (state.counties) {
    state.counties.eachLayer((l) => {
      l.setStyle({ fillColor: colorFor(countyValue(l.feature.id).max) });
      l.setTooltipContent(countyTip(l.feature.id));
    });
  }
}

// Wait until the Leaflet library has loaded (some preview tools load scripts out of order).
async function leafletReady() {
  for (let i = 0; i < 100 && typeof window.L === "undefined"; i++) await new Promise((r) => setTimeout(r, 100));
  if (typeof window.L === "undefined") throw new Error("Leaflet did not load");
}

// Computers: make the map as tall as the screen below the menu bar (at least 400px).
function sizeMap() {
  const el = document.getElementById("map");
  if (window.matchMedia("(max-width: 760px)").matches) { el.style.height = ""; return; }
  // Fill the window below the sticky menu bar, so when you scroll to the map it fits exactly
  const header = document.querySelector(".site-header");
  const menu = header ? header.offsetHeight : 76;
  // ...but never shorter than the filter card, so the card never needs its own scroll bar
  const card = document.getElementById("zip-form");
  const cardNeeds = card ? card.scrollHeight + 24 : 0;
  el.style.height = Math.max(400, cardNeeds, window.innerHeight - menu - 24) + "px";
  if (state.map) state.map.invalidateSize();
}
window.addEventListener("resize", sizeMap);

async function drawMap() {
  sizeMap();
  await leafletReady();
  const map = L.map("map", { minZoom: 3, maxZoom: 11, zoomSnap: 0.5, zoomControl: false });
  L.control.zoom({ position: "topright" }).addTo(map); // the filter card sits top-left
  map.fitBounds(US_BOUNDS, fitPad());
  state.map = map;
  // OpenStreetMap's free tiles: no account or key needed. Credit is required (bottom-right).
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(map);

  // "Whole U.S." button under the + / - buttons
  const Home = L.Control.extend({
    options: { position: "topright" },
    onAdd() {
      const btn = L.DomUtil.create("button", "gb-home");
      btn.type = "button";
      btn.innerHTML = "Whole U.S.";
      btn.title = "Zoom out to the whole country";
      L.DomEvent.disableClickPropagation(btn);
      L.DomEvent.on(btn, "click", showUS);
      return btn;
    },
  });
  map.addControl(new Home());

  const [states, counties, cities] = await Promise.all([
    getJSON(`${DATA}states.geojson`),
    getJSON(`${DATA}counties.geojson`),
    getJSON(`${DATA}cities.json`),
  ]);
  state.countyShapes = counties;
  state.cityList = cities;
  state.stateAbbr = {};
  for (const f of states.features) state.stateAbbr[f.id] = f.properties.name;

  state.states = L.geoJSON(states, {
    style: styleState,
    onEachFeature: (f, layer) => {
      layer.bindTooltip(stateTip(f), { sticky: true });
      layer.on("click", () => showState(f.id));
    },
  }).addTo(map);
  state.stateLayers = {};
  state.states.eachLayer((l) => (state.stateLayers[l.feature.id] = l));
}

function clearStateDetail() {
  if (state.counties) state.map.removeLayer(state.counties);
  if (state.cityDots) state.map.removeLayer(state.cityDots);
  state.counties = null;
  state.cityDots = null;
  state.layers = {};
}

function showUS() {
  if (!state.map) return;
  clearStateDetail();
  state.stateFips = null;
  recolor();
  state.map.fitBounds(US_BOUNDS, fitPad());
}

// Zoom into one state: draw its counties and its biggest cities.
function showState(st, { fit = true } = {}) {
  if (!state.map || !state.countyShapes) return;
  if (state.stateFips !== st) {
    clearStateDetail();
    state.stateFips = st;
    state.counties = L.geoJSON(state.countyShapes, {
      filter: (f) => f.id.slice(0, 2) === st,
      style: (f) => ({ fillColor: colorFor(countyValue(f.id).max), fillOpacity: 0.75, color: "#ffffff", weight: 0.8 }),
      onEachFeature: (f, layer) => {
        state.layers[f.id] = layer;
        layer.bindTooltip(countyTip(f.id), { sticky: true });
        layer.on("click", () => showCounty(f.id, { zoom: false, scroll: true }));
      },
    }).addTo(state.map);
    // City dots (state abbreviation is the 2nd item; match it to this state's name)
    const name = state.stateAbbr[st];
    const abbr = Object.keys(STATE_ABBR).find((k) => STATE_ABBR[k] === name);
    state.cityDots = L.layerGroup(
      state.cityList
        .filter((c) => c[1] === abbr)
        .map((c) =>
          L.circleMarker([c[2], c[3]], { radius: 6, color: "#ffffff", weight: 2, fillColor: "#f2b705", fillOpacity: 1, interactive: false })
            .bindTooltip(esc(c[0]), { permanent: true, direction: "right", className: "gb-city", offset: [6, 0] })
        )
    ).addTo(state.map);
    recolor();
  }
  if (fit) state.map.fitBounds(state.stateLayers[st].getBounds(), fitPad());
}

function focusCounty(fips) {
  if (!state.map) return;
  showState(fips.slice(0, 2), { fit: false });
  const layer = state.layers[fips];
  if (!layer) return;
  state.map.fitBounds(state.stateLayers[fips.slice(0, 2)].getBounds(), fitPad());
  layer.setStyle({ weight: 4, color: "#f2b705" }); // yellow outline, the site's accent color
  layer.bringToFront();
  setTimeout(() => layer.setStyle({ weight: 0.8, color: "#ffffff" }), 5000);
}

// Postal abbreviations, used to match city dots to a state
const STATE_ABBR = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  PR: "Puerto Rico", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
  UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

// ---------- results ----------
function tagsFor(p) {
  const tags = [`<span class="gb-tag">${esc(p.type)}</span>`];
  if (p.snp && p.snp !== "Dual-Eligible" && !(state.mode === "csnp" && p.snp === "Chronic Condition")) {
    tags.push(`<span class="gb-tag warn">Special Needs Plan (${esc(p.snp)}): only for people who qualify</span>`);
  }
  if (p.partial) tags.push(`<span class="gb-tag warn">Covers part of this county</span>`);
  if (state.mode === "va" && p.noRx) {
    tags.push(`<span class="gb-tag good">No drug coverage: built to pair with VA or TRICARE pharmacy</span>`);
  }
  return `<div class="gb-tags">${tags.join("")}</div>`;
}

// Dental, eyewear and hearing aid allowances the plan filed. true = covered, no dollar limit listed.
const EXTRAS = [["dental", "Dental"], ["vision", "Eyewear"], ["hearing", "Hearing aids"]];
function extrasLine(p) {
  const e = p.extras || {};
  const parts = EXTRAS.filter(([k]) => e[k]).map(([k, label]) =>
    `<span class="gb-extra${state.need[k] ? " on" : ""}"><strong>${label}:</strong> ${e[k] === true ? "covered" : "up to " + esc(e[k])}</span>`);
  return parts.length ? `<div class="gb-extras">${parts.join("")}</div>` : "";
}
const hasNeeds = (p) => EXTRAS.every(([k]) => !state.need[k] || (p.extras && p.extras[k]));
const needWords = () => EXTRAS.filter(([k]) => state.need[k]).map(([, l]) => l.toLowerCase());
// Dollar figure in an allowance like "$2,000 a year" (used to sort by it)
const extraDollars = (v) => (typeof v === "string" ? Number((v.match(/\$([\d,.]+)/) || [, "0"])[1].replace(/,/g, "")) : 0);

function givebackCard(p) {
  return `<li class="gb-plan">
      <div class="gb-amount">${money(p.amount)}<small>a month back</small></div>
      <div class="gb-plan-name">${esc(p.name)}</div>
      <div class="gb-plan-meta">${esc(p.company)} · Plan ID ${esc(p.id)}</div>
      ${extrasLine(p)}
      ${tagsFor(p)}
    </li>`;
}

function dsnpCard(p) {
  let amount, note;
  if (p.food && p.food.monthly) {
    const monthlyFiled = /a month$/.test(p.food.filed);
    amount = `${money(p.food.monthly)}<small>a month for food${monthlyFiled ? "" : " (averaged)"}</small>`;
    note = `Food card: ${esc(p.food.filed)}${p.food.combined ? ", shared with other items (like over-the-counter health products)" : ""}. You must qualify.`;
  } else if (p.food) {
    amount = `<span class="gb-amount-text">Food card</span><small>amount not listed</small>`;
    note = "This plan offers a food benefit, but didn't list a dollar amount. Call to ask. You must qualify.";
  } else {
    amount = `<span class="gb-amount-text">No food card</span>`;
    note = "No food card listed for this plan.";
  }
  return `<li class="gb-plan">
      <div class="gb-amount">${amount}</div>
      <div class="gb-plan-name">${esc(p.name)}</div>
      <div class="gb-plan-meta">${esc(p.company)} · Plan ID ${esc(p.id)}</div>
      ${extrasLine(p)}
      <div class="gb-food-note">${note}${p.amount ? ` <strong>Also gives back ${money(p.amount)} a month on your Part B premium.</strong>` : ""}</div>
      ${tagsFor(p)}
    </li>`;
}

// After a click or search, glide down to the plan list so people see their plans right away
function scrollToResults() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("#results").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

async function showCounty(fips, { zoom = true, scroll = false } = {}) {
  state.fips = fips;
  const box = $("#results");
  let detail = box.querySelector(".gb-detail");
  if (!detail) {
    box.innerHTML = '<div class="gb-detail"></div>';
    detail = box.querySelector(".gb-detail");
  }
  box.querySelectorAll(".gb-county-pick button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.fips === fips));
  if (zoom) focusCounty(fips);

  const where = nameOf(fips);
  const giveback = isGiveback();
  const va = state.mode === "va";
  if (!state.summary.counties[fips] || !countyValue(fips).count) {
    detail.innerHTML = `<div class="gb-summary gb-error">We didn't find any ${PLAN_YEAR}
      ${giveback ? "plans with a Part B giveback" : state.mode === "csnp" ? "chronic condition plans" : "Dual Special Needs Plans"} in ${esc(where)}.
      <a href="tel:18557992538">Call 1-855-799-2538</a> to talk about your options.</div>`;
    return;
  }
  detail.innerHTML = `<div class="gb-summary">Loading ${esc(where)}…</div>`;
  const c = await getJSON(`${DATA}${PLAN_YEAR}/counties/${fips}.json`);
  if (state.fips !== fips) return; // the person already picked another county

  const chronic = state.mode === "csnp";
  let list = (giveback ? c.giveback : chronic ? c.csnp : c.dsnp).filter(hasNeeds);
  if (va) {
    // Plans without drug coverage first: VA and TRICARE already cover prescriptions.
    list = [...list.filter((p) => p.noRx), ...list.filter((p) => !p.noRx)];
  } else if (state.need.hearing) {
    // Asked for hearing aids: put the biggest hearing aid allowance first.
    list = [...list].sort((a, b) => extraDollars(b.extras.hearing) - extraDollars(a.extras.hearing));
  }
  const needs = needWords();
  const needNote = needs.length
    ? `<div class="gb-summary gb-needs">Showing only plans that include <strong>${needs.join(" and ")}</strong>.
       Amounts are the most the plan pays toward it, as filed with Medicare.</div>`
    : "";
  const card = giveback ? givebackCard : dsnpCard;
  const foodMax = chronic ? c.csnpFoodMax : c.foodMax;
  if (state.mode === "giveback" && state.givebackPending && state.meds === "0" && c.givebackMax) {
    state.givebackPending = false;
    openLeadForm("giveback", fips, c.givebackMax);
  }
  if (state.mode === "dsnp" && state.leadPending && foodMax) {
    state.leadPending = false;
    openLeadForm("food", fips, foodMax);
  }
  const n = list.length;
  if (!n) {
    detail.innerHTML = `${appliedChips()}${needNote}<div class="gb-summary gb-error">No plans here matched everything you checked.
      Try unchecking one, or <a href="tel:18557992538">call 1-855-799-2538</a> to talk about your options.</div>`;
    return;
  }
  const noRx = list.filter((p) => p.noRx).length;
  const topGiveback = Math.max(0, ...list.map((p) => p.amount || 0));
  const headline = giveback
    ? `In <strong>${esc(where)}</strong>, <strong>${n}</strong> plan${n === 1 ? "" : "s"} filed a Part B giveback for ${PLAN_YEAR}.<br>
       The highest filed amount is <strong class="big">${money(topGiveback)}</strong> a month.` +
      (va ? `<br>${plural(noRx, ["plan has", "plans have"])} no drug coverage, made for people who get prescriptions from VA or TRICARE.` : "")
    : `In <strong>${esc(where)}</strong>, there ${n === 1 ? "is" : "are"} <strong>${plural(n,
        chronic ? ["chronic condition plan", "chronic condition plans"] : ["Dual Special Needs Plan", "Dual Special Needs Plans"])}</strong>
       ${chronic ? "(for people with conditions like diabetes, heart failure or COPD)" : "(for people with Medicare and Medicaid)"} for ${PLAN_YEAR}.<br>` +
      (foodMax
        ? `The biggest food card is about <strong class="big">${money(foodMax)}</strong> a month, if you qualify.`
        : "None of them listed a food card amount.");
  detail.innerHTML = `
    ${appliedChips()}
    ${fitCallout(fips, giveback ? topGiveback : foodMax)}
    <div class="gb-summary">${headline}</div>
    ${va ? vaNote() : giveback ? medsAdvice() : ""}
    ${needNote}
    <ul class="gb-plans">${list.slice(0, SHOW_FIRST).map(card).join("")}</ul>
    ${n > SHOW_FIRST ? `<button class="btn btn--secondary gb-more" type="button">Show all ${n} plans</button>` : ""}`;
  $("#callbar").hidden = false;
  if (scroll) scrollToResults();
  wireChips(detail);
  const more = detail.querySelector(".gb-more");
  if (more) {
    more.addEventListener("click", () => {
      detail.querySelector(".gb-plans").innerHTML = list.map(card).join("");
      more.remove();
    });
  }
}

function searchZip(zip, { scroll = false } = {}) {
  const box = $("#results");
  if (!/^\d{5}$/.test(zip)) {
    box.innerHTML = '<div class="gb-summary gb-error">Please type a 5-number ZIP code, like 32601.</div>';
    return;
  }
  const counties = state.zips[zip];
  if (!counties) {
    box.innerHTML = `<div class="gb-summary gb-error">We couldn't find ZIP code ${esc(zip)}. Please check it, or
      <a href="tel:18557992538">call 1-855-799-2538</a> and we'll look it up for you.</div>`;
    return;
  }
  state.zip = zip;
  if (counties.length === 1) {
    box.innerHTML = '<div class="gb-detail"></div>';
    showCounty(counties[0], { scroll });
    return;
  }
  // ZIP crosses county lines: let the person pick.
  box.innerHTML = `
    <div class="gb-summary">ZIP code ${esc(zip)} is in more than one county. Which county do you live in?</div>
    <div class="gb-county-pick">${counties
      .map((f) => `<button type="button" data-fips="${f}" aria-pressed="false">${esc(nameOf(f))}</button>`)
      .join("")}</div>
    <div class="gb-detail"></div>`;
  box.querySelectorAll(".gb-county-pick button").forEach((b) => b.addEventListener("click", () => showCounty(b.dataset.fips)));
  showCounty(counties[0], { scroll });
}

// ---------- prescriptions ----------
// Giveback plans often trade a bigger Part B refund for higher copays, so they tend to suit people
// who take few prescriptions. This is general guidance, not a recommendation for any one person.
function medsAdvice() {
  const m = state.meds;
  if (m === "") return "";
  if (m === "0" || m === "1") {
    return `<div class="gb-summary gb-advice"><strong>Good sign.</strong> With ${m === "0" ? "no" : "only a few"} prescriptions,
      a giveback plan is often a good fit. Giveback plans can have higher copays, so an agent can check your
      doctors and drugs first. <a href="tel:18557992538">Call 1-855-799-2538</a>.</div>`;
  }
  return `<div class="gb-summary gb-error gb-advice"><strong>Worth a closer look.</strong> Giveback plans often have higher
    copays, and with ${m === "5" ? "5 to 9" : "10 or more"} prescriptions a plan with lower drug costs may save you more
    overall. <a href="tel:18557992538">Call 1-855-799-2538</a> and an agent can compare both for you.</div>`;
}

// Many veterans worry a Medicare Advantage plan will replace their VA or TRICARE. It doesn't.
// Sources: tricare.mil/FAQs/TRICARE-with-Medicare/TRIMed_Advantage, and VA's guidance that veterans 65+ enroll in Medicare.
function vaNote() {
  return `<div class="gb-summary gb-advice gb-va"><strong>You keep your VA or TRICARE benefits.</strong>
    Joining a Medicare Advantage plan doesn't take them away. TRICARE For Life still works as your second payer, and you
    can still get care at the VA. Many veterans pick a plan with a giveback and no drug coverage, because VA or TRICARE
    already covers their prescriptions. Plans have their own doctor networks, so check yours first.
    <a href="tel:18557992538">Speak to a licensed representative now: 1-855-799-2538</a>.</div>`;
}

// "Best fit" callout at the top of the results. It sits in the page (never over it), so the
// person can keep browsing. Careful wording: Medicare marketing rules don't allow promising an amount.
function fitCallout(fips, max) {
  if (!max) return "";
  const where = `<strong>${esc(nameOf(fips))}</strong>`;
  let title, text, small;
  if (isGiveback()) {
    const va = state.mode === "va";
    if (!va && state.meds !== "0" && state.meds !== "1") return ""; // only when a giveback likely fits
    title = va ? "Veterans: you may get money back each month" : "Good fit for a giveback";
    text = `Plans in ${where} filed Part B givebacks of <strong>up to ${money(max)} a month</strong> for ${PLAN_YEAR}.
      That money could go back into your Social Security check.${va ? " You keep your VA or TRICARE benefits." : ""}`;
    small = "Benefits vary by plan and area. You must live in the plan's service area to join.";
  } else {
    const chronic = state.mode === "csnp";
    title = "Plans near you offer a food card";
    text = `${chronic ? "Chronic condition plans" : "Dual Special Needs Plans"} in ${where} offer food cards of
      <strong>up to about ${money(max)} a month</strong> for groceries and more in ${PLAN_YEAR}.`;
    small = "Benefits vary by plan and area. " +
      (chronic ? "For people with a qualifying chronic condition; a licensed representative can check yours. "
               : "For people with Medicare and Medicaid who meet the plan's rules. ") +
      "Food cards are often shared with other items like over-the-counter products.";
  }
  return `<div class="gb-fit" role="note">
      <div class="gb-fit__text"><strong class="gb-fit__title">${title}</strong><p>${text}</p>
        <p class="gb-fit__cta">Speak to a licensed representative now.</p><small>${small}</small></div>
      <a class="btn btn--call" href="tel:+18557992538">Call 1-855-799-2538</a>
    </div>`;
}

// ---------- Medicaid lead form ----------
// Opens after someone picks "Medicaid: Yes" (only once per visit). Never opens just from loading a link.
// kind "food": after "Medicaid: Yes". kind "giveback": after "No prescriptions".
function openLeadForm(kind, fips, max) {
  const dlg = $("#lead-dialog");
  state.leadShown = state.leadShown || {};
  if (state.leadShown[kind] || !dlg || typeof dlg.showModal !== "function" || dlg.open) return;
  state.leadShown[kind] = true;
  state.leadKind = kind;
  const where = `<strong>${esc(nameOf(fips))}</strong>`;
  // Careful wording: "could", "may" and "up to", never a promised amount.
  if (kind === "food") {
    $("#lead-title").textContent = "You could qualify for a food card";
    $("#lead-text").innerHTML = `Plans for people with Medicaid in ${where} offer food cards of
      <strong>up to about ${money(max)} a month</strong> for ${PLAN_YEAR}.`;
    $("#lead-small").textContent = "Benefits vary by plan and area. Food cards are for people who meet the plan's rules and are often shared with other items like over-the-counter products.";
  } else {
    $("#lead-title").textContent = "A giveback plan may be a great fit for you";
    $("#lead-text").innerHTML = `With no prescriptions, you may be a strong candidate. Plans in ${where} filed Part B
      givebacks of <strong>up to ${money(max)} a month</strong> for ${PLAN_YEAR}, money that could go back into your
      Social Security check every month.`;
    $("#lead-small").textContent = "Benefits vary by plan and area. You must keep paying your Part B premium and live in the plan's service area. A giveback can't be more than your Part B premium.";
  }
  if (state.zip) $("#lead-zip").value = state.zip;
  $("#lead-msg").textContent = "";
  dlg.showModal();
}
function wireLeadForm() {
  const dlg = $("#lead-dialog");
  $("#lead-x").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => {
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  $("#lead-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, msg = $("#lead-msg");
    const phone = f.phone.value.replace(/\D/g, "");
    if (!f.first_name.value.trim() || phone.length < 10 || !/^\d{5}$/.test(f.zip.value) || !f.consent.checked) {
      msg.textContent = "Please fill in your first name, a 10-digit phone number, your ZIP code, and check the box.";
      return;
    }
    if (!LEAD_FORM_ENDPOINT) {
      msg.textContent = "Preview only: this form isn't connected yet. Please call 1-855-799-2538.";
      return;
    }
    msg.textContent = "Sending…";
    try {
      const res = await fetch(LEAD_FORM_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ first_name: f.first_name.value.trim(), phone, zip: f.zip.value, consent: true,
          email: f.email.value.trim(), best_time: f.best_time.value,
          source: state.leadKind === "food" ? "map: medicaid food card" : "map: giveback, no prescriptions",
          county: state.fips ? nameOf(state.fips) : "" }),
      });
      if (!res.ok) throw new Error(res.status);
      f.hidden = true;
      $(".gb-lead__or").textContent = "Thanks! A licensed representative will call you soon.";
    } catch {
      msg.textContent = "Sorry, that didn't go through. Please call 1-855-799-2538.";
    }
  });
}

// ---------- filters ----------
const MEDS_WORDS = { 0: "No prescriptions", 1: "1–4 prescriptions", 5: "5–9 prescriptions", 10: "10+ prescriptions" };

// Which view to show, from the filters. Medicaid wins, then chronic condition, then VA/TRICARE.
function deriveMode() {
  return state.medicaid ? "dsnp" : state.chronic ? "csnp" : state.va ? "va" : "giveback";
}

// The filters the person picked, as chips they can tap to remove.
function activeFilters() {
  const f = [];
  if (state.medicaid) f.push(["medicaid", "Medicaid too"]);
  if (state.meds !== "" && !state.medicaid) f.push(["meds", MEDS_WORDS[state.meds]]);
  if (state.chronic && !state.medicaid) f.push(["chronic", "Chronic condition"]);
  if (state.va && !state.medicaid) f.push(["va", "VA or TRICARE"]);
  for (const [k, label] of EXTRAS) if (state.need[k]) f.push([k, label]);
  return f;
}
function appliedChips() {
  const f = activeFilters();
  if (!f.length) return "";
  return `<div class="gb-applied" aria-label="Filters you picked">${f
    .map(([k, label]) => `<button type="button" class="gb-applied__chip" data-key="${k}" aria-label="Remove filter: ${esc(label)}">${esc(label)} <span aria-hidden="true">&times;</span></button>`)
    .join("")}${f.length > 1 ? '<button type="button" class="gb-applied__clear" data-key="all">Clear all</button>' : ""}</div>`;
}
function removeFilter(k) {
  const all = k === "all";
  if (all || k === "medicaid") state.medicaid = false;
  if (all || k === "meds") state.meds = "";
  if (all || k === "chronic") state.chronic = false;
  if (all || k === "va") state.va = false;
  for (const [n] of EXTRAS) if (all || k === n) state.need[n] = false;
  syncInputs();
  applyFilters();
}
function wireChips(root) {
  root.querySelectorAll("[data-key]").forEach((b) => b.addEventListener("click", () => removeFilter(b.dataset.key)));
}
// Make the form match state (after a chip is removed or a shared link is opened)
function syncInputs() {
  $(state.medicaid ? "#medicaid-yes" : "#medicaid-no").checked = true;
  document.querySelectorAll('input[name="meds"]').forEach((r) => (r.checked = r.value === state.meds));
  $("#has-chronic").checked = state.chronic;
  $("#has-va").checked = state.va;
  for (const [k] of EXTRAS) $(`#need-${k}`).checked = state.need[k];
}
function applyFilters() {
  const mode = deriveMode();
  const changed = mode !== state.mode;
  state.mode = mode;
  $("#meds-row").hidden = state.medicaid;
  $("#va-row").hidden = state.medicaid;
  const n = activeFilters().length;
  $("#filters-count").textContent = n ? `(${n})` : "";
  updateMoreCount();
  if (changed) {
    drawLegend();
    recolor();
  }
  if (state.fips) showCounty(state.fips, { zoom: false });
}

// How many of the "more filters" are turned on, shown on the button so nothing checked is hidden
function updateMoreCount() {
  const on = [state.chronic, state.va, ...Object.values(state.need)].filter(Boolean).length;
  $("#more-count").textContent = on ? `${on} on` : "";
}

// Phones: the filters open as a sheet from the bottom of the screen
const isPhone = () => window.matchMedia("(max-width: 760px)").matches;
// Computers: the button folds the filters away so the whole map shows
function toggleFilters() {
  if (isPhone()) return openSheet(true);
  const card = $("#zip-form");
  const collapsed = card.classList.toggle("is-collapsed");
  $("#filters-open").setAttribute("aria-expanded", !collapsed);
  $(".gb-filters-btn__label").textContent = collapsed ? "Show filters" : "Hide filters";
}
function openSheet(open) {
  $("#filter-body").classList.toggle("is-open", open);
  $("#filters-open").setAttribute("aria-expanded", open);
  document.body.classList.toggle("gb-sheet-open", open);
}

// ---------- start ----------
async function start() {
  const params = new URLSearchParams(location.search);
  // Shared links can preset filters: map.html?zip=32601&medicaid=1&chronic=1&va=1&meds=0&need=dental,hearing
  state.medicaid = params.get("medicaid") === "1";
  state.chronic = params.get("chronic") === "1";
  state.va = params.get("va") === "1";
  if (["0", "1", "5", "10"].includes(params.get("meds"))) state.meds = params.get("meds");
  for (const k of (params.get("need") || "").split(",")) if (k in state.need) state.need[k] = true;
  syncInputs();
  state.mode = deriveMode();
  $("#meds-row").hidden = $("#va-row").hidden = state.medicaid;
  $("#filters-count").textContent = activeFilters().length ? `(${activeFilters().length})` : "";
  drawLegend();
  try {
    [state.summary, state.zips] = await Promise.all([
      getJSON(`${DATA}${PLAN_YEAR}/summary.json`),
      getJSON(`${DATA}${PLAN_YEAR}/zips.json`),
    ]);
  } catch (e) {
    $("#results").innerHTML = '<div class="gb-summary gb-error">Sorry, the map data didn\'t load. Please refresh the page or call 1-855-799-2538.</div>';
    console.error(e);
    return;
  }
  const asOf = new Date(state.summary.asOf + "T12:00:00");
  $("#as-of").textContent = asOf.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  document.querySelectorAll(".js-year").forEach((el) => (el.textContent = state.summary.planYear));

  $("#zip-form").addEventListener("submit", (e) => {
    e.preventDefault();
    searchZip($("#zip-input").value.trim(), { scroll: true });
  });
  wireLeadForm();
  // Every filter updates the map and the list right away
  document.querySelectorAll('input[name="medicaid"]').forEach((r) =>
    r.addEventListener("change", () => {
      state.medicaid = r.value === "yes";
      state.leadPending = state.medicaid; // offer the food card form once a county is showing
      applyFilters();
    }));
  document.querySelectorAll('input[name="meds"]').forEach((r) =>
    r.addEventListener("change", () => {
      state.meds = r.value;
      state.givebackPending = r.value === "0"; // offer the giveback form once a county is showing
      applyFilters();
    }));
  $("#has-chronic").addEventListener("change", (e) => { state.chronic = e.target.checked; applyFilters(); });
  $("#has-va").addEventListener("change", (e) => { state.va = e.target.checked; applyFilters(); });
  document.querySelectorAll(".gb-need input").forEach((box) =>
    box.addEventListener("change", () => { state.need[box.value] = box.checked; applyFilters(); }));
  $("#filters-open").addEventListener("click", toggleFilters);
  // Computers: the less-used filters fold under "More filters" so the card fits on the first screen
  $("#more-btn").addEventListener("click", () => {
    const open = $("#more-filters").classList.toggle("is-open");
    $("#more-btn").setAttribute("aria-expanded", open);
    $("#zip-form").classList.toggle("more-open", open);
    sizeMap();
    $(".gb-more-btn__main").textContent = open ? "Hide more filters" : "Show more filters";
  });
  updateMoreCount();
  if (isPhone()) $(".gb-filters-btn__label").textContent = "Filters";
  $("#filters-close").addEventListener("click", () => openSheet(false));
  $("#filters-done").addEventListener("click", () => {
    openSheet(false);
    $("#results").scrollIntoView({ behavior: "smooth" });
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") openSheet(false); });
  // Tapping anywhere outside the sheet closes it too
  document.addEventListener("click", (e) => {
    const body = $("#filter-body");
    if (body.classList.contains("is-open") && !body.contains(e.target) && !$("#filters-open").contains(e.target)) openSheet(false);
  });

  // Let people share a link like map.html?zip=32601 or map.html?zip=32601&medicaid=1
  const shared = params.get("zip");
  try {
    await drawMap();
  } catch (e) {
    console.error(e); // the ZIP search still works without the map
  }
  if (shared) {
    $("#zip-input").value = shared;
    searchZip(shared);
  }
}

start();
