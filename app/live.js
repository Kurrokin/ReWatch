// TV guide and sports. Keys identify streams. Only linkKey identifies a
// channel in account favorites. EpgSlot.startMs is absolute, dur is minutes.
const list = value => Array.isArray(value) ? value : [];
const pageSize = 24;
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const pretty = id => id === 'locals' ? 'Local' : String(id || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const start = slot => Number(slot.startMs);
const end = slot => start(slot) + Number(slot.dur) * 60000;
const byTime = (a, b) => start(a) - start(b);
const programs = slots => list(slots).filter(s => s?.title && Number.isFinite(end(s)) && s.dur > 0).sort(byTime);

function node(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function control(label, className, onclick) {
  const el = node('button', className, label);
  el.type = 'button';
  el.onclick = onclick;
  return el;
}

function logo(item) {
  const el = node('span', 'lv-logo', (item?.code || item?.name || '').slice(0, 3).toUpperCase());
  el.setAttribute('aria-hidden', 'true');
  if (item?.logo) {
    try {
      const url = new URL(item.logo, 'https://watched.cx/');
      if (url.protocol !== 'https:' || url.username || url.password) return el;
      const image = new Image();
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.onload = () => { if (el.firstChild?.nodeType === 3) el.firstChild.remove(); };
      image.onerror = () => image.remove();
      image.src = url.href;
      el.append(image);
    } catch { /* Keep the channel initials. */ }
  }
  return el;
}

function lines(title, sub) {
  const el = node('span', 'lv-lines');
  el.append(node('strong', '', title), node('span', '', sub));
  return el;
}

function program(slot, now, active) {
  if (!slot) return node('span', 'lv-unlisted', active ? 'No listing' : '—');
  const el = lines(slot.title, time.format(start(slot)) + ' – ' + time.format(end(slot)));
  if (active) {
    const bar = node('span', 'lv-progress');
    bar.style.setProperty('--played', (100 * (now - start(slot)) / (end(slot) - start(slot))) + '%');
    el.append(bar);
  }
  return el;
}

function fillSchedule(cell, slots, now) {
  const remaining = list(slots).filter(s => end(s) > now);
  const current = remaining[0] && start(remaining[0]) <= now ? remaining.shift() : null;
  cell.replaceChildren(program(current, now, true), program(remaining[0]), program(remaining[1]));
}

function teamLine(team, upcoming) {
  const line = node('span', 'lv-team');
  line.append(logo(team), node('strong', '', team?.name || team?.code || 'TBD'),
    node('b', '', upcoming ? team?.record : team?.score));
  return line;
}

function matchButton(game, labels, watch, icon) {
  const upcoming = game.status === 'upcoming', live = game.status === 'live';
  const label = game.solo?.title || game.solo?.short ||
    [game.away?.name || game.away?.code, game.home?.name || game.home?.code].filter(Boolean).join(' at ') ||
    game.network || 'Game';
  const card = control('', 'lv-game', () => watch(game, label));
  const head = node('span', 'lv-game-head');
  const kickoff = game.startMs && Number.isFinite(start(game)) ? date.format(start(game)) + ' · ' + time.format(start(game)) : '';
  head.append(node('span', live ? 'lv-on' : '', live ? 'LIVE' : upcoming ? kickoff || 'Upcoming' : 'Final'),
    node('span', '', labels.get(game.league) || game.league?.toUpperCase()));
  card.append(head);
  if (game.solo) {
    const info = node('span', 'lv-solo');
    info.append(logo({ ...game.solo, name: label }), lines(label, game.solo.session || game.solo.venue));
    card.append(info);
  } else {
    card.append(teamLine(game.away, upcoming), teamLine(game.home, upcoming));
  }
  const foot = node('span', 'lv-game-foot');
  foot.append(node('span', '', [game.detail, game.network || game.channel?.name].filter(Boolean).join(' · ')));
  if (game.status !== 'final' && (list(game.sources).length || (live && game.channel?.key))) {
    const action = node('span', 'lv-watch');
    action.innerHTML = icon('play');
    action.append('Watch');
    foot.append(action);
  }
  card.append(foot);
  return card;
}

export async function showLive({ api, root, remote, play, notice, state, openMenu, icon }) {
  const view = state.liveGuide ??= { tab: 'guide', category: '', query: '', league: '', page: 0 };
  const [data, saved] = await Promise.all([api.live(), api.favorites().catch(() => null)]);
  if (!root.isConnected) return;
  const channels = list(data?.channels).filter(ch => ch?.key && ch.name);
  const categoryIds = new Set(channels.map(ch => ch.category).filter(Boolean));
  const ordered = ['sports', 'news', 'entertainment', 'kids', 'locals'].filter(id => categoryIds.has(id));
  const categories = [...new Set([...ordered, ...categoryIds])];
  if (!categoryIds.has(view.category)) view.category = '';
  let favorites = saved ? new Set(list(saved.items).map(item => item.key)) : null;
  const pending = new Set();
  const fetched = new Map();
  const guide = new Map(Object.entries(data?.guide || {}).map(([key, slots]) => [key, programs(slots)]));
  const labels = new Map();
  let rows = [], generation = 0, leagues = [], request, timer;
  const title = node('div', 'lv-title');
  const clock = node('span', 'lv-clock');
  title.append(node('h1', '', 'Live TV'), clock);
  const tools = node('div', 'lv-tools');
  const filters = node('div', 'lv-filters');
  const content = node('div', 'lv-content');
  const tabs = new Map();
  const mounted = () => root.isConnected && root.contains(title);

  function goTop() {
    root.scrollTop = 0;
    remote.focus(tabs.get(view.tab));
  }

  function choose(tab) {
    if (view.tab !== tab) {
      view.tab = tab;
      view.query = view.category = '';
      view.page = 0;
    }
    draw();
    goTop();
  }

  for (const [id, label] of [['guide', 'Guide'], ['favorites', 'Favorites'], ['sports', 'Sports']]) {
    const tab = control(label, 'lv-tab', () => choose(id));
    tabs.set(id, tab);
    tools.append(tab);
  }
  tools.append(filters);
  root.replaceChildren(title, tools, content);

  function filterButton(label, handler, glyph = 'down') {
    const btn = control('', 'lv-filter', handler);
    const graphic = node('span', 'lv-symbol');
    graphic.innerHTML = icon(glyph);
    btn.append(node('span', '', label), graphic);
    filters.append(btn);
    return btn;
  }

  function menu() {
    const sports = view.tab === 'sports';
    const ids = sports ? leagues : categories;
    const name = sports ? 'league' : 'category';
    const options = [{ value: '', label: sports ? 'All sports' : 'All categories' },
      ...ids.map(value => ({ value, label: sports ? labels.get(value) || value.toUpperCase() : pretty(value) }))];
    openMenu(sports ? 'League' : 'Category', options, view[name], value => {
      if (!mounted()) return;
      view[name] = value;
      view.page = 0;
      draw();
      remote.focus(filters.firstElementChild);
    });
  }

  function drawFilters(editing = false) {
    filters.replaceChildren();
    if (view.tab === 'sports') {
      filterButton(labels.get(view.league) || view.league?.toUpperCase() || 'All sports', menu).disabled = !leagues.length;
      filters.append(control('Refresh', 'lv-filter', () => drawGames()));
      return;
    }
    filterButton(pretty(view.category) || 'All categories', menu).disabled = !categories.length;
    if (!editing && !view.query) {
      filterButton('Search channels', () => drawFilters(true), 'search');
      return;
    }
    const field = node('input', 'lv-field');
    field.type = 'search';
    field.maxLength = 80;
    field.placeholder = 'Channel or program';
    field.setAttribute('aria-label', 'Search channels and programs');
    field.enterKeyHint = 'search';
    field.value = view.query;
    field.oninput = () => {
      view.query = field.value;
      view.page = 0;
      drawGuide();
    };
    field.onkeydown = event => {
      if ((event.key === 'Enter' || event.keyCode === 13) && !event.isComposing) {
        event.preventDefault();
        remote.focus(content.querySelector('.lv-tune') || tabs.get(view.tab));
      }
    };
    const clear = control('', 'lv-filter lv-clear', () => {
      view.query = '';
      view.page = 0;
      draw();
      remote.focus(filters.lastElementChild);
    });
    clear.innerHTML = icon('close');
    clear.setAttribute('aria-label', 'Close channel search');
    filters.append(field, clear);
    if (editing) remote.focus(field);
  }

  function message(text, retry) {
    const empty = node('div', 'lv-empty', text);
    if (retry) empty.append(control('Try again', 'lv-filter', retry));
    content.replaceChildren(empty);
  }

  function isFavorite(ch) {
    return ch?.linkKey && favorites ? favorites.has(ch.linkKey) : null;
  }

  function tuneChannel(item, channels) {
    return play({ live: true, item, channels, isFavorite, toggleFavorite: toggle });
  }

  function mark(button, ch) {
    const selected = isFavorite(ch);
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', selected ? 'Remove ' + ch.name + ' from favorites' : 'Add ' + ch.name + ' to favorites');
  }

  async function toggle(ch, button) {
    const key = ch.linkKey;
    if (!key || !favorites || pending.has(key)) return;
    const favorite = !favorites.has(key);
    pending.add(key);
    button?.setAttribute('aria-busy', 'true');
    try {
      await api.saveFavorites({ key, favorite, title: ch.name, logo: ch.logo, category: ch.category });
      if (!mounted()) return;
      if (favorite) favorites.add(key);
      else favorites.delete(key);
      if (view.tab === 'favorites' && !favorite) {
        const index = rows.findIndex(row => row.button === button);
        const wasFocused = document.activeElement === button;
        drawGuide();
        if (wasFocused) remote.focus(rows[Math.min(index, rows.length - 1)]?.button || tabs.get(view.tab));
      } else {
        for (const row of rows) if (row.button && row.ch.linkKey === key) mark(row.button, row.ch);
      }
      notice(favorite ? 'Added to favorites' : 'Removed from favorites');
    } catch {
      if (mounted()) notice('Could not save favorites. Try again.');
    } finally {
      pending.delete(key);
      button?.removeAttribute('aria-busy');
    }
  }

  function updateGuide() {
    const now = Date.now();
    for (const { ch, cell } of rows) fillSchedule(cell, guide.get(ch.key), now);
  }

  async function schedule() {
    const now = Date.now();
    const missing = rows.map(r => r.ch).filter(ch => ch.hasGuide &&
      !guide.get(ch.key)?.some(s => end(s) > now) && now - (fetched.get(ch.key) || 0) >= 300000);
    for (let i = 0; i < missing.length; i += 12) {
      if (!mounted() || view.tab === 'sports') return;
      const batch = missing.slice(i, i + 12).filter(ch => rows.some(r => r.ch === ch)).map(ch => ch.key);
      if (!batch.length) continue;
      for (const key of batch) fetched.set(key, now);
      try {
        const result = await api.schedule(batch);
        if (!mounted()) return;
        for (const key of batch) if (result?.[key]) guide.set(key, programs(result[key]));
        updateGuide();
      } catch { /* Channels remain playable when the guide is unavailable. */ }
    }
  }

  function pager(total) {
    const pages = Math.ceil(total / pageSize);
    if (pages < 2) return;
    const footer = node('div', 'lv-pager');
    function change(by) {
      view.page += by;
      drawGuide();
      root.scrollTop = 0;
      remote.focus(content.querySelector('.lv-tune'));
    }
    if (view.page > 0) footer.append(control('Previous page', 'lv-filter', () => change(-1)));
    footer.append(node('span', '', 'Page ' + (view.page + 1) + ' of ' + pages));
    if (view.page + 1 < pages) footer.append(control('Next page', 'lv-filter', () => change(1)));
    footer.append(control('Back to top', 'lv-filter', goTop));
    content.append(footer);
  }

  function drawGuide() {
    rows = [];
    const query = view.query.trim().toLocaleLowerCase();
    const now = Date.now();
    const filtered = channels.filter(ch =>
      (view.tab !== 'favorites' || favorites?.has(ch.linkKey)) &&
      (!view.category || ch.category === view.category) &&
      (ch.name.toLocaleLowerCase().includes(query) || guide.get(ch.key)?.some(slot =>
        end(slot) > now && String(slot.title).toLocaleLowerCase().includes(query))));
    if (!favorites && view.tab === 'favorites') {
      message('Could not load favorites.', async () => {
        const result = await api.favorites().catch(() => null);
        if (result && mounted()) {
          favorites = new Set(list(result.items).map(item => item.key));
          if (view.tab !== 'sports') { drawGuide(); goTop(); }
        } else if (mounted()) notice('Favorites are still unavailable.');
      });
      return;
    }
    if (!filtered.length) {
      message(query ? 'No matching channels.' : view.category ? 'No channels in this category.' :
        view.tab === 'favorites' ? 'Choose a star in the guide to save a channel here.' : 'No channels are available now.');
      return;
    }
    const header = node('div', 'lv-columns');
    for (const label of [filtered.length + (filtered.length === 1 ? ' channel' : ' channels'), 'On now', 'Up next', 'Later']) {
      header.append(node('span', '', label));
    }
    content.replaceChildren(header);
    view.page = Math.min(view.page, Math.ceil(filtered.length / pageSize) - 1);
    for (const ch of filtered.slice(view.page * pageSize, (view.page + 1) * pageSize)) {
      const row = node('div', 'lv-row');
      const tune = control('', 'lv-tune', () => tuneChannel(ch, filtered));
      const name = node('span', 'lv-channel');
      name.append(logo(ch), lines(ch.name, pretty(ch.category)));
      const cell = node('span', 'lv-programs');
      tune.append(name, cell);
      row.append(tune);
      let button;
      if (ch.linkKey && favorites) {
        button = control('', 'lv-fav', () => toggle(ch, button));
        button.innerHTML = icon('star');
        mark(button, ch);
        row.append(button);
      }
      rows.push({ ch, cell, button });
      content.append(row);
    }
    pager(filtered.length);
    updateGuide();
    clearTimeout(request);
    request = setTimeout(schedule, 250);
  }

  function watch(game, name) {
    if (game.status === 'final') return notice('This event has ended.');
    if (list(game.sources).length) {
      const item = { key: game.id, name, category: 'sports', sources: game.sources };
      return tuneChannel(item, [item]);
    }
    if (game.status === 'upcoming') return notice(game.startMs ? 'Starts ' + date.format(start(game)) + ' at ' + time.format(start(game)) : 'Coming up soon');
    if (!game.channel?.key) return notice('No broadcast is available for this event.');
    const item = channels.find(ch => ch.key === game.channel.key);
    return tuneChannel(item || game.channel, item ? channels : [game.channel]);
  }

  async function drawGames() {
    const id = ++generation;
    const load = view.league ? api.games(view.league) : api.slate();
    const section = leagues.length ? null : api.leagues().catch(() => null);
    rows = [];
    message('Loading games…');
    try {
      const [result, extra] = await Promise.all([load, section]);
      if (!mounted() || generation !== id) return;
      for (const [k, v] of Object.entries({ ...result?.labels, ...extra?.labels })) labels.set(k, v);
      const games = list(result?.games).filter(Boolean);
      leagues = [...new Set([...list(extra?.leagues), ...leagues, ...games.map(g => g.league)].filter(Boolean))];
      const previous = Array.from(filters.children).indexOf(document.activeElement);
      drawFilters();
      if (previous >= 0) remote.focus(filters.children[previous]);
      content.replaceChildren();
      for (const [status, title] of [['live', 'Live now'], ['upcoming', 'Upcoming'], ['final', 'Final scores']]) {
        const group = games.filter(g => g.status === status);
        if (!group.length) continue;
        const grid = node('div', 'lv-grid');
        for (const game of group) grid.append(matchButton(game, labels, watch, icon));
        content.append(node('h2', 'lv-section', title), grid);
      }
      if (!content.childElementCount) message('No games are scheduled right now.');
    } catch {
      if (mounted() && id === generation) {
        message('Could not load games.', () => { remote.focus(tabs.get('sports')); drawGames(); });
      }
    }
  }

  function draw() {
    generation++;
    for (const [id, tab] of tabs) {
      tab.setAttribute('aria-pressed', String(id === view.tab));
      tab.toggleAttribute('data-initial', id === view.tab);
    }
    drawFilters();
    if (view.tab === 'sports') drawGames();
    else drawGuide();
  }

  function tick() {
    if (!mounted()) return;
    if (!document.hidden) {
      const now = Date.now();
      clock.textContent = date.format(now) + ' · ' + time.format(now);
      updateGuide();
      if (rows.length) schedule();
    }
    timer = setTimeout(tick, 60100 - Date.now() % 60000);
  }

  root.onBack = () => {
    const clear = filters.querySelector('.lv-clear');
    if (clear) { clear.click(); return true; }
    if (view.tab !== 'guide' || view.category || view.page) {
      view.category = '';
      view.page = 0;
      choose('guide');
      return true;
    }
    if (root.scrollTop > 0) { goTop(); return true; }
    return false;
  };
  root.addEventListener('leave', () => {
    clearTimeout(request);
    clearTimeout(timer);
  }, { once: true });
  tick();
  draw();
  goTop();
}
