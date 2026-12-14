// Part B Giveback Map
// Loads the small JSON files made by pipeline/build_giveback_data.py and shows them on a map.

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
const BASE = dataBase();
const DATA = `${BASE}data/giveback/`;

// Color steps for the map: more money back = darker red.
const BINS = [
  { min: 150, color: "#0b2545", label: "$150 or more" }, // navy (site palette)
  { min: 100, color: "#0e7c86", label: "$100 to $149" }, // teal
  { min: 50, color: "#5fb3ba", label: "$50 to $99" },
  { min: 0.01, color: "#bfe3e6", label: "Under $50" },
];
const NONE_COLOR = "#eef1f4";

const state = { summary: null, zips: null, layers: {}, map: null };

const $ = (sel) => document.querySelector(sel);
// "Alachua County, FL", "Orleans Parish, LA". Alaska and Virginia cities have no "County" word.
const placeName = (county, st) =>
  st === "LA" ? `${county} Parish, ${st}` : st === "AK" || / city$/i.test(county) ? `${county}, ${st}` : `${county} County, ${st}`;
const money = (n) => "$" + n.toFixed(2);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function colorFor(max) {
  const bin = BINS.find((b) => max >= b.min);
  return bin ? bin.color : NONE_COLOR;
}

async function getJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
}

// ---------- map ----------
function drawLegend() {
  $("#legend").innerHTML =
    "<strong>Highest giveback in the county (per month):</strong> " +
    BINS.map((b) => `<span><span class="sw" style="background:${b.color}"></span>${b.label}</span>`).join("") +
    `<span><span class="sw" style="background:${NONE_COLOR}"></span>None found</span>`;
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
  L.geoJSON(shapes, {
    style: (f) => {
      const c = state.summary.counties[f.id];
      return { fillColor: c ? colorFor(c[2]) : NONE_COLOR, fillOpacity: 0.8, color: "#ffffff", weight: 0.6 };
    },
    onEachFeature: (f, layer) => {
      state.layers[f.id] = layer;
      const c = state.summary.counties[f.id];
      layer.bindTooltip(
        c ? `<strong>${esc(placeName(c[0], c[1]))}</strong><br>Up to ${money(c[2])}/mo · ${c[3]} plan${c[3] === 1 ? "" : "s"}`
          : `<strong>${esc(placeName(...(state.summary.names[f.id] || ["Unknown", ""])))}</strong><br>No giveback plans found`,
        { sticky: true }
      );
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
function planCard(p) {
  const tags = [`<span class="gb-tag">${esc(p.type)}</span>`];
  if (p.snp) tags.push(`<span class="gb-tag warn">Special Needs Plan (${esc(p.snp)}): only for people who qualify</span>`);
  if (p.partial) tags.push(`<span class="gb-tag warn">Covers part of this county</span>`);
  return `<li class="gb-plan">
      <div class="gb-amount">${money(p.amount)}<small>a month back</small></div>
      <div class="gb-plan-name">${esc(p.name)}</div>
      <div class="gb-plan-meta">${esc(p.company)} · Plan ID ${esc(p.id)}</div>
      <div class="gb-tags">${tags.join("")}</div>
    </li>`;
}

async function showCounty(fips, { zoom = true } = {}) {
  const box = $("#results");
  const s = state.summary.counties[fips];
  // Keep the county buttons (if any) and replace only the county details below them.
  let detail = box.querySelector(".gb-detail");
  if (!detail) {
    box.innerHTML = '<div class="gb-detail"></div>';
    detail = box.querySelector(".gb-detail");
  }
  box.querySelectorAll(".gb-county-pick button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.fips === fips));
  if (zoom) focusCounty(fips);

  if (!s) {
    const nm = state.summary.names[fips];
    const where = nm ? placeName(nm[0], nm[1]) : "this county";
    detail.innerHTML = `<div class="gb-summary gb-error">We didn't find any ${PLAN_YEAR} plans with a Part B giveback
      in ${esc(where)}. Other plans may still offer extra benefits. <a href="tel:18557992538">Call 1-855-799-2538</a> to talk about your options.</div>`;
    return;
  }
  detail.innerHTML = `<div class="gb-summary">Loading ${esc(s[0])}, ${esc(s[1])}…</div>`;
  const c = await getJSON(`${DATA}${PLAN_YEAR}/counties/${fips}.json`);
  const n = c.plans.length;
  const first = c.plans.slice(0, SHOW_FIRST).map(planCard).join("");
  detail.innerHTML = `
    <div class="gb-summary">
      In <strong>${esc(placeName(c.county, c.state))}</strong>, <strong>${n}</strong> plan${n === 1 ? "" : "s"}
      filed a Part B giveback for ${PLAN_YEAR}.<br>
      The highest filed amount is <strong class="big">${money(c.max)}</strong> a month.
    </div>
    <ul class="gb-plans">${first}</ul>
    ${n > SHOW_FIRST ? `<button class="btn btn--secondary gb-more" type="button">Show all ${n} plans</button>` : ""}`;
  const more = detail.querySelector(".gb-more");
  if (more) {
    more.addEventListener("click", () => {
      detail.querySelector(".gb-plans").innerHTML = c.plans.map(planCard).join("");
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
  if (counties.length === 1) {
    box.innerHTML = '<div class="gb-detail"></div>';
    showCounty(counties[0]);
    return;
  }
  // ZIP crosses county lines: let the person pick.
  const name = (f) => {
    const s = state.summary.counties[f];
    const nm = state.summary.names[f];
    return nm ? placeName(nm[0], nm[1]) : `County ${f}`;
  };
  box.innerHTML = `
    <div class="gb-summary">ZIP code ${esc(zip)} is in more than one county. Which county do you live in?</div>
    <div class="gb-county-pick">${counties
      .map((f) => `<button type="button" data-fips="${f}" aria-pressed="false">${esc(name(f))}</button>`)
      .join("")}</div>
    <div class="gb-detail"></div>`;
  box.querySelectorAll(".gb-county-pick button").forEach((b) => b.addEventListener("click", () => showCounty(b.dataset.fips)));
  showCounty(counties[0]);
}

// ---------- start ----------
async function start() {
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

  // Let people share a link like map.html?zip=32601
  const shared = new URLSearchParams(location.search).get("zip");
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
