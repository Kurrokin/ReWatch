import { resolveStream } from './transport.js';
import { heightOf, preferenceIndex, qualityRows, readMaster } from './media.js';

const list = value => Array.isArray(value) ? value : [];
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const mediaURL = value => {
  if (!value || typeof value !== 'string') return '';
  try {
    const url = new URL(value, 'https://watched.cx/');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};
function clock(t) {
  t = Math.max(0, Math.round(t)) || 0;
  const pad = n => String(n).padStart(2, '0');
  return (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + pad(Math.floor(t / 60) % 60) + ':' + pad(t % 60);
}

function button(label, handler, icon = '', className = '') {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.setAttribute('aria-label', label);
  if (icon) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', icon);
    svg.append(path);
    el.append(svg);
  }
  if (!className.includes('wp-round')) el.append(document.createTextNode(label));
  el.onclick = handler;
  return el;
}
const icons = {
  back: 'M20 12H4m7-7-7 7 7 7',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l13-8z',
  audio: 'M3 10h4l5-5v14l-5-5H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  captions: 'M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4ZM6 15H12M16 15H18M6 11H8M12 11H18',
  source: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1M7 17h1',
  star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8l-6.2 3.3L7 14.2 2 9.3l6.9-1z',
  quality: 'M3 4h18v13H3zM7 21h10M12 17v4',
  next: 'M4 5v14l12-7zM20 5v14',
  prevChannel: 'M5 15l7-7 7 7',
  nextChannel: 'M5 9l7 7 7-7',
  channels: 'M4 6h1M4 12h1M4 18h1M10 6h10M10 12h10M10 18h10'
};

let hlsLoad;
function loadHLS() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsLoad) {
    hlsLoad = new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.onload = () => resolve(window.Hls);
      tag.onerror = () => { hlsLoad = undefined; reject(new Error('HLS decoder unavailable')); };
      tag.src = './vendor/hls.min.js';
      document.head.append(tag);
    });
  }
  return hlsLoad;
}

// Each route, host and time-limited ticket comes from the play/access response.
// A host is never given the account token. Only accept paths within its mount.
async function resolveProvider(access, id, anime, current) {
  const route = access?.routes?.[id];
  const mount = route?.mount ?? ({ trojan:'t', kitsune:'k', margiela:'g', astra:'a' })[id];
  if (!route?.ticket || !mount || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(mount) ||
      !/^(?:\/[a-zA-Z0-9_-]{1,64}){1,9}$/.test(route.path)) return;
  for (const box of list(route.boxes?.length ? route.boxes : access.boxes)) {
    if (!current()) return;
    if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i.test(box)) continue;
    const base = 'https://' + box + '/' + mount;
    const url = new URL(base + route.path);
    if (anime) {
      url.searchParams.set('audio', 'dual');
      url.searchParams.set('server', 'all');
      if (id === 'tanuki') url.searchParams.set('direct', '1');
    } else url.searchParams.set('server', 'auto');
    url.searchParams.set('ticket', route.ticket);
    try {
      const response = await resolveStream({ url: url.href, method: 'GET' });
      if (response.status !== 200) continue;
      const body = typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
      if (!body?.ok) continue;
      const address = value => /^\/m\/[\w-]+\/$/.test(value) ? base + value : '';
      const sources = list(body.streams).map(s => ({
        url: address(s.url), kind: s.kind || 'hls', quality: s.quality, height: s.height,
        name:s.name, label:s.label, resolution:s.resolution, bitrate:s.bitrate, audio:s.audio,
        subtitles: list(s.captions).map(c => ({ ...c, url: address(c.url) })),
        audioVersions: list(s.audioVersions).map(a => ({ ...a, url: address(a.url) })).filter(a => a.url)
      })).filter(s => s.url);
      if (sources.length) return { sources, server: id, box };
    } catch { /* Another host may carry the same route. */ }
  }
}

function availableSources(stream) {
  if (stream?.unavailable || stream?.placeholder) return [];
  return list(stream?.sources).filter(s => mediaURL(s?.url)).map(s => ({
    ...s, url: mediaURL(s.url), kind: s.kind || stream.kind
  }));
}
function titleOf(item) { return item?.title || item?.name || item?.key || 'Watched'; }

export class Player {
  constructor({ api, onClose, onNotice }) {
    this.api = api;
    this.onClose = onClose;
    this.onNotice = onNotice;
    this.seq = 0;
    document.addEventListener('visibilitychange', () => {
      if (!this.active) return;
      if (document.hidden) {
        this.video?.pause();
        this.save();
        this.stopBeat();
        clearTimeout(this.stallTimer);
        clearTimeout(this.renewTimer);
        this.show();
      } else if (this.live && this.lease) {
        this.renew();
      }
    });
    window.addEventListener('pagehide', () => { if (this.active) this.close(); });
  }

  get active() { return !!this.root; }

  async open(options) {
    if (this.active) this.teardown();
    else this.previous = document.activeElement;
    const seq = ++this.seq;
    const { item, season, episode, startAt, live } = options;
    this.options = {audio:'en',subtitleSize:28,...options};
    this.audioPref = this.options.audio;
    this.selectedRendition = null;
    this.resolution = 0;
    this.suppressPointUntil = 0;
    this.live = !!live;
    this.title = titleOf(item);
    this.slot = { tmdbId: Number(item.tmdbId ?? item.id), mediaType: item.mediaType || item.type, season, episode };
    this.step = clamp(Number(options.seekStep) || 10, 1, 300);
    this.startAt = Math.max(0, Number(startAt) || 0);
    this.attempted = new Set();
    this.servers = [];
    this.stream = this.providerAccess = this.target = this.lease = null;
    this.source = this.variant = null;
    this.lastPosition = 0;
    this.variants = [];
    this.extraCaptions = [];
    this.captionPref = options.captions;
    this.lastSave = -1;
    this.failed = false;
    this.playing = false;
    this.menu = null;
    this.index = -1;
    this.render();
    try {
      if (live) {
        const result = list(item.sources).length ? item : await this.api.sources(item.key);
        if (seq !== this.seq) return;
        this.servers = list(result?.sources).filter(s => s.playbackId).map((s, i) =>
          ({ id: s.playbackId, name: s.label || 'Source ' + (i + 1) }));
      } else {
        const result = await this.api.play(this.slot);
        if (seq !== this.seq) return;
        this.providerAccess = result.access;
        this.target = result.target;
        if (startAt == null && !result.resume?.completed) this.startAt = Number(result.resume?.positionSec) || 0;
        this.servers = list(result.servers).filter(s => s.id && s.online !== false);
        if (availableSources(result.stream).length) {
          const id = result.stream.server;
          this.index = id ? this.servers.findIndex(s => s.id === id) : -1;
          if (this.index < 0) {
            this.servers.unshift({ name: id || 'Default', id, stream: result.stream });
            this.index = 0;
          } else this.servers[this.index] = { ...this.servers[this.index], stream: result.stream };
          this.attempted.add(this.index);
          this.useStream(result.stream);
          return;
        }
      }
      this.tryNext();
    } catch (error) { if (seq === this.seq) this.fail(error); }
  }

  async selectServer(index, manual = false) {
    const server = this.servers[index];
    if (!server) return;
    if (manual) this.attempted.clear();
    this.attempted.add(index);
    const seq = ++this.seq;
    this.masterAbort?.abort();
    this.levels = [];
    this.selectedRendition = null;
    this.resolution = 0;
    this.stopBeat();
    this.clearVideo();
    this.releaseSession();
    this.index = index;
    this.stream = this.lease = this.variant = this.source = null;
    this.variants = [];
    this.failed = false;
    this.alertBox.hidden = true;
    this.status(manual || this.attempted.size === 1 ? 'Connecting…' : 'Trying another source…');
    this.show();
    this.updateControls();
    const current = () => seq === this.seq;
    try {
      let stream = server.stream;
      if (this.live) {
        const lease = await this.api.lease(server.id);
        if (!current()) return;
        this.lease = lease;
        stream = { sources: [{ url: lease.url, kind: 'hls' }] };
      } else if (!stream) {
        if (server.resolver === 'box' && !this.providerAccess?.routes?.[server.id] && this.api.access) {
          const target = this.target?.kind === 'anime' ? this.target : this.slot;
          const result = await this.api.access(target).catch(() => null);
          if (!current()) return;
          if (result?.access) this.providerAccess = result.access;
        }
        stream = await resolveProvider(this.providerAccess, server.id, this.target?.kind === 'anime', current);
        if (!current()) return;
        if (!stream) stream = (await this.api.server({ ...this.slot, server: server.id }))?.stream;
      }
      if (!current()) return;
      if (availableSources(stream).length) this.useStream(stream);
      else this.tryNext();
    } catch (error) { if (current()) this.tryNext(error); }
  }

  tryNext(error) {
    if (this.isDenied(error)) return this.fail(error);
    const i = this.servers.findIndex((_, i) => !this.attempted.has(i));
    if (i < 0 || this.attempted.size >= 5) return this.fail(error);
    this.selectServer(i);
  }

  isDenied(e) { return [401, 402, 403, 409, 429].includes(e?.status) || !!e?.limit; }

  useStream(stream) {
    this.stream = stream;
    this.variants = availableSources(stream);
    const target = parseInt(this.options.quality, 10);
    let selected = this.variants.find(v => heightOf(v) === target);
    if (!selected) selected = this.variants.find(v => /^auto$/i.test(v.quality)) || this.variants[0];
    this.variant = selected;
    this.failedVariants = new Set();
    this.levels = [];
    this.playSource(this.withAudio(selected));
    this.discoverLevels();
    if (this.live) this.scheduleRenewal();
  }

  withAudio(variant) {
    const versions = list(variant.audioVersions);
    const pick = versions[preferenceIndex(versions, this.audioPref)];
    return pick?.url ? { ...variant, ...pick } : variant;
  }

  async discoverLevels() {
    this.masterAbort?.abort();
    const controller = this.masterAbort = new AbortController();
    this.levels = [];
    if (this.live) return;
    const timeout = setTimeout(() => controller.abort(), 7000);
    const variants=this.variants;
    const found=[];
    let cursor=0;
    // Limit concurrent metadata reads without dropping later streams. Any
    // unreadable manifest remains a selectable entry with its API label.
    const worker=async()=>{
      while(cursor<variants.length) {
        const i=cursor++, variant=variants[i], source=this.withAudio(variant);
        const levels=controller.signal.aborted ? [] : await readMaster(source,controller.signal);
        const choices=levels.length?levels:[{height:heightOf(source),bitrate:source.bitrate}];
        found[i]=choices.map(l=>({...l,source,variant}));
      }
    };
    await Promise.all(Array.from({length:Math.min(4,variants.length)},worker));
    clearTimeout(timeout);
    if (controller !== this.masterAbort || !this.active || this.failed) return;
    this.levels=found.flat();
    this.updateControls();
    if (this.menu?.getAttribute('aria-label')==='Quality') this.qualityMenu();
  }

  scheduleRenewal() {
    clearTimeout(this.renewTimer);
    const value = this.lease?.expiresAt;
    const time = Number(value) ? Number(value) * (Number(value) < 1e11 ? 1000 : 1) : Date.parse(value);
    if (Number.isFinite(time)) {
      this.renewTimer = setTimeout(() => this.renew(), clamp(time - Date.now() - 45000, 15000, 2147483647));
    }
  }

  async renew() {
    if (document.hidden || !this.lease || !this.live || this.failed) return;
    const seq = this.seq;
    try {
      const lease = await this.api.lease(this.servers[this.index].id, this.lease.url);
      if (seq !== this.seq || !mediaURL(lease.url)) return;
      const changed = lease.url !== this.lease.url;
      this.lease = lease;
      if (changed) {
        this.variant.url = mediaURL(lease.url);
        this.playSource(this.variant);
      }
      this.scheduleRenewal();
    } catch (error) {
      if (seq !== this.seq) return;
      if (this.isDenied(error)) this.fail(error);
      else this.renewTimer = setTimeout(() => this.renew(), 30000);
    }
  }

  async playSource(source, fallback = false) {
    this.clearVideo();
    this.source = source;
    const video = document.createElement('video');
    this.video = video;
    this.root.prepend(video);
    video.playsInline = true;
    video.style.objectFit = ['cover','fill'].includes(this.options.fit) ? this.options.fit : 'contain';
    video.preload = 'auto';
    // The APK treats paths without an explicit container as HLS.
    const isHLS = /hls|mpegurl/i.test(source.kind) ||
      (!/mp4/i.test(source.kind) && !/\.(mp4|m4v|webm|mkv)\b/i.test(source.url));
    const current = () => this.video === video;
    const broken = () => {
      if (!current()) return;
      if (isHLS && !fallback) return this.playSource(source, true);
      this.failedVariants.add(this.variant);
      const other = this.variants.find(v => !this.failedVariants.has(v));
      if (other && this.failedVariants.size < 3) {
        this.variant = other;
        this.selectedRendition=null;
        this.resolution=0;
        this.playSource(this.withAudio(other));
      } else this.tryNext();
    };
    this.updateControls();
    this.status('Loading…');
    this.stallTimer = setTimeout(broken, 25000);
    video.onerror = broken;
    video.onloadedmetadata = () => {
      if (!current()) return;
      if (!this.live && this.startAt > 0 && (!Number.isFinite(video.duration) || this.startAt < video.duration - 2)) {
        try { video.currentTime = this.startAt; } catch { /* Non-seekable stream */ }
      }
      this.updateTime();
      this.updateControls();
    };
    video.onresize = () => { if(current()) this.updateControls(); };
    video.audioTracks?.addEventListener?.('addtrack', () => {
      if(current() && this.playing) this.applyAudio();
    });
    video.onplaying = () => {
      if (!current()) return;
      clearTimeout(this.stallTimer);
      this.status('');
      this.syncPlay();
      this.startBeat();
      this.armHide();
      if (!this.playing) {
        this.playing = true;
        this.applyPreferences().catch(() => this.toast('Track selection unavailable'));
      }
    };
    video.onwaiting = () => {
      if (!current() || video.paused || document.hidden) return;
      this.status('Buffering…');
      clearTimeout(this.stallTimer);
      this.stallTimer = setTimeout(broken, 25000);
    };
    video.onpause = () => {
      if (!current() || video.ended) return;
      clearTimeout(this.stallTimer);
      this.status('');
      this.syncPlay();
      this.show();
      this.save();
    };
    video.ontimeupdate = () => { if (current()) this.updateTime(); };
    video.onended = () => {
      if (!current()) return;
      if (this.live) return this.tryNext();
      this.save(true);
      this.stopBeat();
      if (this.options.next && this.options.autoplay !== false) this.next(true);
      else {
        this.syncPlay();
        this.show();
        if (this.options.next) this.nextBtn.focus({ preventScroll: true });
      }
    };
    try {
      const lg = !!(window.webOSSystem || window.PalmSystem || /Web[O0]S/i.test(navigator.userAgent));
      if (isHLS && (fallback || (!lg && !video.canPlayType('application/vnd.apple.mpegurl')))) {
        const Hls = await loadHLS();
        if (!current()) return;
        if (!Hls?.isSupported()) {
          if (fallback) return broken();
        } else {
          fallback = true;
          const hls = new Hls({ enableWorker: false, maxBufferLength: 25, backBufferLength: 30 });
          this.hls = hls;
          hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) broken(); });
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (!current()) return;
            let level=hls.levels.findIndex(l=>this.selectedRendition && list(l.url).includes(this.selectedRendition));
            if(level<0)level = hls.levels.findIndex(l => l.height === (this.resolution || parseInt(this.options.quality, 10)));
            if (level >= 0) hls.currentLevel = level;
            this.updateControls();
            if(this.menu?.getAttribute('aria-label')==='Quality')this.qualityMenu();
            this.play();
          });
          hls.loadSource(source.url);
          hls.attachMedia(video);
          return;
        }
      }
      if (lg && (isHLS || /mp4/i.test(source.kind))) {
        // Signed URLs often lack extensions. Tell the webOS media pipeline
        // which transport to use, and supply its native resume point in ms.
        const option = {};
        if (!this.live && this.startAt > 0) option.transmission = { playTime: { start: Math.round(this.startAt * 1000) } };
        const height = this.resolution || Number(this.options.quality);
        if (isHLS && height>=144 && height<=4320) {
          option.adaptiveStreaming = { maxHeight: height, maxWidth: source.levelWidth || Math.ceil(height * 16 / 9) };
        }
        const nativeSource = document.createElement('source');
        const type = isHLS ? 'application/vnd.apple.mpegurl' : 'video/mp4';
        const config = { mediaTransportType: isHLS ? 'HLS' : 'URI', option };
        nativeSource.type = type + ';mediaOption=' + encodeURI(JSON.stringify(config));
        nativeSource.src = source.url;
        nativeSource.onerror = broken;
        video.append(nativeSource);
        video.load();
      } else video.src = source.url;
      this.play();
    } catch { broken(); }
  }

  play() {
    const video = this.video;
    if (!video || document.hidden) return;
    video.play().catch(error => {
      if (video !== this.video || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') {
        clearTimeout(this.stallTimer);
        this.status('');
        this.show();
        this.syncPlay();
        this.playBtn.focus();
      } else video.onerror?.();
    });
  }

  clearVideo() {
    clearTimeout(this.stallTimer);
    clearTimeout(this.renewTimer);
    this.playing = false;
    const video = this.video;
    if (!video) return;
    if (!this.live && video.currentTime > 0 && !video.ended) {
      this.lastPosition = this.startAt = video.currentTime;
    }
    this.video = null;
    this.hls?.destroy();
    this.hls = null;
    this.clearCaption();
    video.pause();
    video.removeAttribute('src');
    video.replaceChildren();
    video.load();
    video.remove();
  }


  startBeat() {
    if (this.beat || !this.api.heartbeat) return;
    const { tmdbId, mediaType, season, episode } = this.slot;
    const tv = mediaType === 'tv';
    const mediaKey = this.live ? this.options.item.key : tv ? 'tv:' + tmdbId + ':s' + season + 'e' + episode : 'movie:' + tmdbId;
    const beat = this.beat = {
      playbackSessionId: crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
        const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
        return (ch === 'x' ? n : (n & 3) | 8).toString(16);
      }),
      seq: 0, kind: this.live ? 'live' : 'vod', mediaKey,
      title: this.title + (tv && !this.live ? ' S' + season + ' E' + episode : '')
    };
    const send = async () => {
      if (this.beat !== beat) return;
      try {
        await this.api.heartbeat({
          ...beat, event: beat.seq ? 'heartbeat' : 'start', seq: beat.seq++,
          source: this.stream?.server, box: this.stream?.box
        });
      } catch (error) {
        if (this.beat === beat && this.isDenied(error)) return this.fail(error);
      }
      if (this.beat === beat) this.beatTimer = setTimeout(send, 120000 + Math.random() * 180000);
    };
    send();
  }

  stopBeat() {
    clearTimeout(this.beatTimer);
    if (!this.beat) return;
    this.api.heartbeat({ ...this.beat, event: 'stop', source: this.stream?.server, box: this.stream?.box }).catch(() => {});
    this.beat = null;
  }

  releaseSession() {
    if (this.stream?.sessionId) this.api.session(this.stream.sessionId).catch(() => {});
    this.stream = null;
  }

  save(completed = false) {
    const video = this.video;
    if (!video || this.live || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const positionSec = Math.floor(video.currentTime);
    const durationSec = Math.floor(video.duration);
    if (!positionSec || this.lastSave === positionSec && !completed) return;
    this.lastSave = positionSec;
    const update = { ...this.slot, positionSec, durationSec, completed: completed || video.ended };
    this.options.onProgress?.(update);
    if (!this.api.signedIn) return;
    this.api.progress(update).catch(() => {
      if (video === this.video && this.lastSave === positionSec) this.lastSave = -1;
    });
  }

  teardown() {
    ++this.seq;
    this.masterAbort?.abort();
    this.save();
    this.stopBeat();
    this.releaseSession();
    this.clearVideo();
    clearInterval(this.saveTimer);
    clearTimeout(this.hideTimer);
    clearTimeout(this.toastTimer);
    this.root.remove();
    this.root = null;
  }

  close() {
    if (!this.active) return;
    const position = this.video?.currentTime || this.lastPosition || 0;
    const options = this.options;
    this.teardown();
    if (this.previous?.isConnected) this.previous.focus({ preventScroll: true });
    this.onClose?.(options.item, position, options);
  }

  back() {
    if (this.menu) this.dismiss();
    else if (!this.hud.hidden && !this.failed && this.video && !this.video.paused) this.hide();
    else this.close();
    return true;
  }

  async next(automatic=false) {
    if (!this.options.next || this.loadingNext) return;
    const seq = this.seq;
    this.loadingNext = true;
    this.status('Next episode…');
    try {
      const next = typeof this.options.next === 'function' ? await this.options.next(automatic) : this.options.next;
      if (seq !== this.seq) return;
      if (next?.item) {
        const { autoplay, fit, seekStep, quality, audio, onProgress } = this.options;
        return this.open({ autoplay, fit, seekStep, quality, audio, onProgress, captions: this.captionPref, ...next });
      }
      this.toast('No more episodes available');
    } catch {
      if (seq === this.seq) this.toast('Could not load the next episode');
    } finally {
      if (seq === this.seq) {
        this.status('');
        this.syncPlay();
        this.show();
      }
      this.loadingNext = false;
    }
  }

  changeChannel(direction) {
    const channels = list(this.options.channels);
    if (!this.live || channels.length < 2) return;
    const index = channels.findIndex(c => c.key === this.options.item.key);
    const item = channels[(Math.max(0, index) + direction + channels.length) % channels.length];
    this.open({ ...this.options, item });
  }

  render() {
    const root = this.root = document.createElement('section');
    root.className = 'wp';
    root.style.setProperty('--wp-caption-size', this.options.subtitleSize+'rem');
    root.setAttribute('data-modal', '');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', this.title);
    root.tabIndex = -1;
    root.innerHTML = [
      '<div class="wp-status" role="status"><i></i><span></span></div>',
      '<div class="wp-toast" role="status" hidden></div>',
      '<div class="wp-hud"><header><span></span></header>',
      '<div class="wp-bottom"><div class="wp-label"></div><h2></h2>',
      '<div class="wp-time"><span></span><div class="wp-scrub" role="slider" aria-label="Playback position" tabindex="0" aria-valuemin="0"><div><i></i></div></div><span></span></div>',
      '<div class="wp-buttons" data-row></div></div></div>',
      '<div class="wp-error" data-modal hidden><strong>Playback unavailable</strong><p></p><div data-row></div></div>'
    ].join('');
    const get = selector => root.querySelector(selector);
    this.hud = get('.wp-hud');
    this.tag = get('header span');
    this.statusBox = get('.wp-status');
    this.toastBox = get('.wp-toast');
    this.alertBox = get('.wp-error');
    this.time = get('.wp-time');
    this.scrub = get('.wp-scrub');
    this.line = get('.wp-scrub i');
    this.controls = get('.wp-buttons');
    this.label = get('.wp-label');
    this.time.hidden = this.live;
    const { item, season, episode, episodeTitle, channels, next } = this.options;
    get('h2').textContent = this.title;
    this.label.textContent = this.live ? ['Live', item.category].filter(Boolean).join('  •  ') :
      episode != null ? 'Season ' + season + '   •   Episode ' + episode + (episodeTitle ? '   •   ' + episodeTitle : '') :
      item.year || 'Movie';
    this.closeBtn = button('Back', () => this.close(), icons.back, 'wp-round');
    get('header').prepend(this.closeBtn);
    this.playBtn = button('Play', () => this.toggle(), icons.play, 'wp-round wp-main');
    this.playBtn.setAttribute('data-initial', '');
    this.controls.append(this.playBtn);
    if (this.live && channels?.length > 1) {
      this.controls.append(
        button('Previous channel', () => this.changeChannel(-1), icons.prevChannel, 'wp-round'),
        button('Next channel', () => this.changeChannel(1), icons.nextChannel, 'wp-round'),
        button('Channels', () => this.channelMenu(), icons.channels)
      );
    } else if (!this.live) {
      this.controls.append(
        button('−' + this.step + 's', () => this.seek(-this.step)),
        button('+' + this.step + 's', () => this.seek(this.step))
      );
    }
    this.controls.append(document.createElement('span'));
    if (this.live && this.options.isFavorite?.(item) != null && this.options.toggleFavorite) {
      const opts = this.options;
      const update = () => {
        const favorite = !!opts.isFavorite(item);
        star.setAttribute('aria-pressed', String(favorite));
        star.setAttribute('aria-label', favorite ? 'Remove from favorites' : 'Add to favorites');
      };
      const star = button('Favorite', async () => {
        try {
          await opts.toggleFavorite(item, star);
          if (star.isConnected) update();
        } catch { if (star.isConnected) this.toast('Could not save favorites'); }
      }, icons.star, 'wp-round');
      update();
      this.controls.append(star);
    }
    this.audioBtn = button('Audio', () => this.audioMenu(), icons.audio);
    this.ccBtn = button('Subtitles', () => this.captionMenu(), icons.captions);
    this.qualityBtn = button('Quality', () => this.qualityMenu(), icons.quality);
    this.sourceBtn = button('Source', () => this.sourceMenu(), icons.source);
    this.controls.append(this.audioBtn, this.ccBtn, this.qualityBtn, this.sourceBtn);
    if (next && !this.live) {
      this.nextBtn = button('Next episode', () => this.next(), icons.next);
      this.controls.append(this.nextBtn);
    }
    this.scrub.onclick = e => {
      if (!e.detail) return this.toggle();
      if (!this.video || !Number.isFinite(this.video.duration)) return;
      const r = this.scrub.getBoundingClientRect();
      this.seek((e.clientX - r.left) / r.width * this.video.duration - this.video.currentTime);
    };
    root.onmousemove = () => { if (!this.menu && !this.failed && Date.now() > this.suppressPointUntil) this.show(); };
    root.onclick = e => {
      if (this.menu || this.failed) return;
      if (e.target === root || e.target === this.video || e.target === this.hud) {
        if (this.hud.hidden) this.show();
        else if (!this.video?.paused) this.hide();
      } else this.armHide();
    };
    document.body.append(root);
    this.updateControls();
    this.status('Connecting…');
    this.show();
    this.saveTimer = setInterval(() => { if (this.video && !this.video.paused) this.save(); }, 20000);
  }

  updateControls() {
    this.qualityBtn.hidden = this.variants.length < 2 && !(this.hls?.levels?.length > 1) && !(this.levels?.length>1);
    this.sourceBtn.hidden = this.servers.length < 2;
    const height=this.video?.videoHeight || this.resolution || heightOf(this.source);
    this.tag.textContent = [this.servers[this.index]?.name, height ? height+'p' : ''].filter(Boolean).join('  ·  ');
    this.syncPlay();
  }

  syncPlay() {
    const paused = !this.video || this.video.paused || this.video.ended;
    this.playBtn.querySelector('path').setAttribute('d', paused ? icons.play : icons.pause);
    this.playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    this.playBtn.classList.toggle('wp-pause', !paused);
  }

  updateTime() {
    if (this.live) return;
    const { currentTime, duration } = this.video;
    if (!Number.isFinite(duration) || duration <= 0) return;
    this.line.style.width = (100 * clamp(currentTime / duration, 0, 1)) + '%';
    this.time.firstElementChild.textContent = clock(currentTime);
    this.time.lastElementChild.textContent = clock(duration);
    this.scrub.setAttribute('aria-valuemax', String(Math.round(duration)));
    this.scrub.setAttribute('aria-valuenow', String(Math.round(currentTime)));
    this.scrub.setAttribute('aria-valuetext', clock(currentTime) + ' of ' + clock(duration));
  }

  toggle() {
    if (!this.video) return;
    if (this.video.paused) this.play();
    else this.video.pause();
  }

  seek(by) {
    const video = this.video;
    if (!video || this.live || !Number.isFinite(video.duration)) return;
    const next = clamp(video.currentTime + by, 0, video.duration);
    try {
      video.currentTime = next;
      this.updateTime();
      this.show();
    } catch { this.toast('Seeking unavailable'); }
  }

  status(text) {
    this.statusBox.hidden = !text;
    this.statusBox.lastElementChild.textContent = text;
  }

  toast(text) {
    this.toastBox.textContent = text;
    this.toastBox.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastBox.hidden = true; }, 2800);
  }

  show() {
    this.hud.hidden = false;
    this.root.classList.add('wp-showing');
    if (!this.menu && !this.failed && !this.hud.contains(document.activeElement)) {
      this.playBtn.focus({ preventScroll: true });
    }
    this.armHide();
  }

  armHide() {
    clearTimeout(this.hideTimer);
    if (!this.menu && !this.failed && this.video && !this.video.paused) {
      this.hideTimer = setTimeout(() => this.hide(), 4500);
    }
  }

  hide() {
    if (this.menu || this.failed) return;
    this.hud.hidden = true;
    this.root.classList.remove('wp-showing');
    this.root.focus({ preventScroll: true });
  }

  fail(error) {
    ++this.seq;
    this.dismiss();
    this.save();
    this.stopBeat();
    this.releaseSession();
    this.clearVideo();
    this.status('');
    this.failed = true;
    this.hud.hidden = true;
    const message = error?.limit ? 'Your account has reached its playback limit. Stop another stream and try again.' :
      error?.name === 'WatchedError' ? error.message : 'This TV could not play the available stream. Try another source or come back later.';
    this.alertBox.querySelector('p').textContent = message;
    const actions = this.alertBox.querySelector('div');
    const retry = button('Try again', () => this.open({ ...this.options, startAt: this.startAt }));
    actions.replaceChildren(retry);
    if (this.servers.length > 1 && !this.isDenied(error)) actions.append(button('Sources', () => this.sourceMenu()));
    actions.append(button('Back', () => this.close()));
    this.alertBox.hidden = false;
    retry.focus();
  }

  onKey(key, event) {
    if (!this.active) return false;
    if (key==='ColorF1Green' || event?.keyCode===404 || key==='Green') {
      if (!this.failed) {
        this.dismiss();
        clearTimeout(this.hideTimer);
        this.suppressPointUntil=Date.now()+850;
        this.hide();
      }
      return true;
    }
    if (key === 'Back') return this.back();
    if (key === 'MediaStop') { this.close(); return true; }
    if (this.menu && key === 'ArrowLeft') { this.dismiss(); return true; }
    if (this.menu || this.failed) return false;
    const hidden = this.hud.hidden;
    const step = this.step * (event?.repeat ? 3 : 1);
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    this.armHide();
    if (horizontal && (hidden || document.activeElement === this.scrub)) {
      const direction = key === 'ArrowRight' ? 1 : -1;
      if (this.live) this.changeChannel(direction);
      else {
        this.show();
        this.scrub.focus({ preventScroll: true });
        this.seek(direction * step);
      }
    } else if (hidden && (key === 'Enter' || key.startsWith('Arrow'))) {
      this.show();
      if (key === 'ArrowUp' && !this.live) this.scrub.focus({ preventScroll: true });
      else if (key === 'ArrowDown' && this.live && this.options.channels?.length > 1) this.channelMenu();
    } else if (key === 'MediaPlay') this.play();
    else if (key === 'MediaPause') this.video?.pause();
    else if (key === 'MediaPlayPause' || key === ' ') this.toggle();
    else if (key === 'MediaFastForward' || key === 'MediaRewind') this.seek(key === 'MediaRewind' ? -step : step);
    else if (this.live && ['ChannelUp', 'ChannelDown'].includes(key)) this.changeChannel(key === 'ChannelUp' ? -1 : 1);
    else if (key === 'Subtitle' || key === 'ClosedCaptionToggle') this.captionMenu();
    else return false;
    return true;
  }

  onWheel(delta) {
    if (this.menu || this.failed) return false;
    if (this.live) {
      const now = Date.now();
      if (!this.wheelAt || now - this.wheelAt > 450) {
        this.wheelAt = now;
        this.changeChannel(Math.sign(delta));
      }
    } else {
      this.seek(-Math.sign(delta) * this.step);
    }
    return true;
  }


  choose(title, rows, selected, select) {
    if (this.menu) this.dismiss();
    clearTimeout(this.hideTimer);
    this.menuReturn = document.activeElement;
    const menu = this.menu = document.createElement('aside');
    menu.className = 'wp-menu';
    menu.setAttribute('data-modal', '');
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', title);
    menu.innerHTML = '<div><header><h3></h3></header><div class="wp-list" data-scroll></div></div>';
    menu.querySelector('h3').textContent = title;
    const back = button('Back', () => this.dismiss(), icons.back, 'wp-round');
    menu.querySelector('header').prepend(back);
    const box = menu.querySelector('.wp-list');
    for (const [i, row] of rows.entries()) {
      const option = button(row, () => { this.dismiss(); select(i); });
      if (i === selected) option.setAttribute('aria-current','true');
      box.append(option);
    }
    menu.onclick = e => { if (e.target === menu) this.dismiss(); };
    this.root.append(menu);
    const focus = box.children[selected] || box.children[0] || back;
    focus.focus({ preventScroll: true });
    focus.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  dismiss() {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    this.menuReturn?.focus({ preventScroll: true });
    this.armHide();
  }

  channelMenu() {
    const { channels, item } = this.options;
    this.choose('Channels', channels.map(titleOf), channels.findIndex(c => c.key === item.key), i => {
      if (channels[i].key !== item.key) this.open({ ...this.options, item: channels[i] });
    });
  }

  sourceMenu() {
    this.choose('Source', this.servers.map(s => s.name || s.id), this.index, i => {
      if (i !== this.index || this.failed) this.selectServer(i, true);
    });
  }

  qualityMenu() {
    const hls=this.hls;
    const expanded=!!this.options.showAllStreams;
    const entries=[];
    // Preserve the API order for numbering, even when sorted by height.
    for (const variant of this.variants) {
      const source=this.withAudio(variant);
      const found=(this.levels||[]).filter(l=>l.variant===variant);
      if (variant===this.variant && hls?.levels?.length>1 && !this.selectedRendition) {
        hls.levels.forEach((l,i)=>entries.push({variant,source,height:l.height||0,
          bitrate:l.bitrate,hlsIndex:i,url:list(l.url)[0]}));
      } else if(found.length)entries.push(...found);
      else entries.push({variant,source,height:heightOf(source),bitrate:source.bitrate});
    }
    if (!entries.length) return;
    const ordered=entries.map((e,i)=>({...e,number:i+1})).sort((a,b)=>b.height-a.height);
    const adaptive=ordered.some(e=>e.url || e.hlsIndex!=null);
    const current=this.video?.videoHeight;
    const selectedHeight=this.resolution || Number(this.options.quality);
    const candidates=ordered.filter(e=>e.variant===this.variant);
    const active=candidates.find(e=>this.selectedRendition && e.url===this.selectedRendition) ||
      candidates.find(e=>e.hlsIndex!=null && e.hlsIndex===hls?.manualLevel) ||
      candidates.find(e=>e.height===(selectedHeight||current)) || candidates[0];
    const {visible,labels,canGroup}=qualityRows(ordered,active,expanded);
    const auto=adaptive && !this.selectedRendition && !selectedHeight && (!hls || hls.autoLevelEnabled!==false);
    const selected=auto ? 0 : visible.indexOf(active)+Number(adaptive);
    if(adaptive)labels.unshift(auto && current ? 'Automatic · '+current+'p' : 'Automatic');
    const toggle=labels.length;
    if(canGroup)labels.push(expanded ? 'Group by resolution' : 'Show all streams ('+ordered.length+')');
    this.choose('Quality',labels,selected,i=>{
      if(i===toggle && canGroup){
        this.options.showAllStreams=!expanded;
        this.options.onQualityViewChange?.(!expanded);
        this.qualityMenu();
        return;
      }
      const entry=visible[i-Number(adaptive)];
      if ((!entry && auto) || (entry && entry===active && !auto)) return;
      this.resolution=entry?.height||0;
      this.options.quality=this.resolution||'auto';
      this.selectedRendition=entry?.url||null;
      if (hls && hls===this.hls && (!entry || entry.hlsIndex!=null) && candidates.some(e=>e.hlsIndex!=null)) {
        hls.currentLevel=entry?.hlsIndex??-1;
        // hls.js remembers the exact level via manualLevel.
        this.selectedRendition=null;
        return;
      }
      this.failedVariants.clear();
      const defaultMaster=ordered.find(e=>e.url && e.variant===this.variant)||ordered.find(e=>e.url);
      this.variant=entry?.variant || defaultMaster?.variant || this.variant;
      let source=entry?.source||this.withAudio(this.variant);
      if(entry?.url)source={...source,url:entry.grouped ? source.url : entry.url,levelWidth:entry.width};
      // A height cap cannot distinguish two different grouped renditions
      // within one master. Select that exact level in the HLS engine.
      const pinGroup=!!entry?.grouped && ordered.some(e=>e!==entry && e.variant===entry.variant &&
        e.height===entry.height && e.url!==entry.url);
      this.playSource(source,pinGroup);
    });
    if(canGroup) this.menu?.querySelector('.wp-list button:last-child')?.classList.add('wp-quality-view');
  }

  audioTracks() {
    const hls = this.hls;
    if (hls?.audioTracks.length) return hls.audioTracks.map((t, i) => ({
      label: t.name || t.lang, language: t.lang, active: hls.audioTrack === i,
      choose: () => { hls.audioTrack = i; }
    }));
    const tracks = Array.from(this.video?.audioTracks || []);
    return tracks.map((t, i) => {
      const metadata=list(this.stream?.audio).find(a=>a.index===i)||list(this.stream?.audio)[i];
      return {
        label: t.label || metadata?.label || t.language || 'Track ' + (i + 1),
        language: (!t.language || t.language==='und') ? metadata?.language : t.language,
        name:metadata?.label, active: t.enabled,
        choose: () => { tracks.forEach(v => { v.enabled = v === t; }); }
      };
    });
  }

  audioMenu() {
    let tracks = this.audioTracks();
    if (this.variant?.audioVersions?.length) {
      const versions=this.variant.audioVersions;
      if(tracks.length<2)tracks=[];
      const options=versions.some(v=>v.url===this.variant.url)||this.variant.audio==='sub'&&versions.length>1?
        versions : [this.variant, ...versions];
      for (const v of options) {
        tracks.push({
          label: v.label || v.name || v.language || 'Original',
          language:v.language,
          active: this.source.url === v.url || !!v.language && this.source.language===v.language,
          choose: () => {
            if (this.source.url !== v.url) {
              this.selectedRendition=null;
              this.playSource({ ...this.variant, ...v });
              this.discoverLevels();
            }
          }
        });
      }
    }
    if (!tracks.length) return this.toast('No alternate audio tracks available');
    this.choose('Audio', tracks.map(t => t.label), tracks.findIndex(t => t.active), i => {
      try { this.audioPref=tracks[i].language || tracks[i].label; tracks[i].choose(); } catch { this.toast('This audio track is unavailable'); }
    });
  }

  captionTracks() {
    const hls = this.hls;
    const tracks = [];
    if (hls?.subtitleTracks.length) {
      hls.subtitleTracks.forEach((t,i) => tracks.push({
        label: t.name || t.lang, language: t.lang, active: hls.subtitleTrack === i,
        choose: () => { hls.subtitleTrack = i; }
      }));
    } else {
      for (const t of Array.from(this.video?.textTracks || [])) {
        if (!['captions','subtitles'].includes(t.kind) || t === this.track?.track) continue;
        tracks.push({
          label: t.label || t.language || 'Subtitles', language: t.language, active: t.mode === 'showing',
          choose: () => { t.mode = 'showing'; }
        });
      }
    }
    const seen = new Set();
    for (const t of [...list(this.source?.subtitles), ...list(this.stream?.subtitles), ...this.extraCaptions]) {
      const url = mediaURL(t.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const language = t.language || t.lang || t.srclang || '';
      const label = t.label || t.name || language || 'Track ' + (tracks.length + 1);
      tracks.push({
        label: label + (t.is_hi ? ' • CC' : ''), language, active: this.captionURL === url,
        choose: () => this.loadCaption(url, language, label)
      });
    }
    return tracks;
  }

  async fetchCaptions() {
    if (this.live || !this.api.subtitles) return;
    const seq = this.seq;
    try {
      const response = await this.api.subtitles(this.slot);
      if (seq === this.seq) this.extraCaptions = list(response?.subtitles);
    } catch { /* The stream's own captions remain selectable. */ }
  }

  async captionMenu() {
    const video = this.video;
    if (!video) return;
    let tracks = this.captionTracks();
    if (!tracks.length && !this.live) {
      this.toast('Looking for subtitles…');
      await this.fetchCaptions();
      if (video !== this.video || this.menu) return;
      this.toastBox.hidden = true;
      tracks = this.captionTracks();
    }
    if (!tracks.length) return this.toast('No subtitles available');
    const sizes=[28,36,46,56,66],labels=['Smallest','Small','Medium','Large','Largest'];
    const sizeIndex=Math.max(0,sizes.indexOf(this.options.subtitleSize));
    this.choose('Subtitles', ['Off', ...tracks.map(t => t.label),'Size · '+labels[sizeIndex]], tracks.findIndex(t => t.active) + 1, i => {
      if (video !== this.video) return;
      if(i===tracks.length+1){
        this.choose('Subtitle size',labels,sizeIndex,n=>{
          this.options.subtitleSize=sizes[n];
          this.root.style.setProperty('--wp-caption-size',sizes[n]+'rem');
          this.options.onSizeChange?.(sizes[n]);
        });
        return;
      }
      this.clearCaption();
      this.captionPref = i > 0 ? tracks[i - 1].language || true : false;
      if (i > 0) tracks[i - 1].choose();
    });
  }

  clearCaption() {
    this.captionURL = null;
    this.track?.remove();
    this.track = null;
    if (this.blobURL) URL.revokeObjectURL(this.blobURL);
    this.blobURL = null;
    if (this.hls?.subtitleTracks.length) this.hls.subtitleTrack = -1;
    for (const t of Array.from(this.video?.textTracks || [])) {
      if (t.kind === 'subtitles' || t.kind === 'captions') t.mode = 'disabled';
    }
  }

  async loadCaption(url, language, label) {
    const video = this.video;
    this.captionURL = url;
    const current = () => video === this.video && this.captionURL === url;
    try {
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(14000) });
      if (!response.ok || Number(response.headers.get('content-length')) > 4e6) throw new Error();
      let text = (await response.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
      if (!current()) return;
      if (!text.includes('-->') || text.length > 4e6) throw new Error();
      // webOS accepts external WebVTT. Normalize SRT timestamps before attaching.
      if (!text.startsWith('WEBVTT')) text = 'WEBVTT\n\n' + text.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
      this.blobURL = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/vtt' }));
      const el = this.track = document.createElement('track');
      el.kind = 'subtitles';
      el.label = label;
      el.srclang = language || 'und';
      el.src = this.blobURL;
      el.onerror = () => { if (current()) { this.clearCaption(); this.toast('Subtitles unavailable'); } };
      video.append(el);
      el.track.mode = 'showing';
    } catch { if (current()) { this.clearCaption(); this.toast('Subtitles unavailable'); } }
  }

  applyAudio() {
    const audio = this.audioTracks();
    const i = preferenceIndex(audio, this.audioPref);
    if (i >= 0 && !audio[i].active) {
      try { audio[i].choose(); } catch { /* Keep the source's default track. */ }
    }
  }

  async applyPreferences() {
    const video = this.video;
    this.applyAudio();
    this.clearCaption();
    if (!this.captionPref || this.captionPref === 'off') return;
    let tracks = this.captionTracks();
    if (preferenceIndex(tracks, this.captionPref) < 0) {
      await this.fetchCaptions();
      if (video !== this.video || this.captionURL) return;
      tracks = this.captionTracks();
    }
    const index = preferenceIndex(tracks, this.captionPref);
    if (index >= 0) tracks[index].choose();
  }
}


