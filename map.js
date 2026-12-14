// Part B Giveback Map
// Loads the small JSON files made by pipeline/build_giveback_data.py and shows them on a map.
// Two views:
//   "giveback" (Medicare only): plans that pay part of your Part B premium
//   "dsnp" (Medicare + Medicaid): Dual Special Needs Plans and their food card amounts

const PLAN_YEAR = 2027;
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
const NONE_COLOR = "#eef1f4";

const state = { meds: "", shownFit: {}, summary: null, zips: null, layers: {}, map: null, geo: null, mode: "giveback", fips: null, zip: null };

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
function drawLegend() {
  const m = MODES[state.mode];
  $("#legend").innerHTML =
    `<strong>${m.legend}</strong> ` +
    m.bins.map((b) => `<span><span class="sw" style="background:${b.color}"></span>${b.label}</span>`).join("") +
    `<span><span class="sw" style="background:${NONE_COLOR}"></span>None found</span>`;
}

function tooltipFor(fips) {
  const { max, count } = countyValue(fips);
  const m = MODES[state.mode];
  let line;
  if (state.mode === "giveback") {
    line = count ? `Up to ${money(max)}/mo · ${plural(count, m.noun)}` : "No giveback plans found";
  } else {
    line = !count ? "No D-SNPs found" : max ? `${plural(count, m.noun)} · food card up to about ${money(max)}/mo` : `${plural(count, m.noun)} · no food card amount listed`;
  }
  return `<strong>${esc(nameOf(fips))}</strong><br>${line}`;
}

function recolor() {
  if (!state.geo) return;
  state.geo.eachLayer((layer) => {
    const f = layer.feature.id;
    layer.setStyle({ fillColor: colorFor(countyValue(f).max) });
    layer.setTooltipContent(tooltipFor(f));
  });
}

// Wait until the Leaflet library has loaded (some preview tools load scripts out of order).
async function leafletReady() {
  for (let i = 0; i < 100 && typeof window.L === "undefined"; i++) await new Promise((r) => setTimeout(r, 100));
  if (typeof window.L === "undefined") throw new Error("Leaflet did not load");
}

async function drawMap() {
  await leafletReady();
  const map = L.map("map", { scrollWheelZoom: false });
  map.fitBounds([[24.5, -124.8], [49.4, -66.9]]); // the lower 48 states
  state.map = map;
  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 12,
  }).addTo(map);

  const shapes = await getJSON(`${DATA}counties.geojson`);
  state.geo = L.geoJSON(shapes, {
    style: (f) => ({ fillColor: colorFor(countyValue(f.id).max), fillOpacity: 0.8, color: "#ffffff", weight: 0.6 }),
    onEachFeature: (f, layer) => {
      state.layers[f.id] = layer;
      layer.bindTooltip(tooltipFor(f.id), { sticky: true });
      layer.on("click", () => showCounty(f.id, { zoom: false }));
    },
  }).addTo(map);
}

function focusCounty(fips) {
  const layer = state.layers[fips];
  if (!layer || !state.map) return;
  state.map.fitBounds(layer.getBounds(), { maxZoom: 7, padding: [20, 20] });
  layer.setStyle({ weight: 4, color: "#f2b705" }); // yellow outline, the site's accent color
  setTimeout(() => layer.setStyle({ weight: 0.6, color: "#ffffff" }), 4000);
}

// ---------- results ----------
function tagsFor(p) {
  const tags = [`<span class="gb-tag">${esc(p.type)}</span>`];
  if (p.snp && p.snp !== "Dual-Eligible") {
    tags.push(`<span class="gb-tag warn">Special Needs Plan (${esc(p.snp)}): only for people who qualify</span>`);
  }
  if (p.partial) tags.push(`<span class="gb-tag warn">Covers part of this county</span>`);
  return `<div class="gb-tags">${tags.join("")}</div>`;
}

function givebackCard(p) {
  return `<li class="gb-plan">
      <div class="gb-amount">${money(p.amount)}<small>a month back</small></div>
      <div class="gb-plan-name">${esc(p.name)}</div>
      <div class="gb-plan-meta">${esc(p.company)} · Plan ID ${esc(p.id)}</div>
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
      <div class="gb-food-note">${note}</div>
      ${tagsFor(p)}
    </li>`;
}

async function showCounty(fips, { zoom = true } = {}) {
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
  const giveback = state.mode === "giveback";
  if (!state.summary.counties[fips] || !countyValue(fips).count) {
    detail.innerHTML = `<div class="gb-summary gb-error">We didn't find any ${PLAN_YEAR}
      ${giveback ? "plans with a Part B giveback" : "Dual Special Needs Plans"} in ${esc(where)}.
      <a href="tel:18557992538">Call 1-855-799-2538</a> to talk about your options.</div>`;
    return;
  }
  detail.innerHTML = `<div class="gb-summary">Loading ${esc(where)}…</div>`;
  const c = await getJSON(`${DATA}${PLAN_YEAR}/counties/${fips}.json`);
  if (state.fips !== fips) return; // the person already picked another county

  const list = giveback ? c.giveback : c.dsnp;
  const card = giveback ? givebackCard : dsnpCard;
  const n = list.length;
  const headline = giveback
    ? `In <strong>${esc(where)}</strong>, <strong>${n}</strong> plan${n === 1 ? "" : "s"} filed a Part B giveback for ${PLAN_YEAR}.<br>
       The highest filed amount is <strong class="big">${money(c.givebackMax)}</strong> a month.`
    : `In <strong>${esc(where)}</strong>, there ${n === 1 ? "is" : "are"} <strong>${plural(n, ["Dual Special Needs Plan", "Dual Special Needs Plans"])}</strong>
       (for people with Medicare and Medicaid) for ${PLAN_YEAR}.<br>` +
      (c.foodMax
        ? `The biggest food card is about <strong class="big">${money(c.foodMax)}</strong> a month, if you qualify.`
        : "None of them listed a food card amount.");
  detail.innerHTML = `
    <div class="gb-summary">${headline}</div>
    ${giveback ? medsAdvice() : ""}
    <ul class="gb-plans">${list.slice(0, SHOW_FIRST).map(card).join("")}</ul>
    ${n > SHOW_FIRST ? `<button class="btn btn--secondary gb-more" type="button">Show all ${n} plans</button>` : ""}`;
  if (giveback) maybeShowFit(fips, c.givebackMax);
  else maybeShowFood(fips, c.foodMax);
  const more = detail.querySelector(".gb-more");
  if (more) {
    more.addEventListener("click", () => {
      detail.querySelector(".gb-plans").innerHTML = list.map(card).join("");
      more.remove();
    });
  }
}

function searchZip(zip) {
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
    showCounty(counties[0]);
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
  showCounty(counties[0]);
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

function maybeShowFit(fips, max) {
  const dlg = $("#fit-dialog");
  if (state.meds !== "0" || !max || state.shownFit[fips] || !dlg || typeof dlg.showModal !== "function") return;
  state.shownFit[fips] = true;
  $("#fit-title").textContent = "A giveback plan may be a good fit for you";
  // Careful wording: Medicare marketing rules don't allow promising a person a specific amount.
  $("#fit-text").innerHTML = `Plans in <strong>${esc(nameOf(fips))}</strong> filed Part B givebacks of
    <strong>up to ${money(max)} a month</strong> for ${PLAN_YEAR}. That money would go back into your Social Security
    check.`;
  $("#fit-small").textContent = "Free to call. Benefits vary by plan and area. You must live in the plan's service area to join.";
  dlg.showModal();
}

function maybeShowFood(fips, max) {
  const dlg = $("#fit-dialog");
  const key = "food-" + fips;
  if (!max || state.shownFit[key] || !dlg || typeof dlg.showModal !== "function") return;
  state.shownFit[key] = true;
  $("#fit-title").textContent = "Plans near you offer a food card";
  $("#fit-text").innerHTML = `Dual Special Needs Plans in <strong>${esc(nameOf(fips))}</strong> offer food cards of
    <strong>up to about ${money(max)} a month</strong> for groceries and more in ${PLAN_YEAR}.`;
  $("#fit-small").textContent = "Free to call. Benefits vary by plan and area. For people with Medicare and Medicaid " +
    "who meet the plan's rules; food cards are often shared with other items like over-the-counter products.";
  dlg.showModal();
}

function setMode(mode) {
  state.mode = mode;
  $("#meds-row").hidden = mode !== "giveback";
  drawLegend();
  recolor();
  if (state.fips) showCounty(state.fips, { zoom: false });
}

// ---------- start ----------
async function start() {
  const params = new URLSearchParams(location.search);
  if (params.get("medicaid") === "1") {
    state.mode = "dsnp";
    $("#mode-dsnp").checked = true;
    $("#meds-row").hidden = true;
  }
  if (["0", "1", "5", "10"].includes(params.get("meds"))) {
    state.meds = params.get("meds");
    $("#meds").value = state.meds;
  }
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
    searchZip($("#zip-input").value.trim());
  });
  $("#meds").addEventListener("change", (e) => {
    state.meds = e.target.value;
    if (state.fips) showCounty(state.fips, { zoom: false });
  });
  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => setMode(r.value)));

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
