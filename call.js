// Call card: what happens when someone clicks the phone number.
// On a phone, the number dials like normal. On a computer (which can't dial), a small card opens with the
// number in big print, our hours, whether we're open right now, and a short "call me back" form.
// The card closes with the X, a click outside it, or Esc. Used on every page.
(function () {
  const PHONE = "1-855-799-2538";
  // Paste the same form address as LEAD_FORM_ENDPOINT in map.js once you have one (Formspree or similar).
  const CALLBACK_ENDPOINT = "";
  const canDial = window.matchMedia("(pointer: coarse)").matches;

  function openNow() {
    // Hours: Mon-Fri, 9 a.m.-6 p.m. Eastern
    const et = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
    const day = et.getDay(), h = et.getHours();
    return day >= 1 && day <= 5 && h >= 9 && h < 18;
  }

  function build() {
    const d = document.createElement("dialog");
    d.className = "call-card";
    d.setAttribute("aria-labelledby", "call-title");
    d.innerHTML = `
      <button type="button" class="call-card__x" aria-label="Close">&times;</button>
      <div class="call-card__pitch">
      <h2 id="call-title">Speak to a licensed representative</h2>
      <p class="call-card__status"></p>
      <p class="call-card__number"><a href="tel:+18557992538">${PHONE}</a></p>
      <p class="call-card__hours">Mon–Fri, 9 a.m.–6 p.m. ET · No cost, no obligation</p>
      <button type="button" class="btn btn--search call-card__copy">Copy number</button>
      </div>
      <div class="call-card__formcol">
      <p class="call-card__or">Or have us call you:</p>
      <form class="call-card__form" novalidate>
        <div class="call-card__fields">
          <div><label for="cb-name">First name</label><input id="cb-name" name="first_name" autocomplete="given-name" required></div>
          <div><label for="cb-phone">Phone</label><input id="cb-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required></div>
          <div><label for="cb-zip">ZIP</label><input id="cb-zip" name="zip" inputmode="numeric" maxlength="5" autocomplete="postal-code" required></div>
          <div><label for="cb-time">Best time</label><select id="cb-time" name="best_time">
            <option>Anytime</option><option>Morning</option><option>Afternoon</option><option>Evening</option></select></div>
        </div>
        <label class="call-card__consent"><input type="checkbox" name="consent" required>
          <span>I agree that Medicare Navigator and its licensed insurance agents may call or text me at this number
          about Medicare Advantage, Medicare Supplement and Part D plans, including with automated technology.
          Consent isn't required to buy a plan. This is a solicitation for insurance.</span></label>
        <!-- Have your FMO/compliance team review the wording above before launch. -->
        <button class="btn btn--call" type="submit">Call me back</button>
        <p class="call-card__msg" role="status"></p>
      </form>
      </div>`;
    document.body.appendChild(d);
    d.querySelector(".call-card__x").addEventListener("click", () => d.close());
    d.addEventListener("click", (e) => {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    });
    d.querySelector(".call-card__copy").addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(PHONE); e.target.textContent = "Copied!"; }
      catch { e.target.textContent = PHONE; }
    });
    d.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target, msg = d.querySelector(".call-card__msg");
      const phone = f.phone.value.replace(/\D/g, "");
      if (!f.first_name.value.trim() || phone.length < 10 || !/^\d{5}$/.test(f.zip.value) || !f.consent.checked) {
        msg.textContent = "Please fill in your first name, a 10-digit phone number, your ZIP code, and check the box.";
        return;
      }
      if (!CALLBACK_ENDPOINT) { msg.textContent = `Preview only: this form isn't connected yet. Please call ${PHONE}.`; return; }
      msg.textContent = "Sending…";
      try {
        const res = await fetch(CALLBACK_ENDPOINT, { method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ first_name: f.first_name.value.trim(), phone, zip: f.zip.value, best_time: f.best_time.value,
            consent: true, source: "call card: " + location.pathname.split("/").pop() }) });
        if (!res.ok) throw new Error(res.status);
        f.hidden = true;
        d.querySelector(".call-card__or").textContent = "Thanks! A licensed representative will call you soon.";
      } catch { msg.textContent = `Sorry, that didn't go through. Please call ${PHONE}.`; }
    });
    return d;
  }

  let card;
  window.openCallCard = function (reason, title) {
    card = card || build();
    card.querySelector("#call-title").textContent = title || "Speak to a licensed representative";
    const zip = document.querySelector("#zip, #zip-input");
    if (zip && /^\d{5}$/.test(zip.value) && !card.querySelector("#cb-zip").value) card.querySelector("#cb-zip").value = zip.value;
    card.querySelector(".call-card__status").textContent = reason ||
      (openNow() ? "We're open now. Call from any phone:" : "We're closed right now. Leave your number and we'll call you during business hours, or call when we open:");
    card.showModal();
  };

  // Scroll offer (home page only, Jasaun asked): once someone scrolls about halfway down, offer the call card.
  // Only once per visit, never on page load, and it closes with the X, a click outside, or Esc.
  if (document.body.dataset.scrollOffer !== undefined) {
    const onScroll = () => {
      const half = (document.documentElement.scrollHeight - innerHeight) * 0.5;
      if (scrollY < half || sessionStorage.getItem("mn-scroll-offer")) return;
      sessionStorage.setItem("mn-scroll-offer", "1");
      removeEventListener("scroll", onScroll);
      if (!document.querySelector("dialog[open]")) {
        window.openCallCard("A licensed representative can check plans, givebacks and food cards in your ZIP code at no cost.",
          "Want help finding a plan?");
      }
    };
    addEventListener("scroll", onScroll, { passive: true });
  }

  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="tel:"]');
    if (!a || canDial || a.closest("dialog")) return; // phones dial; links inside a card stay as they are
    e.preventDefault();
    window.openCallCard();
  });
})();
