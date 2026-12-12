const header = document.querySelector(".site-header");
const form = document.querySelector("#trial-form");
const done = document.querySelector("#trial-done");
const KEY = "nod-trial";
const STEPS = ["phone", "language", "name", "interests", "pay"];
const INTERESTS = [
  "World",
  "US politics",
  "Swedish politics",
  "Europe",
  "Business",
  "Markets",
  "Personal finance",
  "Bitcoin",
  "Crypto",
  "Startups",
  "Tech",
  "AI",
  "Science",
  "Space",
  "Climate",
  "Energy",
  "Health",
  "Sports",
  "Football",
  "Hockey",
  "Tennis",
  "Basketball",
  "Formula 1",
  "Culture",
  "Film",
  "Music",
  "Books",
  "Food",
  "Travel",
  "Fashion",
  "Gaming",
  "Crime",
  "Defense",
  "Weather",
  "Real estate",
  "Education",
  "Opinion",
  "Africa",
  "Asia",
  "Middle East",
  "Latin America",
];

const chosen = new Set();
let step = 0;

function onScroll() {
  if (!header || !document.body.classList.contains("home")) return;
  header.classList.toggle("is-scrolled", window.scrollY > 12);
}

onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

// Keep navigation physically pressed while its destination is in view.
// A clicked destination stays selected throughout the native smooth scroll.
function initSectionNavigation() {
  const sections = [...document.querySelectorAll("main > section")];
  const links = [...document.querySelectorAll('.nav-links a[href^="#"],  .hero-actions a[href^="#"]')];
  if (!sections.length || !links.length) return;
  let pending = null;
  let settleTimer = 0;
  let frame = 0;

  function select(id) {
    for (const link of links) {
      if (id && link.hash === `#${id}`) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }

  function visibleSection() {
    const top = header?.getBoundingClientRect().bottom || 0;
    const height = window.innerHeight;
    // Use a reading line below the fixed header, not a stale URL hash.
    const line = Math.min(height - 1, Math.max(top + 130, top + (height - top) * 0.30));
    return sections.find(section => {
      const rect = section.getBoundingClientRect();
      return rect.top <= line && rect.bottom > line;
    })?.id || null;
  }

  function update() {
    frame = 0;
    select(pending || visibleSection());
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function settle() {
    clearTimeout(settleTimer);
    settleTimer = 0;
    pending = null;
    schedule();
  }
  function deferSettle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, 220);
  }
  function navigate(id) {
    pending = id;
    select(id);
    deferSettle();
  }

  document.addEventListener("click", event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const id = link.hash.slice(1);
    if (sections.some(section => section.id === id)) navigate(id);
  });
  window.addEventListener("scroll", () => {
    if (pending) deferSettle();
    schedule();
  }, { passive: true });
  window.addEventListener("scrollend", () => { if (pending) settle(); });
  // Deliberate user scrolling takes priority over an earlier navigation click.
  for (const type of ["wheel", "touchmove"]) {
    window.addEventListener(type, () => { if (pending) settle(); }, { passive: true });
  }
  window.addEventListener("keydown", event => {
    if (pending && ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key) && !event.target.matches("input,select,textarea,button")) settle();
  });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("pageshow", schedule);
  window.addEventListener("hashchange", () => {
    const id = location.hash.slice(1);
    if (sections.some(section => section.id === id)) navigate(id);
    else settle();
  });
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(schedule);
    for (const section of sections) observer.observe(section);
  }
  schedule();
}
initSectionNavigation();


function showSuccess(phone, note, moveFocus) {
  if (!form || !done) return;
  form.hidden = true;
  done.hidden = false;
  const number = done.querySelector("[data-phone]");
  if (number) number.textContent = phone;
  const detail = done.querySelector("[data-note]");
  if (detail && note) detail.textContent = note;
  if (!moveFocus) return;
  done.querySelector("h3")?.focus();
}

function trialNote(sms) {
  if (sms?.sent) {
    return "The welcome text is on its way. 30 days free, then $9 a month. Cancel anytime by replying STOP.";
  }
  return "The trial is on. The welcome text sends once the SMS line is connected. 30 days free, then $9 a month.";
}

function clearErrors() {
  form?.querySelectorAll(".error").forEach((node) => {
    node.textContent = "";
  });
  form?.querySelectorAll("[aria-invalid]").forEach((node) => {
    node.removeAttribute("aria-invalid");
  });
}

function showStep(index) {
  step = index;
  form.querySelectorAll("[data-step]").forEach((panel) => {
    panel.hidden = panel.dataset.step !== STEPS[step];
  });
  const kicker = document.querySelector("#step-kicker");
  const back = document.querySelector("#back");
  const next = document.querySelector("#next");
  const labels = ["Mobile number", "Language", "Name", "Interests", "Payment"];
  const titles = ["Where should we text you?", "In your own language.", "Let’s get to know you.", "What matters to you?", "You’re almost there."];
  kicker.hidden = false;
  kicker.textContent = `Step ${step + 1} of ${STEPS.length} · ${labels[step]}`;
  document.querySelector("#step-title").textContent = titles[step];
  document.querySelectorAll(".progress-rail span").forEach((bar, i) => { bar.classList.toggle("current", i === step); bar.classList.toggle("complete", i < step); });
  back.hidden = step === 0;
  next.textContent = step === STEPS.length - 1 ? "Continue to Stripe" : "Continue";
  const panel = form.querySelector(`[data-step="${STEPS[step]}"]`);
  panel?.animate?.([{opacity: .3, transform: 'translateY(4px)'}, {opacity: 1, transform: 'translateY(0)'}], {duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 210});
  clearErrors();
  const field = form.querySelector(`[data-step="${STEPS[step]}"] input, [data-step="${STEPS[step]}"] select`);
  field?.focus();
}

function fail(id, message) {
  const node = document.querySelector(id);
  if (!node) return;
  const input = node.id.endsWith("-error")
    ? document.querySelector(`#${node.id.replace("-error", "")}`)
    : null;
  node.textContent = message;
  input?.setAttribute("aria-invalid", "true");
  (input || node).focus();
}

function phoneOk() {
  const phone = document.querySelector("#phone").value.trim();
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) {
    fail("#phone-error", "Enter a full phone number, including the country code if it is outside the US.");
    return false;
  }
  if (!document.querySelector("#consent").checked) {
    fail("#consent-error", "Agree to the texts to start the trial.");
    return false;
  }
  return true;
}

function languageOk() {
  if (!document.querySelector("#language").value) {
    fail("#language-error", "Choose a language.");
    return false;
  }
  return true;
}

function nameOk() {
  const name = document.querySelector("#name").value.trim();
  if (name.length < 1 || name.length > 40) {
    fail("#name-error", "Enter your name.");
    return false;
  }
  return true;
}

function interestsOk() {
  if (!chosen.size) {
    fail("#interest-error", "Choose at least one interest.");
    return false;
  }
  return true;
}

function renderInterests() {
  const list = document.querySelector("#interest-list");
  const query = document.querySelector("#interest-search").value.trim().toLowerCase();
  const matches = INTERESTS.filter((name) => name.toLowerCase().includes(query));
  list.replaceChildren();
  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "fine";
    empty.textContent = "No interests match that search.";
    list.append(empty);
    return;
  }
  for (const name of matches) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "interest";
    button.setAttribute("aria-pressed", chosen.has(name) ? "true" : "false");
    const box = document.createElement("span");
    box.className = chosen.has(name) ? "box on" : "box";
    box.setAttribute("aria-hidden", "true");
    button.append(box, document.createTextNode(name));
    button.addEventListener("click", () => {
      if (chosen.has(name)) chosen.delete(name);
      else if (chosen.size < 12) chosen.add(name);
      button.setAttribute("aria-pressed", String(chosen.has(name)));
      box.classList.toggle("on", chosen.has(name));
      renderPicked();
    });
    list.append(button);
  }
}

function renderPicked() {
  const picked = document.querySelector("#picked");
  if (!chosen.size) {
    picked.hidden = true;
    picked.textContent = "";
    return;
  }
  picked.hidden = false;
  picked.textContent = `${chosen.size} / 12 selected · ${[...chosen].join(", ")}`;
}

async function startCheckout() {
  const next = document.querySelector("#next");
  next.disabled = true;
  try {
    const response = await fetch("/nod/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: document.querySelector("#phone").value.trim(),
        consent: true,
        name: document.querySelector("#name").value.trim(),
        language: document.querySelector("#language").value,
        interests: [...chosen],
      }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.url) {
      fail("#pay-error", payload.error || "Could not open Stripe.");
      return;
    }
    window.location.assign(payload.url);
  } catch {
    fail("#pay-error", "The trial page can’t be reached. Try again in a moment.");
  } finally {
    next.disabled = false;
  }
}

document.querySelector("#interest-search")?.addEventListener("input", renderInterests);
renderInterests();

document.querySelector("#next")?.addEventListener("click", () => {
  clearErrors();
  if (step === 0 && phoneOk()) showStep(1);
  else if (step === 1 && languageOk()) showStep(2);
  else if (step === 2 && nameOk()) showStep(3);
  else if (step === 3 && interestsOk()) showStep(4);
  else if (step === 4 && phoneOk() && languageOk() && nameOk() && interestsOk()) startCheckout();
});

document.querySelector("#back")?.addEventListener("click", () => {
  if (step > 0) showStep(step - 1);
});

const saved = localStorage.getItem(KEY);
if (saved && form && done) {
  fetch(`/nod/api/trial?phone=${encodeURIComponent(saved)}`)
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      if (payload?.trial?.status === "trial") showSuccess(payload.trial.phone, trialNote(), false);
    })
    .catch(() => {});
}

const params = new URLSearchParams(window.location.search);
const sessionId = params.get("session_id");
if (params.get("checkout") === "success" && sessionId && form) {
  fetch("/nod/api/checkout/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
  })
    .then((response) => response.json().then((payload) => ({ ok: response.ok, payload })))
    .then(({ ok, payload }) => {
      if (!ok || !payload.trial) return;
      localStorage.setItem(KEY, payload.trial.phone);
      showSuccess(payload.trial.phone, trialNote(payload.sms), true);
      history.replaceState({}, "", "/#trial");
    })
    .catch(() => {});
}

document.querySelector("#use-another")?.addEventListener("click", async () => {
  const phone = localStorage.getItem(KEY);
  if (phone) {
    await fetch("/nod/api/trial/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    }).catch(() => {});
  }
  localStorage.removeItem(KEY);
  chosen.clear();
  form.reset();
  renderInterests();
  renderPicked();
  done.hidden = true;
  form.hidden = false;
  showStep(0);
});

// Interactive, explicitly illustrative samples. No live requests or user data.
const sampleCopy = {
  morning: { sports: "City stayed top after a late winner, and the Swedish derby is on Saturday.", bitcoin: "Bitcoin dipped under the week’s high, then steadied.", politics: "In Stockholm, the budget vote holds. The opposition wants a different line on energy.", tech: "Apple pushed the next headset update." },
  evening: { sports: "The derby preparations continue, with the lineups still to be confirmed.", bitcoin: "Bitcoin held near its earlier level as traders looked ahead to the next session.", politics: "The budget debate continued through the afternoon, with energy policy still a sticking point.", tech: "The headset update remains the main tech story on your list." }
};
function initSample() {
  const editionButtons = [...document.querySelectorAll('.demo-edition')];
  const topics = [...document.querySelectorAll('.demo-topic')];
  if (!editionButtons.length) return;
  let edition = 'morning';
  const render = () => {
    const selected = topics.filter(b => b.getAttribute('aria-pressed') === 'true');
    const target = document.querySelector('#edition-briefing');
    const lines = selected.map(b => sampleCopy[edition][b.dataset.topic]);
    target.replaceChildren(...(lines.length ? lines : ['Choose a topic above to preview your briefing.']).map((line, i) => {
      const p = document.createElement('p'); p.textContent = lines.length && i === 0 ? `${edition === 'morning' ? 'Morning' : 'Evening'}. ${line}` : line; return p;
    }));
    document.querySelector('#edition-label').textContent = edition === 'morning' ? 'Morning edition' : 'Evening edition';
    document.querySelector('#edition-time').textContent = edition === 'morning' ? '7:02 AM' : '6:01 PM';
    document.querySelector('#edition-count').textContent = `${selected.length} ${selected.length === 1 ? 'topic' : 'topics'}`;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) target.animate?.([{opacity:.55, transform:'translateY(2px)'},{opacity:1, transform:'none'}], {duration:180});
  };
  editionButtons.forEach(b => b.addEventListener('click', () => { edition = b.dataset.edition; editionButtons.forEach(x => x.setAttribute('aria-pressed', String(x === b))); render(); }));
  topics.forEach(b => b.addEventListener('click', () => { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); render(); }));
}
initSample();
form?.addEventListener('submit', event => { event.preventDefault(); document.querySelector('#next')?.click(); });

// A single, cancellable product demonstration. No network or audio.
(() => {
  const phone = document.querySelector('#hero-phone');
  const card = document.querySelector('#hero-chat-card');
  const line = document.querySelector('#hero-type-line');
  const toggle = document.querySelector('#scene-toggle');
  if (!phone || !card || !line || !toggle) return;
  const status = document.querySelector('#scene-status');
  const progress = document.querySelector('.scene-progress');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const editions = [
    { greeting:'Good morning.', time:'7:02', message:'Your morning briefing is here. The stories that matter to you, without the noise.' },
    { greeting:'Good evening.', time:'18:01', message:'Your evening briefing is here. A little more informed, and ready to switch off.' }
  ];
  let edition = 0, timer, inView = true, paused = reduced.matches, chars = [], railAnimation;
  function later(fn, ms) { timer = setTimeout(fn, ms); }
  function stop() { clearTimeout(timer); railAnimation?.cancel(); phone.classList.remove('is-buzzing','is-changing'); card.classList.remove('is-popping'); }
  function prepare(showAll = false) {
    const e = editions[edition];
    document.querySelector('#scene-number').textContent = `0${edition+1} / 02`;
    document.querySelector('#scene-time').textContent = e.time;
    document.querySelector('#scene-greeting').textContent = e.greeting;
    document.querySelector('#scene-morning').classList.toggle('is-active', edition===0);
    document.querySelector('#scene-evening').classList.toggle('is-active', edition===1);
    phone.classList.toggle('is-evening', edition===1);
    status.textContent = 'Text Message';
    line.replaceChildren(); chars = [];
    for (const [i, word] of e.message.split(' ').entries()) {
      if (i) line.append(' ');
      const w = document.createElement('span'); w.className = 'type-word';
      for (const c of word) { const el = document.createElement('span'); el.className = 'type-char' + (showAll?' shown':''); el.textContent=c; w.append(el); chars.push(el); }
      line.append(w);
    }
  }
  function complete() { stop(); prepare(true); card.classList.add('is-visible','is-expanded','is-complete'); }
  function play() {
    stop(); if (paused || !inView || document.hidden) { complete(); return; }
    card.classList.remove('is-visible','is-expanded','is-complete');
    phone.classList.add('is-changing');
    later(() => {
      prepare(); phone.classList.remove('is-changing');
      if (progress?.animate) railAnimation = progress.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:7100,easing:'linear',fill:'forwards'});
      later(() => {
        card.classList.add('is-visible','is-popping');
        // Same dynamic motion as before, but now on the SMS card while the phone stays still.
        later(() => {
          card.classList.add('is-expanded');
          later(() => {
            card.classList.remove('is-popping');
            let i=0;
            const type = () => {
              if(i) chars[i-1].classList.remove('cursor');
              if(i < chars.length) {
                const c=chars[i++]; c.classList.add('shown','cursor');
                later(type, /[.,]/.test(c.textContent)?105:24+(i%5)*3);
              } else {
                card.classList.add('is-complete');
                later(() => { edition=1-edition; play(); }, 2900);
              }
            }; type();
          }, 360);
        }, 620);
      }, 520);
    }, 340);
  }
  function sync() { toggle.textContent=paused?'▶':'Ⅱ'; toggle.setAttribute('aria-label',paused?'Play animation':'Pause animation'); }
  toggle.hidden=false; sync();
  toggle.addEventListener('click',()=>{paused=!paused; sync(); play();});
  reduced.addEventListener?.('change',e=>{paused=e.matches;sync();play();});
  document.addEventListener('visibilitychange',play);
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry])=>{if(inView!==entry.isIntersecting){inView=entry.isIntersecting;play();}}, {threshold:.1}).observe(phone);
  play();
})();
