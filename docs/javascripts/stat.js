// Tells the visit recorder (gregology/stat) that a page was opened, and how it was read.
import { measure } from './engagement.js';

const HOST = 'sctx.dev';
let stop, last;

function view(arrival, referrer) {
  // Ends the view before, which still sends its own page's address
  stop?.();
  const id = crypto.randomUUID();
  const page = {
    host: location.hostname,
    path: location.pathname,
    query: location.search,
    ref: referrer,
    title: document.title,
  };
  last = location.origin + location.pathname + location.search;
  const send = (type, data) => navigator.sendBeacon(`https://stat.${HOST}/`, JSON.stringify({
    v: 1,
    type,
    id,
    ts: Date.now(),
    ...page,
    data,
  }));
  send('pageview', {
    arrival,
    screen: `${screen.width}x${screen.height}`,
    viewport: `${innerWidth}x${innerHeight}`,
    dpr: devicePixelRatio,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    lang: navigator.language,
    langs: navigator.languages,
    webdriver: navigator.webdriver,
    visibility: document.visibilityState,
  });
  stop = measure(document.querySelector('article') ?? document.createElement('article'),
    (data) => send('engagement', data));
}

function start(arrival) {
  // The theme's navigation.instant swaps the content without loading a page. document$ emits once
  // for the page that was loaded, then again after each swap.
  let loaded = false;
  window.document$.subscribe(() => {
    if (loaded) view('instant', last);
    else view(arrival, document.referrer);
    loaded = true;
  });
}

if (location.hostname === HOST && navigator.sendBeacon) {
  // A page the browser prepared ahead of time counts once the reader opens it, and one it brings
  // back from memory is a new view.
  if (document.prerendering) {
    document.addEventListener('prerenderingchange', () => start('prerender'), { once: true });
  } else {
    start(performance.getEntriesByType('navigation')[0]?.type ?? null);
  }
  addEventListener('pageshow', (event) => { if (event.persisted) view('bfcache', document.referrer); });
}
