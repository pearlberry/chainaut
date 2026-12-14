/* Chainaut: a chai latte tracker. Static site; data lives in data/lattes.json
   and is saved back to the GitHub repo through the contents API. */
(() => {
  'use strict';

  // ---------- Constants ----------
  const DATA_PATH = 'data/lattes.json';
  const FRIENDS_PATH = 'data/friends.json';
  const DEFAULT_NAME = 'lauren';   // who added everything from before names were tracked
  const LS_KEY = 'chainaut.settings';
  const TEMP = { too_cool: 'Too cool', just_right: 'Just right', too_hot: 'Too hot' };
  const SPICE = { mild: 'Mild', medium: 'Medium', spicy: 'Spicy' };
  const SWEET = { low: 'Low', med: 'Med', high: 'High' };
  const FLAIR = { adds: 'Adds', neutral: 'Neutral', detracts: 'Detracts' };
  const MILKS = ['Whole', '2%', 'Skim', 'Oat', 'Almond', 'Soy', 'Coconut'];
  const BASE_TAGS = ['ube', 'cardamom', 'ginger', 'eggnog', 'pumpkin'];

  // ---------- State ----------
  let data = { places: [] };
  let sha = null;              // sha of data file on GitHub, needed to update it
  let view = 'tried';
  let map = null, markers = null;
  // Each list keeps its own sort: want to try starts newest-added first, tried starts best score first.
  const sorts = { want: { key: 'added', dir: 'desc' }, tried: { key: 'score', dir: 'desc' } };
  const SORTS = [
    { key: 'name', label: 'name', first: 'asc' },
    { key: 'added', label: 'date added', first: 'desc' },
    { key: 'price', label: 'price', first: 'asc', tried: true },
    { key: 'score', label: 'score', first: 'desc', tried: true },
    { key: 'distance', label: 'distance', first: 'asc' },
  ];
  const filters = { show: 'all', q: '', min: 0, seasonal: false, tags: new Set() };
  let settings = loadSettings();
  let origin = (() => { try { return JSON.parse(localStorage.getItem('chainaut.origin')); } catch { return null; } })();

  // ---------- Helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const fmtDate = (s) => s ? new Date(s + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const fmtScore = (n) => (n == null ? '–' : (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''));
  const fmtPrice = (n) => (n == null || n === '' ? '' : '$' + Number(n).toFixed(2));
  const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
  }
  function saveSettings() { localStorage.setItem(LS_KEY, JSON.stringify(settings)); }

  // Guess owner/repo from a github.io URL so the defaults are right on Pages.
  function guessRepo() {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    const repo = location.pathname.split('/').filter(Boolean)[0];
    return { owner: m ? m[1] : 'pearlberry', repo: m && repo ? repo : 'chainaut' };
  }
  const isOwner = () => !!settings.token;            // can edit (owner token or friend login)
  const isAdmin = () => isOwner() && !settings.friend; // signed in with a token: can manage friends
  const myName = () => settings.name || DEFAULT_NAME;
  const byWho = (x) => x.addedBy || DEFAULT_NAME;

  function toast(msg, ms = 2600) {
    const t = $('#toast');
    // An open <dialog> sits above everything else, so the toast has to live inside it to be seen.
    const dlg = $('#modal');
    const host = dlg.open ? dlg : document.body;
    if (t.parentNode !== host) host.appendChild(t);
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }
  function setStatus(msg) { $('#status').textContent = msg; }

  // ---------- Scoring ----------
  // Latte score = flavor stars + flair (+0.5 / 0 / -0.5) - 0.5 if temperature was off.
  function visitScore(v) {
    if (!v.flavor) return null;
    let s = Number(v.flavor);
    if (v.flair?.effect === 'adds') s += 0.5;
    if (v.flair?.effect === 'detracts') s -= 0.5;
    if (v.temperature === 'too_cool' || v.temperature === 'too_hot') s -= 0.5;
    return Math.max(0, s);
  }
  function placeScore(p) {
    const s = (p.visits || []).map(visitScore).filter((x) => x != null);
    return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
  }
  const latestVisit = (p) => [...(p.visits || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];

  // ---------- GitHub storage ----------
  const b64encode = (str) => btoa(unescape(encodeURIComponent(str)));
  const b64decode = (b64) => decodeURIComponent(escape(atob(b64.replace(/\n/g, ''))));

  function apiUrl(path = DATA_PATH) {
    const { owner, repo } = settings;
    return `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  }
  function ghHeaders() {
    return { Authorization: `Bearer ${settings.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  }

  async function loadData() {
    setStatus('Loading…');
    try {
      if (isOwner()) {
        const r = await fetch(apiUrl() + `?ref=${settings.branch || 'main'}&t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
        if (r.status === 404) { data = { places: [] }; sha = null; }
        else if (!r.ok) throw new Error(`GitHub said ${r.status}. Check your token in settings.`);
        else { const j = await r.json(); sha = j.sha; data = JSON.parse(b64decode(j.content)); }
      } else {
        const r = await fetch(DATA_PATH + '?t=' + Date.now(), { cache: 'no-store' });
        data = r.ok ? await r.json() : { places: [] };
      }
      data.places ||= [];
      // Every place gets a date added; older entries fall back to their first visit (or today).
      data.places.forEach((p) => {
        p.visits ||= [];
        if (!p.addedOn) p.addedOn = p.visits.map((v) => v.date).filter(Boolean).sort()[0] || today();
        p.visits.forEach((v) => { if (!v.date) v.date = p.addedOn; });
      });
      setStatus(isOwner() ? `Signed in as ${myName()}` : '');
    } catch (e) {
      console.error(e);
      setStatus('Could not load data: ' + e.message);
      toast(e.message, 5000);
    }
    render();
  }

  // Turn a failed save into something you can act on.
  async function saveErrorText(r) {
    let detail = '';
    try { detail = (await r.json()).message || ''; } catch { /* no body */ }
    if (r.status === 401) return 'GitHub didn’t accept your token (it may have expired). Make a new one and paste it in ⚙︎.';
    if (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0') return 'GitHub’s rate limit was hit. Wait a few minutes and try again.';
    if (r.status === 403 || r.status === 404) {
      return `Your token can read ${settings.owner}/${settings.repo} but isn’t allowed to save to it. ` +
        'Make a new fine-grained token with “Only select repositories” → ' + settings.repo +
        ' and Repository permissions → Contents: Read and write, then paste it in ⚙︎.' +
        (detail ? ` (GitHub: ${detail})` : '');
    }
    return `GitHub said ${r.status} while saving.` + (detail ? ` ${detail}` : '');
  }

  async function persist(message) {
    if (!isOwner()) { toast('Sign in (⚙︎) to save changes.'); return false; }
    setStatus('Saving…');
    const body = {
      message: `${message} (by ${myName()})`,
      content: b64encode(JSON.stringify(data, null, 2) + '\n'),
      branch: settings.branch || 'main',
    };
    if (sha) body.sha = sha;
    try {
      const r = await fetch(apiUrl(), { method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 409 || r.status === 422) {
        throw new Error('The saved data changed somewhere else. Reload the page and try again.');
      }
      if (!r.ok) throw new Error(await saveErrorText(r));
      const j = await r.json();
      sha = j.content.sha;
      setStatus(`Saved · signed in as ${myName()}`);
      toast('Saved ✓');
      return true;
    } catch (e) {
      console.error(e);
      setStatus('Save failed: ' + e.message);
      toast(e.message, Math.max(6000, e.message.length * 60));
      return false;
    }
  }


  // ---------- Friend logins ----------
  // data/friends.json holds one entry per friend Lauren adds: their name, plus the repo token
  // encrypted with their password (PBKDF2 + AES-GCM in the browser). The right name + password
  // unlocks the token, so friends never see or handle a GitHub token. Low security by design.
  const enc = new TextEncoder(), dec = new TextDecoder();
  // Passwords ignore capitals: the site shows everything lowercase, so what you see is what works.
  const normPass = (p) => String(p || '').trim().toLowerCase();
  const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const normName = (n) => String(n || '').trim().toLowerCase();

  async function passwordKey(password, salt) {
    const base = await crypto.subtle.importKey('raw', enc.encode(normPass(password)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function lockToken(name, password, token) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await passwordKey(password, salt);
    const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
    return { name: name.trim(), salt: toB64(salt), iv: toB64(iv), token: toB64(box) };
  }
  async function unlockToken(entry, password) {
    const key = await passwordKey(password, fromB64(entry.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(entry.iv) }, key, fromB64(entry.token));
    return dec.decode(plain);
  }

  function makePassword() {
    const words = ['chai', 'masala', 'cardamom', 'ginger', 'cinnamon', 'clove', 'oat', 'foam', 'steam', 'honey', 'rocket', 'orbit', 'comet', 'nebula', 'lunar', 'nova'];
    const pick = () => words[crypto.getRandomValues(new Uint32Array(1))[0] % words.length];
    return `${pick()}-${pick()}-${10 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90)}`;
  }

  // Public read (for signing in) straight from the site.
  async function fetchFriendsPublic() {
    const r = await fetch(FRIENDS_PATH + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return [];
    return (await r.json()).friends || [];
  }
  // Read + write through GitHub (for managing friends), so changes show up right away.
  let friendsSha = null;
  async function fetchFriendsAdmin() {
    const r = await fetch(apiUrl(FRIENDS_PATH) + `?ref=${settings.branch || 'main'}&t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
    if (r.status === 404) { friendsSha = null; return []; }
    if (!r.ok) throw new Error(`GitHub said ${r.status} loading friends.`);
    const j = await r.json(); friendsSha = j.sha;
    return JSON.parse(b64decode(j.content)).friends || [];
  }
  async function saveFriends(friends, message) {
    const body = {
      message,
      content: b64encode(JSON.stringify({ friends }, null, 2) + '\n'),
      branch: settings.branch || 'main',
    };
    if (friendsSha) body.sha = friendsSha;
    const r = await fetch(apiUrl(FRIENDS_PATH), { method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await saveErrorText(r));
    friendsSha = (await r.json()).content.sha;
  }

  // ---------- Google Maps link parsing ----------
  // Handles long URLs (/maps/place/Name/@lat,lng ... !3dlat!4dlng), ?q=/query= links,
  // and the "Name\nAddress\nhttps://maps.app.goo.gl/..." text Google's share sheet produces.
  function parseMapsInput(text) {
    const out = { name: '', address: '', lat: null, lng: null, mapsUrl: '' };
    text = text.replace(/[\u200B-\u200F\u2060\uFEFF]/g, '');
    text = text.replace(/&amp;/g, '&');
    // Accept links with or without https:// (google.com/maps/..., www.google.com/..., maps.app.goo.gl/...).
    const urlMatch = text.match(/https?:\/\/\S+|(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)\S*/i);
    if (urlMatch) out.mapsUrl = /^https?:/i.test(urlMatch[0]) ? urlMatch[0] : 'https://' + urlMatch[0];
    const before = text.slice(0, urlMatch ? urlMatch.index : text.length).split('\n').map((s) => s.trim()).filter(Boolean);
    if (before.length) { out.name = before[0]; out.address = before.slice(1).join(', '); }

    const url = out.mapsUrl;
    if (url) {
      let u; try { u = new URL(url); } catch { u = null; }
      let d; try { d = decodeURIComponent(url.replace(/\+/g, ' ')); } catch { d = url.replace(/\+/g, ' '); }
      const precise = d.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
      const at = d.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      const ll = precise || at;
      if (ll) { out.lat = +ll[1]; out.lng = +ll[2]; }
      const place = d.match(/\/maps\/place\/([^/@?]+)/);
      if (place) {
        // The name in the link is the most reliable, so it wins over any share text.
        const parts = place[1].split(',').map((s) => s.trim());
        out.name = parts[0];
        if (!out.address && parts.length > 1) out.address = parts.slice(1).join(', ');
      }
      const q = u && (u.searchParams.get('q') || u.searchParams.get('query'));
      if (q) {
        const coord = q.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
        if (coord && out.lat == null) { out.lat = +coord[1]; out.lng = +coord[2]; }
        else if (!coord) {
          const parts = q.split(',').map((s) => s.trim());
          if (!out.name) out.name = parts[0];
          if (!out.address && parts.length > 1) out.address = parts.slice(1).join(', ');
        }
      }
    }
    return out;
  }

  // Free geocoding via OpenStreetMap Nominatim (no key; light use only).
  async function geocode(query, near) {
    let url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=0&q=' + encodeURIComponent(query);
    if (near) {
      const d = 0.15; // about 10 miles around the pin
      url += `&bounded=1&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
    }
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('Search failed');
    return (await r.json()).map((x) => ({ label: x.display_name, lat: +x.lat, lng: +x.lon, name: x.name }));
  }

  // Turn a map pin into a street address (and a place name, if OpenStreetMap knows it).
  async function reverseGeocode(lat, lng) {
    // layer=address asks for the nearest street address rather than a nearby trail or park.
    const base = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lng}`;
    let r = await fetch(base + '&layer=address', { headers: { Accept: 'application/json' } });
    let x = r.ok ? await r.json() : {};
    if (!x.address) {
      r = await fetch(base, { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('Lookup failed');
      x = await r.json();
    }
    const a = x.address || {};
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const city = a.city || a.town || a.village || a.suburb || a.hamlet || '';
    const region = [a.state, a.postcode].filter(Boolean).join(' ');
    const address = [street, city, region].filter(Boolean).join(', ') || x.display_name || '';
    return { name: x.name || '', address };
  }

  // ---------- Filtering & rendering ----------
  function allTags() {
    const set = new Set(BASE_TAGS);
    data.places.forEach((p) => (p.visits || []).forEach((v) => (v.tags || []).forEach((t) => set.add(t.toLowerCase()))));
    return [...set];
  }

  // Split the search box into flavor:xxx tags and plain words.
  // Multi-word tags can be written flavor:"burnt sugar" or flavor:burnt-sugar.
  function parseSearch(raw) {
    const flavors = [];
    const rest = raw.toLowerCase().replace(/\b(?:flavor|tag):(?:"([^"]*)"?|(\S*))/g, (_, quoted, bare) => {
      const t = (quoted ?? bare ?? '').replace(/[-_]/g, ' ').trim();
      if (t) flavors.push(t);
      return ' ';
    });
    return { flavors, text: rest.replace(/\s+/g, ' ').trim() };
  }

  function matches(p) {
    const { flavors, text: q } = parseSearch(filters.q);
    const visits = p.visits || [];
    if (flavors.length) {
      const tags = visits.flatMap((v) => (v.tags || []).map((t) => t.toLowerCase()));
      if (!flavors.every((f) => tags.some((t) => t.includes(f)))) return false;
    }
    if (q) {
      const hay = [p.name, p.address, p.wantNote, ...visits.flatMap((v) => [v.drink, v.notes, ...(v.tags || [])])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    // Score, seasonal and flavor filters apply to tried places (on the list and the map).
    if (view === 'tried' || view === 'god' || (view === 'map' && visits.length)) {
      if (filters.min && (placeScore(p) ?? 0) < filters.min) return false;
      if (filters.seasonal && !visits.some((v) => v.seasonal)) return false;
    }
    return true;
  }

  // Distance in miles between two lat/lng points.
  function miles(a, b) {
    const R = 3958.8, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  const distTo = (p) => (origin && p.lat != null ? miles(origin, p) : null);
  const fmtMiles = (m) => (m < 0.1 ? 'right here' : `${m < 10 ? m.toFixed(1) : Math.round(m)} mi away`);
  const curSort = () => sorts[view === 'want' ? 'want' : 'tried'];
  const sortKey = () => curSort().key;

  const isGod = (p) => (p.visits || []).some((v) => v.godTier);

  function sorted(list) {
    const { key, dir } = curSort();
    const asc = {
      name: (a, b) => a.name.localeCompare(b.name),
      added: (a, b) => (a.addedOn || '').localeCompare(b.addedOn || ''),
      price: (a, b) => (minPrice(a) ?? 1e9) - (minPrice(b) ?? 1e9),
      score: (a, b) => (placeScore(a) ?? -1) - (placeScore(b) ?? -1),
      distance: (a, b) => (distTo(a) ?? 1e9) - (distTo(b) ?? 1e9),
    }[key];
    const sign = dir === 'asc' ? 1 : -1;
    // Places missing the value (no price, no pin) always sink to the bottom.
    const missing = (p) => (key === 'price' && minPrice(p) == null) || (key === 'distance' && distTo(p) == null) || (key === 'score' && placeScore(p) == null);
    const pin = (p) => (view === 'tried' && isGod(p) ? 0 : 1); // god tier always floats to the top
    return [...list].sort((a, b) => (pin(a) - pin(b)) || (missing(a) - missing(b)) || sign * asc(a, b) || a.name.localeCompare(b.name));
  }

  function renderSortBar() {
    const { key, dir } = curSort();
    $('#sort-bar').hidden = view === 'map';
    $('#sort-bar').innerHTML = '<span class="sort-label">sort</span>' + SORTS
      .filter((s) => !(s.tried && view === 'want'))
      .map((s) => `<button type="button" class="sort-opt ${s.key === key ? 'on' : ''}" data-sort="${s.key}" aria-pressed="${s.key === key}">${s.label}${s.key === key ? `<span class="arrow">${dir === 'asc' ? '↑' : '↓'}</span>` : ''}</button>`)
      .join('');
  }

  const minPrice = (p) => { const ps = (p.visits || []).map((v) => v.price).filter((x) => x != null && x !== ''); return ps.length ? Math.min(...ps) : null; };

  function render() {
    const tried = data.places.filter((p) => (p.visits || []).length);
    const want = data.places.filter((p) => !(p.visits || []).length);
    $('#count-tried').textContent = tried.length ? `(${tried.length})` : '';
    $('#count-want').textContent = want.length ? `(${want.length})` : '';
    $$('.owner-only').forEach((el) => (el.hidden = !isOwner()));
    $('#btn-settings').textContent = isOwner() ? `⚙︎ ${myName()}` : '⚙︎ Sign in';

    // filter UI only matters for the tried/map views
    // Score, flavor and seasonal filters only make sense for tried places.
    const triedOnly = view === 'want';
    $('#f-min').hidden = triedOnly;
    $('#f-seasonal-wrap').hidden = triedOnly;
    renderSortBar();
    $('#origin-row').hidden = view === 'map' || sortKey() !== 'distance';
    if (origin && !$('#origin').value) $('#origin').value = origin.label || '';
    $('#origin-hint').textContent = !origin ? 'set a starting point to sort by distance' : origin.current ? '📍 using your current location · nearest first' : '📍 nearest first';

    $('#f-show').hidden = view !== 'map';
    const mapPool = filters.show === 'tried' ? tried : filters.show === 'want' ? want : data.places;
    const gods = tried.filter(isGod);
    $('#count-god').textContent = gods.length ? `(${gods.length})` : '';
    const pool = view === 'want' ? want : view === 'tried' ? tried : view === 'god' ? gods : mapPool;
    const list = sorted(pool.filter(matches));

    $('#list').hidden = view === 'map';
    $('#map').hidden = view !== 'map';
    const empty = $('#empty');
    empty.hidden = list.length > 0 || view === 'map';
    $('#empty-text').innerHTML = data.places.length === 0
      ? (isOwner() ? '<strong>Houston, we have no lattes.</strong><br>Tap “+ Add place” to launch your first mission.' : '<strong>Houston, we have no lattes.</strong><br>Check back after the first mission.')
      : view === 'want' ? '<strong>No destinations charted.</strong><br>Add a place you’re curious about.'
      : view === 'god' && !tried.some(isGod) ? '<strong>The heavens are quiet.</strong><br>Mark a transcendent latte as god tier when you rate it.'
      : view === 'tried' && !tried.length ? '<strong>No lattes tasted yet.</strong><br>Rate one from your want-to-try list.'
      : '<strong>Nothing in this orbit.</strong><br>Try loosening the filters.';

    if (view === 'map') renderMap(list); else renderList(list);
  }

  // Little thermometer in the mascot's style: icy blue, chai-warm, or red-hot.
  function thermo(temp) {
    if (!temp) return '';
    const v = {
      too_cool: { fill: '#7fb6e0', level: 30, label: 'too cool', extra: '<g stroke="#7fb6e0" stroke-width="1.6" stroke-linecap="round"><path d="M29 7v8M25.5 9l7 4M25.5 13l7-4"/></g>' },
      just_right: { fill: '#e0a04e', level: 19, label: 'just right', extra: '<path d="M29.5 8.2c-2.6-1.9-3.5-3.2-3.5-4.4 0-1.1.9-1.8 1.8-1.8.7 0 1.3.4 1.7 1 .4-.6 1-1 1.7-1 .9 0 1.8.7 1.8 1.8 0 1.2-.9 2.5-3.5 4.4z" fill="#f4a3a8"/>' },
      too_hot: { fill: '#e0604f', level: 7, label: 'too hot', extra: '<g fill="none" stroke="#e0604f" stroke-width="1.6" stroke-linecap="round"><path d="M27 15q-2-2.5 0-5t0-5"/><path d="M31.5 15q-2-2.5 0-5t0-5"/></g>' },
    }[temp];
    if (!v) return '';
    return `<span class="thermo" title="${v.label}" role="img" aria-label="temperature: ${v.label}"><svg viewBox="0 0 36 44" aria-hidden="true">
      <rect x="9" y="3" width="10" height="28" rx="5" fill="#fffaf2" stroke="#3b2a1e" stroke-width="2.2"/>
      <rect x="12" y="${v.level}" width="4" height="${32 - v.level}" rx="2" fill="${v.fill}"/>
      <circle cx="14" cy="35" r="7" fill="${v.fill}" stroke="#3b2a1e" stroke-width="2.2"/>
      <rect x="12" y="27" width="4" height="6" fill="${v.fill}"/>
      <circle cx="12" cy="33.5" r="1.6" fill="#fff" opacity=".7"/>
      <path d="M19 10h3M19 16h3M19 22h3" stroke="#3b2a1e" stroke-width="1.6" stroke-linecap="round"/>
      ${v.extra}
    </svg></span>`;
  }

  // Temperature, sweetness and spice as pills of three little icons; the lit ones show the level.
  const LEVEL_ICONS = {
    temperature: (c) => `<svg viewBox="0 0 26 12" aria-hidden="true"><rect x="7" y="3" width="17" height="6" rx="3" fill="#fffaf2" stroke="#3b2a1e" stroke-width="1.4"/><rect x="8" y="4.8" width="${c.len}" height="2.4" rx="1.2" fill="${c.fill}"/><circle cx="6" cy="6" r="4.3" fill="${c.fill}" stroke="#3b2a1e" stroke-width="1.4"/><circle cx="4.9" cy="4.9" r="1" fill="#fff" opacity=".7"/></svg>`,
    sweetness: (c) => `<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2" y="2" width="10" height="10" rx="2.4" fill="${c.fill}" stroke="#3b2a1e" stroke-width="1.4"/><path d="M4.6 4.8h2.6" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity=".8"/></svg>`,
    spice: (c) => `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.4 5.2c1.4-1.2 3.4-.9 4.6.6 1.7 2.1 2.6 4.6 4.6 6.9-3.7-.1-7.1-1.7-9-4.4-.8-1.1-.9-2.3-.2-3.1z" fill="${c.fill}" stroke="#3b2a1e" stroke-width="1.3" stroke-linejoin="round"/><path d="M4 4.9c-.2-1.4.4-2.6 1.8-3.3" fill="none" stroke="#4f7a3a" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  };
  const LEVELS = {
    temperature: { label: 'temperature', names: TEMP, order: ['too_cool', 'just_right', 'too_hot'],
      color: { too_cool: { fill: '#7fb6e0', len: 4 }, just_right: { fill: '#e0a04e', len: 9 }, too_hot: { fill: '#e0604f', len: 15 } } },
    sweetness: { label: 'sweetness', names: SWEET, order: ['low', 'med', 'high'] },
    spice: { label: 'spice', names: SPICE, order: ['mild', 'medium', 'spicy'] },
  };
  function levelPill(kind, value) {
    const k = LEVELS[kind];
    const n = k.order.indexOf(value) + 1;
    if (!n) return '';
    // Temperature has its own colors; sweetness and spice go green, yellow, red as the level rises.
    const c = k.color ? k.color[value] : { fill: ['#7fb069', '#f2c14e', '#e0604f'][n - 1] };
    const text = `${k.label}: ${k.names[value].toLowerCase()}`;
    const icons = k.order.map((_, i) => `<i class="${i < n ? 'on' : 'off'}">${LEVEL_ICONS[kind](c)}</i>`).join('');
    return `<span class="level-pill ${kind} ${k.color ? value : 'lvl-' + n}" title="${text}" role="img" aria-label="${text}">${icons}</span>`;
  }
  function levelPills(v) {
    return ['temperature', 'sweetness', 'spice'].map((k) => levelPill(k, v[k])).join('');
  }

  function visitBadges(v, { levels = true } = {}) {
    const b = [];
    if (levels && v.spice) b.push(`<span class="badge">Spice: ${SPICE[v.spice]}</span>`);
    if (levels && v.sweetness) b.push(`<span class="badge">Sweet: ${SWEET[v.sweetness]}</span>`);
    if (v.flair?.effect && v.flair.effect !== 'neutral') b.push(`<span class="badge ${v.flair.effect === 'adds' ? 'good' : 'bad'}">Flair ${v.flair.effect === 'adds' ? '+' : '−'}${v.flair.note ? ': ' + esc(v.flair.note) : ''}</span>`);
    if (v.godTier) b.push('<span class="badge god-badge">✦ god tier</span>');
    if (v.seasonal) b.push('<span class="badge seasonal">Seasonal</span>');
    (v.tags || []).forEach((t) => b.push(`<span class="badge">${esc(titleCase(t))}</span>`));
    return b.join('');
  }

  // A top-down cup of chai for each place: the tint and latte art vary by place, so cards are easy to tell apart.
  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
  function initials(name) {
    const skip = new Set(['the', 'a', 'an', 'of', 'and', '&', 'at', 'cafe', 'café']);
    let words = String(name).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const kept = words.filter((w) => !skip.has(w));
    if (kept.length) words = kept.length >= 1 ? (words.length <= 4 ? words.filter((w) => !['the', 'a', 'an', 'of', 'and', 'at'].includes(w)) : kept) : words;
    const letters = words.slice(0, 3).map((w) => w[0]).join('');
    return letters.length === 1 ? String(name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toLowerCase() : letters;
  }
  function chaiTop(p) {
    if (p.photo) return `<div class="cup photo" style="background-image:url('${esc(p.photo)}')"></div>`;
    const h = hash(p.id || p.name);
    const tea = ['#c98a4b', '#b97a3f', '#d49a5e', '#a86b36', '#c4844f'][h % 5];
    const band = ['#b5651d', '#c9a6e8', '#f2b45a', '#8fb38a', '#f4a3a8'][(h >> 3) % 5];
    const ini = esc(initials(p.name));
    const size = ini.length >= 3 ? 11 : 13.5;
    return `<svg class="cup" viewBox="0 0 60 52" aria-hidden="true">
      <path d="M46 20h5.5a5 5 0 0 1 0 12H46" fill="#fffaf2" stroke="#3b2a1e" stroke-width="2.6" stroke-linejoin="round"/>
      <circle cx="26" cy="26" r="23" fill="#fffaf2" stroke="#3b2a1e" stroke-width="2.6"/>
      <circle cx="26" cy="26" r="19.5" fill="none" stroke="${band}" stroke-width="3"/>
      <circle cx="26" cy="26" r="16" fill="${tea}" stroke="#3b2a1e" stroke-width="1.6"/>
      <ellipse cx="21" cy="20" rx="6" ry="2.4" fill="#e3b07a" opacity=".7" transform="rotate(-25 21 20)"/>
      <text x="26" y="26" dy=".36em" text-anchor="middle" font-family="Fredoka, Nunito, sans-serif" font-weight="700" font-size="${size}" fill="#fffaf2">${ini}</text>
    </svg>`;
  }

  function renderList(list) {
    $('#list').innerHTML = list.map((p) => {
      const v = latestVisit(p);
      const n = (p.visits || []).length;
      const score = placeScore(p);
      const god = isGod(p);
      return `<article class="card${god ? ' god' : ''}" data-id="${esc(p.id)}">
        ${god ? '<span class="god-stars" aria-hidden="true"></span>' : ''}
        <div class="cup-wrap">${chaiTop(p)}${god ? '<span class="orbit" aria-hidden="true"><i></i></span>' : ''}</div>
        <div class="card-body">
        <div class="card-side">
          ${god ? '<span class="god-pill">✦ god tier</span>' : ''}
          ${n ? `<span class="score">${fmtScore(score)}<small> / 4.5</small></span>` : '<span class="pill-want">to explore</span>'}
        </div>
        <h3>${esc(p.name)}</h3>
        ${p.address ? `<div class="addr">${esc(p.address)}</div>` : ''}
        ${v ? `<div class="meta">${esc(v.drink || 'Chai latte')}${v.price ? ' · ' + fmtPrice(v.price) : ''}${v.milk ? ' · ' + esc(v.milk) + ' milk' : ''}</div>
              <div class="dates">${distTo(p) != null && sortKey() === 'distance' ? fmtMiles(distTo(p)) + ' · ' : ''}visited ${fmtDate(v.date)}${n > 1 ? ` · ${n} visits` : ''} · added ${fmtDate(p.addedOn)} by ${esc(byWho(p))}</div>
              <div class="card-foot"><div class="badges">${visitBadges(v, { levels: false })}</div>${levelPills(v) ? `<div class="levels">${levelPills(v)}</div>` : ''}</div>`
            : `${p.wantNote ? `<div class="meta">${esc(p.wantNote)}</div>` : ''}<div class="dates">${distTo(p) != null && sortKey() === 'distance' ? fmtMiles(distTo(p)) + ' · ' : ''}added ${fmtDate(p.addedOn)} by ${esc(byWho(p))}</div>`}
        </div>
      </article>`;
    }).join('');
  }

  function renderMap(list) {
    if (!window.L) { $('#map').textContent = 'Map could not load.'; return; }
    if (!map) {
      map = L.map('map');
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      markers = L.layerGroup().addTo(map);
      const legend = L.control({ position: 'bottomleft' });
      legend.onAdd = () => {
        const d = L.DomUtil.create('div', 'map-legend');
        d.innerHTML = '<span><i style="background:#b5651d"></i>tried</span><span><i class="want"></i>want to try</span>';
        return d;
      };
      legend.addTo(map);
      map.setView([41.8781, -87.6298], 11);
    }
    setTimeout(() => map.invalidateSize(), 50);
    markers.clearLayers();
    const pts = [];
    list.filter((p) => p.lat != null && p.lng != null).forEach((p) => {
      const tried = (p.visits || []).length > 0;
      const god = isGod(p);
      const icon = L.divIcon({
        className: '',
        html: tried
          ? god ? '<div style="width:30px;height:30px;border-radius:50%;background:#f2b45a;border:3px solid #3b2a1e;color:#fffaf2;font-size:15px;line-height:24px;text-align:center;box-shadow:0 0 0 4px rgba(201,166,232,.6),0 0 14px #f2b45a">✦</div>'
          : '<div style="width:26px;height:26px;border-radius:50%;background:#b5651d;border:3px solid #3b2a1e;color:#f2b45a;font-size:13px;line-height:20px;text-align:center;box-shadow:0 2px 0 rgba(59,42,30,.35)">✦</div>'
          : '<div style="width:22px;height:22px;border-radius:50%;background:#efe6f8;border:3px dashed #8f6fb3;box-shadow:0 2px 0 rgba(59,42,30,.25)"></div>',
        iconSize: tried ? [26, 26] : [22, 22], iconAnchor: tried ? [13, 13] : [11, 11], popupAnchor: [0, -12],
      });
      const m = L.marker([p.lat, p.lng], { icon }).addTo(markers);
      m.bindPopup(`<strong>${esc(p.name)}</strong><br>${tried ? 'Score ' + fmtScore(placeScore(p)) + ' / 4.5' : 'Want to try'}<br><span class="popup-link" data-open="${esc(p.id)}">Details</span>`);
      pts.push([p.lat, p.lng]);
    });
    if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
  }

  // ---------- Modal ----------
  const modal = $('#modal');
  function openModal(html, onMount) {
    $('#modal-body').innerHTML = html;
    if (!modal.open) modal.showModal();
    $('.modal-inner').scrollTop = 0;
    onMount && onMount($('#modal-body'));
  }
  const closeModal = () => modal.close();
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close]')) closeModal();
  });

  // Segmented control helper
  function seg(name, options, value) {
    return `<div class="seg" data-seg="${name}">${Object.entries(options).map(([k, label]) =>
      `<button type="button" data-val="${k}" class="${value === k ? 'on' : ''}">${label}</button>`).join('')}</div>`;
  }
  function wireSegs(root, onChange) {
    $$('.seg', root).forEach((s) => s.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const was = b.classList.contains('on');
      $$('button', s).forEach((x) => x.classList.remove('on'));
      if (!was) b.classList.add('on');
      onChange && onChange();
    }));
  }
  const segVal = (root, name) => $(`[data-seg="${name}"] .on`, root)?.dataset.val || null;

  // ---------- Place detail ----------
  function showPlace(id) {
    const p = data.places.find((x) => x.id === id);
    if (!p) return;
    const visits = [...(p.visits || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    openModal(`
      <h2>${esc(p.name)}${isGod(p) ? ' <span class="god-pill">✦ god tier</span>' : ''}</h2>
      <p class="sub">${esc(p.address || '')}${p.mapsUrl ? ` · <a href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">Open in Google Maps</a>` : ''}</p>
      ${visits.length ? `<div class="score-preview"><span>Average latte score across ${visits.length} visit${visits.length > 1 ? 's' : ''}</span><strong>${fmtScore(placeScore(p))}</strong></div>` : `<p class="hint">On the want-to-try list${p.wantNote ? ': ' + esc(p.wantNote) : '.'}</p>`}
      <p class="hint">added ${fmtDate(p.addedOn)} by ${esc(byWho(p))}</p>
      <div class="visits">${visits.map((v) => `
        <div class="visit">
          <div class="visit-head"><h4>${esc(v.drink || 'Chai latte')}</h4><span class="visit-side"><span class="score">${fmtScore(visitScore(v))}</span>${thermo(v.temperature)}</span></div>
          <div class="breakdown">${esc(byWho(v))} visited ${fmtDate(v.date)}${v.price ? ' · ' + fmtPrice(v.price) : ''}${v.milk ? ' · ' + esc(v.milk) + ' milk' : ''} · ${'★'.repeat(v.flavor || 0)}${'☆'.repeat(4 - (v.flavor || 0))} flavor</div>
          <div class="badges">${visitBadges(v)}</div>
          ${v.notes ? `<div class="notes">${esc(v.notes)}</div>` : ''}
          ${isOwner() ? `<div class="actions"><button class="btn small" data-edit-visit="${esc(v.id)}">Edit</button><button class="btn small danger" data-del-visit="${esc(v.id)}">Delete</button></div>` : ''}
        </div>`).join('')}
      </div>
      ${isOwner() ? `<div class="actions" style="margin-top:14px">
        <button class="btn small danger" id="del-place">Delete place</button>
        <button class="btn small" id="edit-place">Edit place</button>
        <button class="btn primary" id="rate">Rate a latte</button>
      </div>` : ''}
    `, (root) => {
      $('#rate', root)?.addEventListener('click', () => showVisitForm(p));
      $('#edit-place', root)?.addEventListener('click', () => showPlaceForm(p));
      $('#del-place', root)?.addEventListener('click', async () => {
        if (!confirmInline(root, `Delete ${p.name} and all its ratings?`)) return;
        data.places = data.places.filter((x) => x !== p);
        if (await persist(`Delete ${p.name}`)) { closeModal(); render(); }
      });
      $$('[data-edit-visit]', root).forEach((b) => b.addEventListener('click', () =>
        showVisitForm(p, p.visits.find((v) => v.id === b.dataset.editVisit))));
      $$('[data-del-visit]', root).forEach((b) => b.addEventListener('click', async () => {
        if (!confirmInline(b, 'Delete this rating?')) return;
        p.visits = p.visits.filter((v) => v.id !== b.dataset.delVisit);
        if (await persist(`Delete a rating at ${p.name}`)) { render(); showPlace(p.id); }
      }));
    });
  }

  // Two-tap confirm without browser dialogs: first tap arms, second tap confirms.
  function confirmInline(el, msg) {
    const btn = el.closest ? (el.tagName === 'BUTTON' ? el : $('#del-place', el)) : el;
    if (btn.dataset.armed) return true;
    btn.dataset.armed = '1';
    const old = btn.textContent;
    btn.textContent = 'Tap again to confirm';
    toast(msg);
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 4000);
    return false;
  }

  // ---------- Add / edit place ----------
  function showPlaceForm(existing) {
    const p = existing ? { ...existing } : { name: '', address: '', lat: null, lng: null, mapsUrl: '', wantNote: '' };
    openModal(`
      <h2>${existing ? 'Edit place' : 'Add a place'}</h2>
      <p class="sub">${existing ? '' : 'Paste a Google Maps share link (or the whole share text), or search by name.'}</p>
      <div class="form">
        ${existing ? '' : `<div class="field">
          <label for="paste">Google Maps link</label>
          <textarea id="paste" rows="3" placeholder="https://maps.app.goo.gl/… or https://www.google.com/maps/place/…"></textarea>
          <p class="hint" id="paste-hint"></p>
        </div>`}
        <div class="field">
          <label for="pname">Name</label>
          <input type="text" id="pname" value="${esc(p.name)}" autocomplete="off">
        </div>
        <div class="field">
          <label for="paddr">Address</label>
          <input type="text" id="paddr" value="${esc(p.address)}" autocomplete="off">
        </div>
        <div class="field">
          <div class="actions" style="justify-content:flex-start;align-items:center"><button type="button" class="btn small" id="find">Find on map</button><button type="button" class="btn small ghost" id="clear-loc" ${p.lat != null ? '' : 'hidden'}>Clear pin</button><span class="hint" id="loc">${p.lat != null ? `📍 ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : 'No map pin yet'}</span></div>
          <div class="results" id="results"></div>
        </div>
        <div class="field">
          <label for="pwant">Why I want to try it (optional)</label>
          <input type="text" id="pwant" value="${esc(p.wantNote || '')}" autocomplete="off">
        </div>
        <div class="actions">
          <button class="btn" data-close>Cancel</button>
          ${existing ? '' : '<button class="btn" id="save-rate">Save &amp; rate now</button>'}
          <button class="btn primary" id="save-place">${existing ? 'Save' : 'Save to want-to-try'}</button>
        </div>
      </div>
    `, (root) => {
      const setLoc = (lat, lng) => {
        p.lat = lat; p.lng = lng;
        $('#loc', root).textContent = lat != null ? `📍 ${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'No map pin yet';
        $('#clear-loc', root).hidden = lat == null;
      };
      $('#clear-loc', root).addEventListener('click', () => { setLoc(null, null); $('#results', root).innerHTML = ''; });
      const paste = $('#paste', root);
      if (paste) {
        let lookup = 0;
        let lastLink = '';
        paste.addEventListener('input', () => {
          const r = parseMapsInput(paste.value);
          const hint = $('#paste-hint', root);
          const linkKey = r.mapsUrl || paste.value.trim();
          if (linkKey === lastLink) return;
          // A different link: start fresh so nothing from the last place lingers.
          lastLink = linkKey;
          lookup++;
          p.mapsUrl = r.mapsUrl;
          $('#pname', root).value = r.name || '';
          $('#paddr', root).value = r.address || '';
          $('#results', root).innerHTML = '';
          setLoc(r.lat, r.lng);
          if (!paste.value.trim()) { hint.textContent = ''; return; }
          if (r.lat != null) {
            hint.textContent = r.name ? 'Got the name and location from the link ✓' : 'Got the location from the link ✓';
            if (!r.address) {
              const mine = ++lookup;
              hint.textContent += ' Looking up the address…';
              reverseGeocode(r.lat, r.lng).then((g) => {
                if (mine !== lookup) return;
                if (!$('#paddr', root).value) $('#paddr', root).value = g.address;  // unless typed meanwhile
                if (!$('#pname', root).value && g.name) $('#pname', root).value = g.name;
                hint.textContent = 'Got the name, address and location from the link ✓';
              }).catch(() => {
                if (mine === lookup) hint.textContent = 'Got the location from the link ✓ (type the address if you want one)';
              });
            }
          }
          else if (/goo\.gl|g\.co/.test(r.mapsUrl)) hint.textContent = r.name ? 'Got the name. Tap “Find on map” to place the pin.' : 'Short links hide the details. Type the name above, then tap “Find on map”.';
          else hint.textContent = 'Couldn’t read a location from that. Use “Find on map”.';
        });
        setTimeout(() => paste.focus(), 50);
      }
      $('#find', root).addEventListener('click', async () => {
        const q = [$('#pname', root).value, $('#paddr', root).value].filter(Boolean).join(', ');
        if (!q) { toast('Type a name or address first.'); return; }
        const box = $('#results', root);
        box.innerHTML = '<p class="hint">Searching OpenStreetMap…</p>';
        try {
          const near = p.lat != null ? { lat: p.lat, lng: p.lng } : null;
          let res = near ? await geocode(q, near) : [];
          if (!res.length && near) res = await geocode($('#pname', root).value, near);
          if (!res.length) res = await geocode(q);
          if (!res.length && $('#paddr', root).value) res = await geocode($('#paddr', root).value);
          if (!res.length) { box.innerHTML = '<p class="hint">No matches. Try adding the city, or just the street address.</p>'; return; }
          box.innerHTML = res.map((r, i) => `<button type="button" class="result" data-i="${i}">${esc(r.label)}</button>`).join('');
          $$('.result', box).forEach((b) => b.addEventListener('click', () => {
            const r = res[+b.dataset.i];
            setLoc(r.lat, r.lng);
            if (!$('#paddr', root).value) $('#paddr', root).value = r.label;
            box.innerHTML = '';
          }));
        } catch { box.innerHTML = '<p class="hint">Search failed. Try again in a moment.</p>'; }
      });
      const save = async (thenRate) => {
        const name = $('#pname', root).value.trim();
        if (!name) { toast('Give the place a name.'); return; }
        const prev = existing && { ...existing };
        Object.assign(p, { name, address: $('#paddr', root).value.trim(), wantNote: $('#pwant', root).value.trim() });
        let target;
        if (existing) { target = existing; Object.assign(existing, p); }
        else { target = { id: uid('p'), addedOn: today(), addedBy: myName(), visits: [], ...p }; data.places.push(target); }
        if (thenRate) { render(); showVisitForm(target, null, true); return; }
        if (await persist(`${existing ? 'Update' : 'Add'} ${name}`)) { render(); existing ? showPlace(target.id) : closeModal(); }
        // Not saved: undo, so a retry doesn't add the place twice and nothing unsaved lingers.
        else if (existing) Object.assign(existing, prev);
        else data.places = data.places.filter((x) => x !== target);
      };
      $('#save-place', root).addEventListener('click', () => save(false));
      $('#save-rate', root)?.addEventListener('click', () => save(true));
    });
  }

  // ---------- Rate / edit a visit ----------
  function showVisitForm(place, existing, isNewPlace) {
    const v = existing ? JSON.parse(JSON.stringify(existing)) : {
      date: today(), drink: '', price: '', milk: '', temperature: null, spice: null, sweetness: null,
      flavor: 0, flair: { effect: 'neutral', note: '' }, tags: [], seasonal: false, notes: '',
    };
    const tags = new Set((v.tags || []).map((t) => t.toLowerCase()));
    const knownTags = [...new Set([...allTags(), ...tags])];
    const milkIsOther = v.milk && !MILKS.includes(v.milk);

    openModal(`
      <h2>${existing ? 'Edit rating' : 'Rate a latte'}</h2>
      <p class="sub">${esc(place.name)}</p>
      <div class="form">
        <div class="row2">
          <div class="field"><label for="vdate">Date visited</label><input type="date" id="vdate" value="${esc(v.date)}"></div>
          <div class="field"><label for="vprice">Price ($)</label><input type="number" id="vprice" inputmode="decimal" step="0.01" min="0" value="${esc(v.price ?? '')}"></div>
        </div>
        <div class="field"><label for="vdrink">Drink name</label><input type="text" id="vdrink" placeholder="Chai latte" value="${esc(v.drink)}" autocomplete="off"></div>
        <div class="field"><label for="vmilk">Milk</label>
          <select id="vmilk">
            <option value="">Not sure</option>
            ${MILKS.map((m) => `<option ${v.milk === m ? 'selected' : ''}>${m}</option>`).join('')}
            <option value="__other" ${milkIsOther ? 'selected' : ''}>Other…</option>
          </select>
          <input type="text" id="vmilk-other" placeholder="e.g. Oat + whole" value="${milkIsOther ? esc(v.milk) : ''}" ${milkIsOther ? '' : 'hidden'}>
        </div>

        <div class="field"><span class="label">Overall flavor</span>
          <div class="stars" id="stars">${[1, 2, 3, 4].map((n) => `<button type="button" data-n="${n}" class="${n <= v.flavor ? 'on' : ''}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</div>
          <p class="hint">1 = bad, 4 = delicious</p>
        </div>
        <div class="field"><span class="label">Drinking temperature</span>${seg('temperature', TEMP, v.temperature)}</div>
        <div class="field"><span class="label">Spice intensity</span>${seg('spice', SPICE, v.spice)}</div>
        <div class="field"><span class="label">Sweetness</span>${seg('sweetness', SWEET, v.sweetness)}</div>
        <div class="field"><span class="label">Flair (bonus)</span>${seg('flair', FLAIR, v.flair?.effect || 'neutral')}
          <input type="text" id="vflair" placeholder="What's the flair? e.g. burnt sugar" value="${esc(v.flair?.note || '')}">
        </div>

        <div class="field"><span class="label">Flavor tags</span>
          <div class="chips" id="vtags">${knownTags.map((t) => `<button type="button" class="chip ${tags.has(t) ? 'on' : ''}" data-tag="${esc(t)}">${esc(titleCase(t))}</button>`).join('')}</div>
          <div class="actions" style="justify-content:flex-start"><input type="text" id="vtag-new" placeholder="Add your own (e.g. rose)" style="flex:1"><button type="button" class="btn small" id="vtag-add">Add</button></div>
        </div>
        <button type="button" class="god-toggle ${v.godTier ? 'on' : ''}" id="vgod" aria-pressed="${v.godTier ? 'true' : 'false'}">
          <span class="god-toggle-star">✦</span><span><strong>god tier</strong><small>a transcendent latte. pins it to the top of tried.</small></span>
        </button>
        <label class="check" style="font-size:15px;color:var(--ink)"><input type="checkbox" id="vseasonal" ${v.seasonal ? 'checked' : ''}> Seasonal / limited-time drink</label>
        <div class="field"><label for="vnotes">Notes</label><textarea id="vnotes" placeholder="Your review…">${esc(v.notes)}</textarea></div>

        <div class="score-preview"><span id="breakdown">Pick a flavor rating</span><strong id="preview">–</strong></div>
        <div class="actions">
          <button class="btn" id="vcancel">Cancel</button>
          <button class="btn primary" id="vsave">Save rating</button>
        </div>
      </div>
    `, (root) => {
      const collect = () => {
        const milkSel = $('#vmilk', root).value;
        const price = $('#vprice', root).value;
        return {
          ...v,
          date: $('#vdate', root).value || today(),
          drink: $('#vdrink', root).value.trim(),
          price: price === '' ? null : Math.round(parseFloat(price) * 100) / 100,
          milk: milkSel === '__other' ? $('#vmilk-other', root).value.trim() : milkSel,
          flavor: $$('#stars .on', root).length,
          temperature: segVal(root, 'temperature'),
          spice: segVal(root, 'spice'),
          sweetness: segVal(root, 'sweetness'),
          flair: { effect: segVal(root, 'flair') || 'neutral', note: $('#vflair', root).value.trim() },
          tags: [...tags],
          seasonal: $('#vseasonal', root).checked,
          godTier: $('#vgod', root).classList.contains('on'),
          notes: $('#vnotes', root).value.trim(),
        };
      };
      const updatePreview = () => {
        const c = collect();
        const s = visitScore(c);
        $('#preview', root).textContent = fmtScore(s);
        if (!c.flavor) { $('#breakdown', root).textContent = 'Pick a flavor rating'; return; }
        const parts = [`${c.flavor}★`];
        if (c.flair.effect === 'adds') parts.push('+0.5 flair');
        if (c.flair.effect === 'detracts') parts.push('−0.5 flair');
        if (c.temperature === 'too_cool' || c.temperature === 'too_hot') parts.push('−0.5 temp');
        $('#breakdown', root).textContent = 'Latte score: ' + parts.join(' ');
      };
      wireSegs(root, updatePreview);
      $('#vgod', root).addEventListener('click', (e) => {
        const b = e.currentTarget;
        b.classList.toggle('on');
        b.setAttribute('aria-pressed', String(b.classList.contains('on')));
        if (b.classList.contains('on')) { b.classList.remove('burst'); void b.offsetWidth; b.classList.add('burst'); }
      });
      $('#stars', root).addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        const n = +b.dataset.n;
        $$('#stars button', root).forEach((x) => x.classList.toggle('on', +x.dataset.n <= n));
        updatePreview();
      });
      $('#vmilk', root).addEventListener('change', (e) => { $('#vmilk-other', root).hidden = e.target.value !== '__other'; });
      $('#vtags', root).addEventListener('click', (e) => {
        const b = e.target.closest('.chip'); if (!b) return;
        const t = b.dataset.tag;
        tags.has(t) ? tags.delete(t) : tags.add(t);
        b.classList.toggle('on');
      });
      const addTag = () => {
        const inp = $('#vtag-new', root);
        const t = inp.value.trim().toLowerCase();
        if (!t) return;
        if (!tags.has(t)) {
          tags.add(t);
          const existingChip = $(`#vtags [data-tag="${CSS.escape(t)}"]`, root);
          if (existingChip) existingChip.classList.add('on');
          else $('#vtags', root).insertAdjacentHTML('beforeend', `<button type="button" class="chip on" data-tag="${esc(t)}">${esc(titleCase(t))}</button>`);
        }
        inp.value = '';
      };
      $('#vtag-add', root).addEventListener('click', addTag);
      $('#vtag-new', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } });
      $('#vcancel', root).addEventListener('click', () => {
        if (isNewPlace) { persist(`Add ${place.name}`).then(() => { render(); closeModal(); }); }
        else showPlace(place.id);
      });
      $('#vsave', root).addEventListener('click', async () => {
        const c = collect();
        if (!c.flavor) { toast('Give it a flavor rating (1–4 stars).'); return; }
        place.visits ||= [];
        if (existing) Object.assign(existing, c);
        else place.visits.push({ id: uid('v'), addedBy: myName(), ...c });
        if (await persist(`${existing ? 'Update' : 'Rate'} ${c.drink || 'chai latte'} at ${place.name}`)) { render(); showPlace(place.id); }
      });
      updatePreview();
    });
  }

  // ---------- Settings / sign in ----------
  function showSettings() {
    if (isOwner()) return showSignedIn();
    const g = guessRepo();
    openModal(`
      <h2>Sign in to edit</h2>
      <p class="sub">Anyone can read this site. To add or rate lattes, sign in with the name and password Lauren gave you.</p>
      <div class="form">
        <div class="field"><label for="lname">Name</label><input type="text" id="lname" autocomplete="username" autocapitalize="off"></div>
        <div class="field"><label for="lpass">Password</label><input type="password" id="lpass" autocomplete="current-password"></div>
        <div class="actions">
          <button class="btn" data-close>Cancel</button>
          <button class="btn primary" id="lsignin">Sign in</button>
        </div>
        <details class="owner-login">
          <summary class="hint">Site owner? Sign in with a GitHub token</summary>
          <div class="form" style="margin-top:10px">
            <div class="field"><label for="stoken">GitHub token</label><input type="password" id="stoken" autocomplete="off" placeholder="github_pat_…"></div>
            <p class="hint">Create one at <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Fine-grained tokens</a>: pick only the <strong>${esc(settings.repo || g.repo)}</strong> repo, and set <em>Contents</em> to <em>Read and write</em>.</p>
            <div class="field"><label for="sname">Your name (shown on what you add)</label><input type="text" id="sname" value="${esc(DEFAULT_NAME)}"></div>
            <div class="row2">
              <div class="field"><label for="sowner">Owner</label><input type="text" id="sowner" value="${esc(settings.owner || g.owner)}"></div>
              <div class="field"><label for="srepo">Repo</label><input type="text" id="srepo" value="${esc(settings.repo || g.repo)}"></div>
            </div>
            <div class="field"><label for="sbranch">Branch</label><input type="text" id="sbranch" value="${esc(settings.branch || 'main')}"></div>
            <div class="actions"><button class="btn primary" id="ssave">Sign in with token</button></div>
          </div>
        </details>
      </div>
    `, (root) => {
      const friendSignIn = async () => {
        const name = $('#lname', root).value, pass = $('#lpass', root).value;
        if (!name.trim() || !pass) { toast('Enter your name and password.'); return; }
        const btn = $('#lsignin', root); btn.disabled = true; btn.textContent = 'Signing in…';
        try {
          const entry = (await fetchFriendsPublic()).find((f) => normName(f.name) === normName(name));
          let token = null;
          if (entry) { try { token = await unlockToken(entry, pass); } catch { /* wrong password */ } }
          if (!token) { toast('That name and password don’t match.'); return; }
          settings = { token, name: entry.name, friend: true, owner: g.owner, repo: g.repo, branch: 'main' };
          saveSettings(); closeModal(); toast(`Welcome aboard, ${entry.name} ☕`); await loadData();
        } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
      };
      $('#lsignin', root).addEventListener('click', friendSignIn);
      $('#lpass', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') friendSignIn(); });
      $('#ssave', root).addEventListener('click', async () => {
        const token = $('#stoken', root).value.trim();
        if (!token) { toast('Paste a token first.'); return; }
        settings = {
          token,
          name: $('#sname', root).value.trim() || DEFAULT_NAME,
          owner: $('#sowner', root).value.trim(),
          repo: $('#srepo', root).value.trim(),
          branch: $('#sbranch', root).value.trim() || 'main',
        };
        saveSettings(); closeModal(); await loadData();
      });
    });
  }

  // Signed in: who you are, sign out, and (for the token owner) the friends list.
  function showSignedIn() {
    openModal(`
      <h2>Signed in as ${esc(myName())}</h2>
      <p class="sub">Places and ratings you add are labeled with your name.</p>
      ${isAdmin() ? `
        <h3 class="friends-title">Friends who can edit</h3>
        <div id="friends" class="hint">Loading…</div>
        <div class="form" style="margin-top:12px">
          <div class="row2">
            <div class="field"><label for="fname">Friend’s name</label><input type="text" id="fname" autocapitalize="off"></div>
            <div class="field"><label for="fpass">Password</label><input type="text" id="fpass" autocomplete="off" value="${esc(makePassword())}"></div>
          </div>
          <p class="hint">Send them the site link, their name, and this password. Adding a name that’s already here gives them a new password.</p>
          <div class="actions"><button class="btn small" id="fnew">New password</button><button class="btn primary" id="fadd">Add friend</button></div>
        </div>` : ''}
      <div class="actions" style="margin-top:18px">
        <button class="btn danger" id="signout">Sign out</button>
        <button class="btn" data-close>Close</button>
      </div>
    `, async (root) => {
      $('#signout', root).addEventListener('click', async () => {
        settings = {}; saveSettings(); closeModal(); await loadData();
      });
      if (!isAdmin()) return;
      let friends = [];
      const draw = () => {
        $('#friends', root).innerHTML = friends.length
          ? friends.map((f, i) => `<div class="friend-row"><span>${esc(f.name)}</span><button class="btn small danger" data-rm="${i}">Remove</button></div>`).join('')
          : 'No friends added yet.';
        $$('[data-rm]', root).forEach((b) => b.addEventListener('click', async () => {
          const f = friends[Number(b.dataset.rm)];
          const next = friends.filter((x) => x !== f);
          try { await saveFriends(next, `Remove friend ${f.name}`); friends = next; draw(); toast(`Removed ${f.name}`); }
          catch (e) { toast(e.message, 6000); }
        }));
      };
      try { friends = await fetchFriendsAdmin(); draw(); }
      catch (e) { $('#friends', root).textContent = e.message; }
      $('#fnew', root).addEventListener('click', () => { $('#fpass', root).value = makePassword(); });
      $('#fadd', root).addEventListener('click', async () => {
        const name = $('#fname', root).value.trim(), pass = $('#fpass', root).value.trim();
        if (!name || !pass) { toast('Give your friend a name and a password.'); return; }
        const entry = await lockToken(name, pass, settings.token);
        const existed = friends.some((f) => normName(f.name) === normName(name));
        const next = [...friends.filter((f) => normName(f.name) !== normName(name)), entry];
        try {
          await saveFriends(next, `${existed ? 'New password for' : 'Add friend'} ${name}`);
          friends = next; draw();
          $('#fname', root).value = ''; $('#fpass', root).value = makePassword();
          toast(`${name} can sign in with “${pass}” (give it a minute to go live)`, 8000);
        } catch (e) { toast(e.message, 6000); }
      });
    });
  }

  // ---------- Wiring ----------
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    view = t.dataset.view;
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    render();
  }));
  // ---------- Search with flavor: autosuggest ----------
  const search = $('#f-search'), sug = $('#suggest');
  let sugItems = [], sugIndex = -1;
  // The word the cursor is in, and where it starts.
  function currentToken() {
    const pos = search.selectionStart ?? search.value.length;
    const before = search.value.slice(0, pos);
    const m = before.match(/(?:flavor|tag):"[^"]*$|\S*$/i);
    return { word: m[0], start: pos - m[0].length, end: pos };
  }
  function showSuggestions() {
    const w = currentToken().word.toLowerCase();
    const tags = allTags().sort();
    const fmt = (t) => 'flavor:' + (t.includes(' ') ? `"${t}"` : t);
    let items = [];
    if (/^(flavor|tag):/.test(w)) {
      const part = w.replace(/^(flavor|tag):"?/, '').replace(/[-_]/g, ' ');
      items = tags.filter((t) => t.includes(part)).map(fmt);
    } else if (w.length >= 2 && 'flavor:'.startsWith(w)) {
      items = tags.map(fmt);
    } else if (w.length >= 2) {
      items = tags.filter((t) => t.startsWith(w)).map(fmt);
    }
    sugItems = items.slice(0, 8);
    sugIndex = sugItems.length ? 0 : -1;
    sug.innerHTML = sugItems.map((s, i) => `<button type="button" role="option" class="${i === sugIndex ? 'on' : ''}" data-i="${i}">${esc(s)}</button>`).join('');
    sug.hidden = !sugItems.length;
    search.setAttribute('aria-expanded', String(!sug.hidden));
  }
  function hideSuggestions() { sug.hidden = true; sugItems = []; sugIndex = -1; search.setAttribute('aria-expanded', 'false'); }
  function applySuggestion(i) {
    const { start, end } = currentToken();
    const v = search.value;
    const ins = sugItems[i] + ' ';
    search.value = v.slice(0, start) + ins + v.slice(end).replace(/^\S*\s?/, '');
    const caret = start + ins.length;
    search.setSelectionRange(caret, caret);
    hideSuggestions();
    filters.q = search.value; render();
    search.focus();
  }
  search.addEventListener('input', () => { filters.q = search.value; render(); showSuggestions(); });
  search.addEventListener('focus', showSuggestions);
  search.addEventListener('keydown', (e) => {
    if (sug.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugIndex = (sugIndex + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      $$('button', sug).forEach((b, i) => b.classList.toggle('on', i === sugIndex));
    } else if ((e.key === 'Enter' || e.key === 'Tab') && sugIndex >= 0) {
      e.preventDefault(); applySuggestion(sugIndex);
    } else if (e.key === 'Escape') hideSuggestions();
  });
  sug.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box
  sug.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) applySuggestion(+b.dataset.i); });
  search.addEventListener('blur', () => setTimeout(hideSuggestions, 100));
  $('#f-show').addEventListener('change', (e) => { filters.show = e.target.value; render(); });
  $('#sort-bar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]'); if (!b) return;
    const s = curSort();
    if (s.key === b.dataset.sort) s.dir = s.dir === 'asc' ? 'desc' : 'asc';
    else { s.key = b.dataset.sort; s.dir = SORTS.find((x) => x.key === s.key).first; }
    render();
  });
  const setOrigin = (o) => {
    origin = o;
    localStorage.setItem('chainaut.origin', JSON.stringify(o));
    $('#origin').value = o.label;
    curSort().key = 'distance'; curSort().dir = 'asc'; // nearest first
    render();
  };

  // Free address autosuggest from Photon (OpenStreetMap data), biased toward your area.
  const biasPoint = () => origin || data.places.find((x) => x.lat != null) || null;
  function photonLabel(f) {
    const p = f.properties || {};
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const head = p.name && p.name !== street ? p.name : '';
    return [head, street, p.city || p.town || p.district, p.state].filter(Boolean).join(', ');
  }
  async function suggestAddresses(q) {
    const b = biasPoint();
    let url = 'https://photon.komoot.io/api/?limit=8&lang=en&q=' + encodeURIComponent(q);
    if (b) url += `&lat=${b.lat}&lon=${b.lng}`;
    // Give up after 4 seconds so a slow server never blocks typing.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    let r;
    try { r = await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(timer); }
    if (!r.ok) return [];
    let res = (await r.json()).features.map((f) => ({ label: photonLabel(f), lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
    if (b) res = res.filter((x) => miles(b, x) < 150); // drop far-away namesakes
    const seen = new Set();
    return res.filter((x) => x.label && !seen.has(x.label) && seen.add(x.label)).slice(0, 5);
  }
  const oBox = $('#origin'), oSug = $('#origin-suggest');
  let oItems = [], oIndex = -1, oTimer = null, oSeq = 0;
  function drawOriginSuggest() {
    oSug.innerHTML = oItems.map((s, i) => `<button type="button" role="option" class="${i === oIndex ? 'on' : ''}" data-i="${i}">${esc(s.label)}</button>`).join('');
    oSug.hidden = !oItems.length;
  }
  function hideOriginSuggest() { oItems = []; oIndex = -1; oSug.hidden = true; }
  function pickOrigin(i) {
    const s = oItems[i]; if (!s) return;
    hideOriginSuggest();
    setOrigin({ label: s.label, found: s.label, lat: s.lat, lng: s.lng });
  }
  oBox.addEventListener('input', () => {
    clearTimeout(oTimer);
    const q = oBox.value.trim();
    if (q.length < 3) { hideOriginSuggest(); return; }
    oTimer = setTimeout(async () => {
      const mine = ++oSeq;
      try {
        const res = await suggestAddresses(q);
        if (mine !== oSeq) return;
        oItems = res; oIndex = res.length ? 0 : -1; drawOriginSuggest();
      } catch {
        if (mine === oSeq) $('#origin-hint').textContent = 'suggestions are slow right now, finish typing and press set';
      }
    }, 300);
  });
  oBox.addEventListener('keydown', (e) => {
    if (!oSug.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      oIndex = (oIndex + (e.key === 'ArrowDown' ? 1 : -1) + oItems.length) % oItems.length;
      drawOriginSuggest();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!oSug.hidden && oIndex >= 0) pickOrigin(oIndex); else lookupOrigin();
    } else if (e.key === 'Escape') hideOriginSuggest();
  });
  oSug.addEventListener('mousedown', (e) => e.preventDefault());
  oSug.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) pickOrigin(+b.dataset.i); });
  oBox.addEventListener('blur', () => setTimeout(hideOriginSuggest, 150));

  const lookupOrigin = async () => {
    const q = oBox.value.trim();
    if (!q) return;
    hideOriginSuggest();
    $('#origin-hint').textContent = 'looking it up…';
    try {
      // "set" uses a one-off OpenStreetMap search near your places, then anywhere.
      const b = biasPoint();
      const tidy = (xs) => xs.map((x) => ({ label: x.label.split(',').slice(0, 4).join(','), lat: x.lat, lng: x.lng }));
      let res = b ? tidy(await geocode(q, { lat: b.lat, lng: b.lng })) : [];
      if (!res.length) res = tidy(await geocode(q));
      if (!res.length) { $('#origin-hint').textContent = 'couldn’t find that, try adding the city'; return; }
      setOrigin({ label: res[0].label, found: res[0].label, lat: res[0].lat, lng: res[0].lng });
    } catch { $('#origin-hint').textContent = 'lookup failed, try again'; }
  };
  $('#origin-go').addEventListener('click', lookupOrigin);
  $('#origin-me').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('location isn’t available in this browser'); return; }
    $('#origin-hint').textContent = 'finding you…';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude, lng = pos.coords.longitude;
        let label = '';
        try { label = (await reverseGeocode(lat, lng)).address; } catch { /* fall back below */ }
        setOrigin({ label: label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`, found: 'your current location', current: true, lat, lng });
      },
      () => { $('#origin-hint').textContent = 'couldn’t get your location (check the browser’s location permission), or type an address instead'; },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  });
  $('#f-min').addEventListener('change', (e) => { filters.min = +e.target.value; render(); });
  $('#f-seasonal').addEventListener('change', (e) => { filters.seasonal = e.target.checked; render(); });
  $('#list').addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) showPlace(c.dataset.id); });
  $('#map').addEventListener('click', (e) => { const l = e.target.closest('[data-open]'); if (l) showPlace(l.dataset.open); });
  $('#btn-add').addEventListener('click', () => showPlaceForm());
  $('#btn-settings').addEventListener('click', showSettings);

  loadData();
})();
