// Measures how a page was read: for how long, how far down, and how the reader moved.
//
// measure(element, send) starts a view of the page whose content is element, and returns a
// function that ends it. send(data) gets the totals so far each time the page is hidden, which is
// the last moment a phone promises a script, and once at CHECKPOINT in case even that doesn't
// come. The last ones sent are the largest. Nothing records which keys are pressed, or where the
// mouse went. The fields are described in gregology/stat's AGENTS.md, "Engagement".

const CHECKPOINT = 15000; // ms on screen
const ACTIVE_FOR = 30000; // a reader counts as active this long after they last did something
const PAUSE = 300; // a mouse still for this long has paused
const SAMPLE = 50; // ms between the mouse positions compared
const MOST_SENDS = 20; // for each view, however often its tab is switched

const now = () => performance.now();
const round = (value, places) => Number(value.toFixed(places));
const between = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

export function measure(element, send) {
  const counts = { scrolls: 0, wheels: 0, touches: 0, clicks: 0, taps: 0, links: 0, keys: 0 };
  const mouse = { moves: 0, distance: 0, net: 0, pauses: 0, speeds: 0, mean: 0, spread: 0, at: null, from: null };
  const listening = new AbortController();
  let sends = 0, sentAt = -1, visible = 0, shownAt = null, active = 0, activeFrom = null, first = null;
  let scroll = null, screens = null, pointer, measuring, timer;

  const visibleFor = () => visible + (shownAt === null ? 0 : now() - shownAt);

  function show() {
    if (shownAt !== null) return;
    shownAt = now();
    clearTimeout(timer);
    if (!sends) timer = setTimeout(() => report('checkpoint'), Math.max(0, CHECKPOINT - visible));
  }

  function hide() {
    if (shownAt === null) return;
    addActive();
    activeFrom = null;
    endStroke();
    mouse.at = null;
    visible = visibleFor();
    shownAt = null;
    clearTimeout(timer);
    report('hidden');
  }

  // Counts the time since the reader last did something, up to ACTIVE_FOR
  function addActive() {
    if (activeFrom === null) return;
    active += Math.min(now() - activeFrom, ACTIVE_FOR);
    activeFrom = now();
  }

  function act(input) {
    if (shownAt === null) return;
    addActive();
    activeFrom = now();
    if (input && first === null) first = visibleFor();
  }

  // An element that has left the page has no height, and keeps what was measured before
  function measureScroll() {
    const box = element.getBoundingClientRect();
    if (!box.height) return;
    screens = box.height / innerHeight;
    scroll = Math.max(scroll ?? 0, Math.min(100, (innerHeight - box.top) / box.height * 100));
  }

  // The mouse. Its path is cut into strokes at each pause. A person's strokes curve and change
  // speed; a script's are straight and even, or it clicks without moving at all.
  function endStroke() {
    if (mouse.from && mouse.at) mouse.net += between(mouse.from, mouse.at);
    mouse.from = null;
  }

  function moveMouse(event) {
    const last = mouse.at, time = now();
    const here = { x: event.clientX, y: event.clientY, time };
    if (!last) { mouse.at = mouse.from = here; return; }
    // Browsers also report a move when the page moves under a still mouse
    if (here.x === last.x && here.y === last.y) return;
    mouse.moves++;
    act(true);
    const gap = time - last.time;
    if (gap < SAMPLE) return;
    if (gap >= PAUSE) {
      endStroke();
      mouse.pauses++;
      mouse.at = mouse.from = here;
      return;
    }
    const distance = between(last, here), speed = distance / gap;
    mouse.distance += distance;
    // Welford's running mean and variance
    mouse.speeds++;
    const change = speed - mouse.mean;
    mouse.mean += change / mouse.speeds;
    mouse.spread += change * (speed - mouse.mean);
    mouse.at = here;
  }

  function mouseSummary() {
    const net = mouse.net + (mouse.from && mouse.at ? between(mouse.from, mouse.at) : 0);
    return {
      moves: mouse.moves,
      distance: Math.round(mouse.distance),
      pauses: mouse.pauses,
      // 1 is a perfectly straight line
      straightness: mouse.distance ? round(net / mouse.distance, 3) : null,
      // The standard deviation of its speed over the mean. 0 is a perfectly even speed
      speed_variation: mouse.speeds > 1 && mouse.mean ? round(Math.sqrt(mouse.spread / mouse.speeds) / mouse.mean, 3) : null,
    };
  }

  function report(reason) {
    const seen = visibleFor();
    if (sends >= MOST_SENDS || seen === sentAt) return;
    measureScroll();
    addActive();
    sends++;
    sentAt = seen;
    send({
      n: sends,
      reason,
      visible_s: round(seen / 1000, 1),
      active_s: round(active / 1000, 1),
      first_input_s: first === null ? null : round(first / 1000, 1),
      scroll_pct: scroll === null ? null : Math.max(0, Math.round(scroll)),
      // The content's length, in screens. 100% of a short page takes no scrolling
      screens: screens === null ? null : round(screens, 1),
      mouse: mouseSummary(),
      ...counts,
    });
  }

  // Captured, so a script that stops an event doesn't hide it. Passive, so scrolling never waits
  const on = (name, handler) => addEventListener(name, event => { if (event.isTrusted) handler(event); },
    { capture: true, passive: true, signal: listening.signal });
  const count = name => () => { counts[name]++; act(true); };

  on('scroll', event => {
    if (event.target !== document) return;
    counts.scrolls++;
    act(false);
    if (measuring) return;
    measuring = true;
    requestAnimationFrame(() => { measuring = false; measureScroll(); });
  });
  on('wheel', count('wheels'));
  on('pointermove', event => { if (event.pointerType === 'mouse') moveMouse(event); });
  on('pointerdown', event => {
    pointer = event.pointerType;
    if (pointer === 'touch') counts.touches++;
    act(true);
  });
  on('click', event => {
    // Pressing Enter on a link or button is a click with no detail
    if (event.detail) counts[pointer === 'touch' ? 'taps' : 'clicks']++;
    if (event.target.closest?.('a[href]')) counts.links++;
    act(true);
  });
  on('keydown', event => { if (!event.repeat) count('keys')(); });
  on('visibilitychange', () => { if (document.hidden) hide(); else show(); });
  on('pagehide', hide);

  measureScroll();
  if (!document.hidden) show();

  return () => {
    hide();
    listening.abort();
  };
}
