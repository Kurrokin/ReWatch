// Watched 1.0.32 wire format. Only the injected transport knows the network origin.
const ROOT = '/api/tvapp/v1/';
const CREDENTIALS = 'watched.webos.session.1';
const DEVICE = 'watched.webos.device.1';
const CAPABILITIES = {
  'X-Watched-Provider-Routes': '1',
  'X-Media-Hosts': '*',
  'X-Box-Hosts': '*',
  'X-Anime-Routes': '1'
};

export class WatchedError extends Error {
  constructor(message, status = 0, code = '', headers = {}) {
    super(message);
    this.name = 'WatchedError';
    this.status = status;
    this.code = code;
    this.limit = headers?.['x-watched-limit'] ?? headers?.['X-Watched-Limit'];
    const wait = headers?.['retry-after'] ?? headers?.['Retry-After'];
    const delay = Number.isFinite(Number(wait)) ? Number(wait) * 1000 : Date.parse(wait) - Date.now();
    this.retryAfterMs = Math.max(0, delay || 0);
  }
}

function localStore() {
  try { return globalThis.localStorage; } catch { return null; }
}
function get(storage, key) {
  try { return storage?.getItem(key); } catch { return null; }
}
function put(storage, key, value) {
  try {
    if (value == null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch { /* Continue in memory if TV storage is unavailable. */ }
}
function validSession(value) {
  return typeof value?.accessToken === 'string' && !!value.accessToken &&
    typeof value.refreshToken === 'string' && !!value.refreshToken;
}
function deviceId(storage) {
  const previous = get(storage, DEVICE);
  if (previous && /^[\da-f-]{36}$/i.test(previous)) return previous;
  // A random app-local identifier, independent of the TV hardware or user.
  const id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
    return (char === 'x' ? n : ((n & 3) | 8)).toString(16);
  });
  put(storage, DEVICE, id);
  return id;
}
function segment(value) {
  if (value == null || !String(value) || /^\.{1,2}$/.test(value)) {
    throw new WatchedError('Missing or invalid item identifier.');
  }
  return encodeURIComponent(value);
}
function query(path, params) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const part of Array.isArray(value) ? value : [value]) {
      if (part != null && part !== '') q.append(key, part);
    }
  }
  const suffix = q.toString();
  return path + (suffix ? '?' + suffix : '');
}
function titleKeys(items) {
  if (!Array.isArray(items)) return items;
  return items.map(item => typeof item === 'string' ? item :
    (item.type ?? item.mediaType) + ':' + (item.id ?? item.tmdbId)).join(',');
}
function media(item, episodes = true) {
  const tmdbId = item.tmdbId ?? item.id;
  const out = { tmdbId: tmdbId == null ? undefined : Number(tmdbId), mediaType: item.mediaType ?? item.type };
  if (episodes && item.season != null) out.season = Number(item.season);
  if (episodes && item.episode != null) out.episode = Number(item.episode);
  return out;
}
function changes(input, convert) {
  const sentAt = Date.now();
  const items = (Array.isArray(input) ? input : input.items ?? [input]).map(item => ({
    ...convert(item), updatedAt: item.updatedAt ?? sentAt
  }));
  return { items, sentAt: input.sentAt ?? sentAt };
}
function responseBody({ status, headers, body }) {
  const ok = status >= 200 && status < 300;
  let data = body || null;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); }
    catch {
      if (ok) throw new WatchedError('Watched sent an unreadable response.', status, 'invalid_response');
      data = null;
    }
  }
  if (ok) return data;
  const code = data?.code ?? data?.error?.code ?? (typeof data?.error === 'string' ? data.error : '');
  const message = data?.message ?? data?.error?.message ?? data?.error;
  const fallback = {
    401: 'Please sign in to Watched again.',
    403: 'Access to this content is restricted.',
    404: 'This item is unavailable.',
    429: 'Watched is busy. Please try again shortly.'
  }[status] || 'Could not reach Watched. Please try again.';
  throw new WatchedError(typeof message === 'string' && message.length < 240 ? message : fallback,
    status, code, headers);
}

export class WatchedAPI {
  #storage;
  #credentials = null;
  #transport;
  #refreshing = null;
  #refreshAfter = 0;
  #generation = 0;
  #pairing = 0;
  #profile = null;
  #device;

  // transport({ method, path, headers, body? }) resolves to { status, headers?, body }.
  // The request body is JSON text. Response bodies may be parsed objects or JSON text.
  constructor(transport, storage = localStore()) {
    this.#transport = transport;
    this.#storage = storage;
    this.#device = deviceId(storage);
    try {
      const saved = JSON.parse(get(storage, CREDENTIALS));
      if (validSession(saved)) this.#credentials = saved;
    } catch { put(storage, CREDENTIALS, null); }
  }
  get signedIn() { return !!this.#credentials; }
  get user() { return this.#credentials?.user ?? null; }
  get profileId() { return this.#profile; }
  set profileId(id) { this.#profile = id ? String(id) : null; }

  #save(credentials) {
    if (!validSession(credentials)) throw new WatchedError('Watched did not provide a usable session.');
    this.#credentials = credentials;
    put(this.#storage, CREDENTIALS, JSON.stringify(credentials));
  }
  clearSession() {
    ++this.#generation;
    ++this.#pairing;
    this.#credentials = this.#profile = this.#refreshing = null;
    this.#refreshAfter = 0;
    put(this.#storage, CREDENTIALS, null);
  }
  async #request(route, { method = 'GET', data, auth, headers = {} } = {}) {
    const path = route.startsWith('/') ? route : ROOT + route;
    const request = { method, path, headers: { ...headers } };
    if (method==='GET') request.headers['Cache-Control']='no-cache, max-age=0';
    if (data !== undefined) {
      request.headers['Content-Type'] = 'application/json';
      request.body = JSON.stringify(data);
    }
    // Keep the original profile attached to writes even if the TV switches profiles during refresh.
    const profile = this.#profile;
    if (profile && path.startsWith(ROOT) && !route.startsWith('device/')) {
      request.headers['X-Watched-Profile'] = profile;
    }
    const generation = this.#generation;
    for (let attempt = 0; ; attempt++) {
      const token = auth && this.#credentials?.accessToken;
      if (auth === 'required' && !token) throw new WatchedError('Please sign in to Watched.', 401, 'signed_out');
      const outgoing = { ...request.headers };
      if (token) outgoing.Authorization = 'Bearer ' + token;
      const reply = await this.#transport({ ...request, headers: outgoing });
      if (auth && this.#generation !== generation) throw new WatchedError('Account changed.', 401, 'account_changed');
      if (reply.status === 401 && token && !attempt) {
        if (token === this.#credentials?.accessToken) await this.refresh();
        if (generation !== this.#generation) throw new WatchedError('Account changed.', 401, 'account_changed');
        continue;
      }
      try { return responseBody(reply); }
      catch (error) {
        if (error.status === 409 && error.code === 'profile_gone' && profile === this.#profile) this.#profile = null;
        throw error;
      }
    }
  }
  #post(route, data, auth, headers) {
    return this.#request(route, { method: 'POST', data, auth, headers });
  }

  async code() {
    ++this.#pairing;
    const challenge = await this.#post('device/code');
    if (!challenge?.code || !challenge.pollToken || !(challenge.expiresIn > 0)) {
      throw new WatchedError('Watched did not return a valid code.');
    }
    return challenge;
  }
  cancelPairing() { ++this.#pairing; }
  async poll(pollToken) {
    const pairing = this.#pairing;
    const result = await this.#post('device/poll', { pollToken });
    if (pairing !== this.#pairing) return { status: 'expired' };
    if (result?.status === 'approved') {
      this.#save(result.session);
      ++this.#generation;
      ++this.#pairing;
      this.#refreshing = this.#profile = null;
      this.#refreshAfter = 0;
    }
    return result;
  }
  async refresh() {
    if (!this.signedIn) throw new WatchedError('Please sign in to Watched.', 401, 'signed_out');
    if (this.#refreshing) return this.#refreshing;
    const remaining = this.#refreshAfter - Date.now();
    if (remaining > 0) throw new WatchedError('Please try again shortly.', 429, 'backoff', { 'retry-after': remaining / 1000 });
    const generation = this.#generation;
    const { refreshToken } = this.#credentials;
    this.#refreshing = this.#post('device/refresh', { refreshToken })
      .then(result => {
        if (generation !== this.#generation) throw new WatchedError('Account changed.', 401, 'account_changed');
        this.#save(result?.session);
        return this.user;
      })
      .catch(error => {
        if (generation === this.#generation) {
          if (error.status === 400 || error.status === 401) this.clearSession();
          else this.#refreshAfter = Date.now() + (error.retryAfterMs || 3000);
        }
        throw error;
      })
      .finally(() => { if (generation === this.#generation) this.#refreshing = null; });
    return this.#refreshing;
  }
  async signout() {
    const generation = this.#generation;
    try { if (this.signedIn) await this.#post('device/signout', undefined, 'required'); }
    finally { if (generation === this.#generation) this.clearSession(); }
  }
  profiles() { return this.#request('profiles', { auth: 'required' }); }
  addProfile({ name, color }) { return this.#post('profiles', { name, color }, 'required'); }
  editProfile(id, { name, color }) {
    return this.#request('profiles/' + segment(id), { method: 'PATCH', auth: 'required', data: { name, color } });
  }
  deleteProfile(id) { return this.#request('profiles/' + segment(id), { method: 'DELETE', auth: 'required' }); }

  home() { return this.#request('home'); }
  status() { return this.#request('status'); }
  browse(kind) { return this.#request('browse/' + segment(kind)); }
  provider(id) { return this.#request('provider/' + segment(id)); }
  art(ids) { return this.#request(query('art', { ids: titleKeys(ids) })); }
  because(seeds) { return this.#request(query('because', { seeds: titleKeys(seeds) })); }
  cam() { return this.#request('cam'); }
  search(q, filters = {}) {
    const { type, genre, year, sort, provider, seeds } = filters;
    return this.#request(query('search', { q, type, genre, year, sort, provider, seeds: titleKeys(seeds) }));
  }
  title(type, id) { return this.#request('title/' + segment(type) + '/' + segment(id)); }
  episodeGuide(id, season) {
    return this.#request(query('/api/app/title/' + segment(id), { type:'tv', season }));
  }
  season(id, season, page = 1) {
    return this.#request(query('title/tv/' + segment(id) + '/season/' + segment(season), { page }));
  }
  library() { return this.#request('library', { auth: 'required' }); }
  saveLibrary(input) {
    return this.#post('library', changes(input, item => ({
      ...media(item, false), inList: !!item.inList, copy: item.copy
    })), 'required');
  }
  continueWatching() { return this.#request('continue-watching', { auth: 'required' }); }
  progress(input) {
    return this.#post('progress', changes(input, item => ({
      ...media(item), positionSec: Math.max(0, Math.floor(item.positionSec || 0)),
      durationSec: Math.max(0, Math.floor(item.durationSec || 0)), completed: !!item.completed
    })), 'required');
  }
  removeProgress(item) { return this.#post('progress/remove', media(item, false), 'required'); }

  live() {
    return this.#request('live', { auth: 'optional', headers: { 'Cache-Control': this.signedIn ? 'max-age=0' : 'no-cache' } });
  }
  games(league) { return this.#request(query('live/games', { league: typeof league === 'object' ? league?.league : league })); }
  leagues() { return this.#request('live/leagues'); }
  slate() { return this.#request('live/slate'); }
  sources(ch) { return this.#request(query('live/sources', { ch }), { auth: 'optional' }); }
  schedule(ch) { return this.#request(query('/api/live/schedule', { ch }), { auth: 'optional' }); }
  panes(ch) { return this.#request(query('live/panes', { ch }), { auth: 'optional' }); }
  favorites() { return this.#request('live/favorites', { auth: 'required' }); }
  saveFavorites(input) {
    return this.#post('live/favorites', changes(input, item => ({
      key: item.linkKey || item.key, favorite: !!item.favorite, title: item.title ?? item.name, logo: item.logo, category: item.category
    })), 'required');
  }
  lease(streamId, heldUrl) { return this.#post('/api/tv/live/playback', { streamId, heldUrl }, 'optional'); }
  heartbeat({ event, seq, playbackSessionId, kind, mediaKey, title, source, box }) {
    return this.#post('/api/live/heartbeat', {
      v: 1, event, seq, playbackSessionId, kind, mediaKey: String(mediaKey ?? '').slice(0, 200),
      title: String(title ?? '').slice(0, 200), deviceId: this.#device, platform: 'tv', deviceKind: 'tv',
      appVersion: '1.0.32', source, box
    }, 'optional', { 'X-Device-Id': this.#device });
  }
  play(item) { return this.#post('play', media(item), 'optional', CAPABILITIES); }
  server(item) { return this.#post('server', { ...media(item), server: item.server }); }
  access(item) { return this.#post('access', { ...media(item), anilistId: item.anilistId }, undefined, CAPABILITIES); }
  subtitles(item) { return this.#post('/api/vod/subtitles', media(item)); }
  session(sessionId) { return this.#post('/api/jycdn/session', { sessionId }); }
}
