// Pairing, account actions and profile selection share the TV's regular focus manager.
const LAST_PROFILE = 'watched.webos.last-profile';
const STARTUP_PROFILE = 'watched.webos.startup-profile';
const list = value => Array.isArray(value) ? value : [];

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function qrCode(code) {
  const qr = window.qrcode(0, 'M');
  qr.addData('https://watched.cx/link?code=' + encodeURIComponent(code));
  qr.make();
  const n = qr.getModuleCount(), unit = 14;
  const canvas = node('canvas', 'acct-qr');
  canvas.width = canvas.height = (n + 8) * unit;
  canvas.setAttribute('aria-label', 'Scan to sign in to Watched');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < n; ++y) for (let x = 0; x < n; ++x) {
    if (qr.isDark(y, x)) ctx.fillRect((x + 4) * unit, (y + 4) * unit, unit, unit);
  }
  return canvas;
}

function portrait(name, color, picture) {
  const tile = node('span', 'acct-portrait');
  tile.setAttribute('aria-hidden', 'true');
  if (/^#?[0-9a-f]{6}$/i.test(color)) tile.style.backgroundColor = '#' + color.replace('#', '');
  tile.textContent = Array.from(name?.trim() || '?')[0].toUpperCase();
  if (picture) {
    try {
      const url = new URL(picture, 'https://watched.cx/');
      if (url.protocol === 'https:' && !url.username && !url.password) {
        const img = node('img');
        img.alt = '';
        img.onerror = () => img.remove();
        img.src = url.href;
        tile.append(img);
      }
    } catch { /* An invalid or missing picture leaves the profile initial visible. */ }
  }
  return tile;
}

function remember(api, profile) {
  api.profileId = profile?.id || null;
  try {
    if (profile) localStorage.setItem(LAST_PROFILE, JSON.stringify({ owner: api.user?.id, id: profile.id }));
    else localStorage.removeItem(LAST_PROFILE);
  } catch { /* Selection still works during this session. */ }
}

function previousId(api) {
  if (api.profileId) return api.profileId;
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_PROFILE));
    if (api.user?.id && saved?.owner === api.user.id) return saved.id;
  } catch { /* No previous profile. */ }
}

// Only select a profile that still belongs to this account. Store IDs rather
// than names so edits keep working, and never grant access using a saved ID.
function startupChoice(api) {
  try {
    const saved=JSON.parse(localStorage.getItem(STARTUP_PROFILE));
    if(api.user?.id && saved?.owner===api.user.id) return saved.value;
  } catch {}
  return 'ask';
}
function setStartup(api,value) {
  try {
    if(value==='ask')localStorage.removeItem(STARTUP_PROFILE);
    else {
      if(!api.user?.id)return false;
      localStorage.setItem(STARTUP_PROFILE,JSON.stringify({owner:api.user.id,value}));
    }
    return true;
  }catch{return false;}
}
export function resolveStartup(api,profiles) {
  const value=startupChoice(api);
  if(value==='ask')return null;
  const id=value==='last'?previousId(api):value?.startsWith('profile:')?value.slice(8):null;
  const selected=id?profiles.find(p=>String(p.id)===String(id)):null;
  if(!selected&&value!=='last')setStartup(api,'ask');
  return selected||null;
}
export async function startupMenu({api,openMenu,notice}, profiles, onPick) {
  const owner=api.user?.id, before=document.activeElement;
  try{
    profiles=profiles || (await api.profiles()).profiles;
    if(!before.isConnected||document.querySelector('[data-modal]')||!api.signedIn||api.user?.id!==owner)return;
    const items=[{value:'ask',label:'Ask every time'},{value:'last',label:'Use last profile'},
      ...list(profiles).map(p=>({value:'profile:'+p.id,label:p.name,icon:'user'}))];
    const saved=startupChoice(api);
    openMenu('Startup profile',items,items.some(i=>i.value===saved)?saved:'ask',value=>{
      if(!api.signedIn||api.user?.id!==owner)return;
      if(!setStartup(api,value))return notice('Couldn’t save the startup profile on this TV.');
      const chosen=resolveStartup(api,profiles);
      if(value==='ask')notice('Watched will ask who’s watching at startup.');
      else if(value==='last')notice('Watched will open the last profile you used.');
      else notice('Watched will open '+chosen.name+' at startup.');
      if(chosen && onPick)onPick(chosen);
    });
  }catch{notice('Couldn’t load profiles. Please try again.');}
}

export async function showAccount({ api, root, remote, icon, notice, state, onChange, goHome, openMenu }) {
  let alive = true, version = 0, timer, countdown, busy = false;
  let data, manage = state.mode === 'manage', back;
  const current = token => alive && root.isConnected && (token == null || token === version);
  const stop = () => {
    ++version;
    clearTimeout(timer);
    clearInterval(countdown);
    api.cancelPairing();
  };
  root.addEventListener('leave', () => { alive = false; stop(); }, { once: true });
  root.accountBack = () => {
    if (busy) return true;
    if (!back) return false;
    back();
    return true;
  };
  const focus = el => {
    if (!current() || !el?.isConnected) return;
    root.querySelector('[data-initial]')?.removeAttribute('data-initial');
    el.dataset.initial = '';
    remote.focus(el);
  };
  const action = (text, handler, symbol, classes = '') => {
    const el = node('button', 'btn ' + classes);
    el.type = 'button';
    if (symbol) el.innerHTML = icon(symbol);
    el.append(document.createTextNode(text));
    el.onclick = () => { if (current() && !busy) handler(); };
    return el;
  };
  function scene(name, onBack) {
    stop();
    back = onBack;
    const page = node('section', 'acct-view acct-' + name);
    root.replaceChildren(page);
    return page;
  }
  function row(...children) {
    const el = node('div', 'acct-actions');
    el.dataset.row = '';
    el.append(...children);
    return el;
  }
  function prompt(title, detail, ...actions) {
    const page = scene('prompt');
    page.append(node('h1', '', title), node('p', '', detail), row(...actions));
    focus(actions[0]);
    return page;
  }
  function choose(profile) {
    if (!current()) return;
    remember(api, profile);
    onChange(profile);
  }

  async function pair() {
    const page = scene('pair');
    const token = version;
    const first = node('div', 'acct-link');
    const hint = node('p', 'acct-hint', 'On your phone or computer, go to ');
    hint.append(node('strong', '', 'watched.cx/link'), document.createTextNode(' and enter this code.'));
    const code = node('div', 'acct-code');
    code.setAttribute('aria-live', 'polite');
    const message = node('p', 'acct-message', 'Getting a code…');
    const again = action('New code', pair, null, 'primary');
    again.disabled = true;
    const cancel = action('Cancel', goHome, 'back');
    first.append(node('h1', '', 'Sign in to Watched'), hint, code, message, row(again, cancel));
    const scan = node('div', 'acct-scan');
    page.append(first, scan);
    focus(cancel);
    const expired = (text = 'Code expired. Get a new code to continue.') => {
      if (!current(token)) return;
      stop();
      again.disabled = false;
      scan.replaceChildren();
      code.textContent = '';
      message.textContent = text;
      if (root.contains(document.activeElement)) focus(again);
    };
    let challenge;
    try { challenge = await api.code(); }
    catch { return expired('Couldn’t get a code. Check your connection and try again.'); }
    if (!current(token)) return;
    const deadline = Date.now() + challenge.expiresIn * 1000;
    again.disabled = false;
    code.textContent = challenge.code;
    if (challenge.code.length > 8) code.classList.add('acct-code-long');
    try { scan.append(qrCode(challenge.code), node('p', '', 'Or scan with your phone')); }
    catch { /* Manual linking is independent of QR generation. */ }
    let offline = false;
    function tick() {
      if (!current(token)) return stopIfDetached();
      const seconds = Math.ceil((deadline - Date.now()) / 1000);
      if (seconds <= 0) return expired();
      const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      message.textContent = (offline ? 'Reconnecting…  ·  ' : '') + 'Code expires in ' + clock;
    }
    function stopIfDetached() { if (version === token) stop(); }
    async function poll() {
      if (!current(token)) return stopIfDetached();
      if (Date.now() >= deadline) return expired();
      let wait = 3000;
      try {
        const reply = await api.poll(challenge.pollToken);
        if (!current(token)) return;
        if (reply?.status === 'approved' && api.signedIn) {
          state.mode = 'profiles';
          manage = false;
          return loadProfiles();
        }
        if (reply?.status === 'expired' || reply?.status === 'unknown') return expired();
        offline = false;
      } catch (error) {
        if (!current(token)) return;
        offline = true;
        wait = Math.max(5000, error.retryAfterMs || 0);
      }
      timer = setTimeout(poll, wait);
    }
    tick();
    countdown = setInterval(tick, 1000);
    timer = setTimeout(poll, 3000);
  }

  async function loadProfiles(target) {
    prompt('Loading profiles…', '', action('Back', goHome, 'back'));
    const token = version;
    try {
      const reply = await api.profiles();
      if (!current(token)) return;
      if (!Array.isArray(reply?.profiles)) throw new Error('No profiles found.');
      data = reply;
      if(state.mode==='startup'){
        state.mode='profiles';
        const initial=resolveStartup(api,reply.profiles);
        if(initial)return choose(initial);
      }
      profiles(target);
    } catch (error) {
      if (!current(token)) return;
      if (!api.signedIn) {
        remember(api, null);
        return prompt('Sign in again', 'Your Watched session has expired.',
          action('Sign in', pair, 'user', 'primary'), action('Back', goHome, 'back'));
      }
      prompt('Profiles unavailable', 'Please check your connection and try again.',
        action('Try again', () => loadProfiles(target), null, 'primary'), action('Back', goHome, 'back'));
    }
  }

  function profiles(target = previousId(api)) {
    const done = () => { manage = false; profiles(); };
    const page = scene('profiles', manage ? done : null);
    page.append(node('h1', '', manage ? 'Manage profiles' : 'Who’s watching?'));
    const cards = node('div', 'acct-cards');
    cards.dataset.row = '';
    let selected;
    for (const profile of data.profiles) {
      const tile = node('button', 'acct-tile');
      tile.setAttribute('aria-label', (manage ? 'Edit ' : '') + profile.name);
      const face = portrait(profile.name, profile.color, profile.picture);
      const name = node('span', 'acct-name', profile.name);
      if (manage) {
        const badge = node('span', 'acct-edit-badge');
        badge.innerHTML = icon('edit');
        face.append(badge);
      }
      tile.append(face, name);
      tile.onclick = () => manage ? editor(profile) : choose(profile);
      if (profile.id === target) selected = tile;
      cards.append(tile);
    }
    if (data.max == null || data.profiles.length < data.max) {
      const add = node('button', 'acct-tile');
      const face = node('span', 'acct-portrait acct-add');
      face.innerHTML = icon('plus');
      add.append(face, node('span', 'acct-name', 'Add profile'));
      add.onclick = () => editor();
      cards.append(add);
    }
    const toggle = manage ? action('Done', done, 'check', 'primary') :
      action('Manage profiles', () => { manage = true; profiles(); }, 'edit');
    const startup=action('Startup profile',()=>startupMenu({api,openMenu,notice},data.profiles,
      !manage && !api.profileId ? choose : null),'user');
    page.append(cards, row(toggle, startup, action('Sign out', () => signout(() => profiles()), 'logout')));
    focus(selected || cards.firstElementChild || toggle);
  }

  async function update(submit, old, operation) {
    if (busy || !current()) return;
    busy = true;
    const token = version;
    const original = submit.textContent;
    submit.textContent = operation === 'delete' ? 'Deleting…' : 'Saving…';
    try {
      const result = await (operation === 'delete' ? api.deleteProfile(old.id) :
        old ? api.editProfile(old.id, operation) : api.addProfile(operation));
      if (!current(token)) return;
      const changedActive = old && api.profileId === old.id;
      if(operation==='delete' && startupChoice(api)==='profile:'+old.id)setStartup(api,'ask');
      if (operation === 'delete' && changedActive) remember(api, null);
      const reply = Array.isArray(result?.profiles) ? result : await api.profiles();
      if (!current(token)) return;
      data = { ...data, ...reply, max: reply.max ?? data.max,
        colors: reply.colors ?? data.colors, pictures: reply.pictures ?? data.pictures };
      const target = result?.id ?? old?.id;
      const updated = data.profiles.find(p => p.id === target);
      if (changedActive && updated && operation !== 'delete') return choose(updated);
      if (changedActive && operation === 'delete') {
        if (data.profiles.length === 1) return choose(data.profiles[0]);
        manage = false;
      }
      profiles(target);
    } catch (error) {
      if (!current(token)) return;
      if (!api.signedIn || error.code === 'profile_gone') return loadProfiles();
      submit.textContent = original;
      notice(error.message || 'Couldn’t save changes. Please try again.');
    } finally { busy = false; }
  }
  function confirmDelete(profile, cancel) {
    const remove = action('Delete', () => update(remove, profile, 'delete'), null, 'acct-danger');
    prompt('Delete ' + profile.name + '?',
      'This permanently removes their viewing history, lists, Live TV favorites and any Trakt or Simkl connection.',
      action('Cancel', cancel, null, 'primary'), remove);
    back = cancel;
  }
  function editor(profile, draft) {
    const cancel = () => profiles(profile?.id);
    const page = scene('editor', cancel);
    const preview = node('div', 'acct-preview');
    const fields = node('form', 'acct-fields');
    const input = node('input', 'acct-input');
    input.placeholder = 'Name';
    input.setAttribute('aria-label', 'Profile name');
    input.type = 'text';
    input.autocomplete = 'off';
    input.enterKeyHint = 'done';
    input.value = draft?.name ?? profile?.name ?? '';
    const colors = list(data.colors), pictures = list(data.pictures);
    const initial = profile?.pictureKey || profile?.colorKey || colors[0]?.key;
    let key = draft?.key ?? initial;
    const choices = new Map();
    function refresh() {
      const picture = pictures.find(p => p.key === key);
      const color = colors.find(c => c.key === key);
      preview.replaceChildren(portrait(input.value, color?.hex || profile?.color,
        picture?.url || (key === profile?.pictureKey ? profile?.picture : undefined)));
      for (const [value, el] of choices) el.setAttribute('aria-pressed', String(key === value));
    }
    input.oninput = refresh;
    fields.append(node('h1', '', profile ? 'Edit profile' : 'Add a profile'), input);
    function options(label, values) {
      if (!values.length) return;
      const strip = node('div', 'acct-options');
      strip.dataset.row = '';
      for (const value of values) {
        const option = node('button', 'acct-option');
        option.type = 'button';
        option.setAttribute('aria-label', label + ' ' + (value.name || value.key));
        const face = portrait(value.name, value.hex, value.url);
        if (value.hex) face.textContent = '';
        const check = node('span', 'acct-check');
        check.innerHTML = icon('check');
        option.append(face, check);
        option.onclick = () => { if (!busy) { key = value.key; refresh(); } };
        choices.set(value.key, option);
        strip.append(option);
      }
      fields.append(node('h2', '', label), strip);
    }
    options('Picture', pictures);
    options('Color', colors);
    const save = action('Save', () => {
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (!name) { notice('Enter a name.'); return focus(input); }
      const change = {};
      if (!profile || name !== profile.name) change.name = name;
      if (!profile || key !== initial) change.color = key;
      if (!Object.keys(change).length) return cancel();
      update(save, profile, change);
    }, null, 'primary');
    const actions = row(save, action('Cancel', cancel));
    if (profile && data.profiles.length > 1) {
      actions.append(action('Delete profile', () =>
        confirmDelete(profile, () => editor(profile, { name: input.value, key })), null, 'acct-delete'));
    }
    fields.onsubmit = e => { e.preventDefault(); input.blur(); focus(save); };
    fields.append(actions);
    page.append(preview, fields);
    refresh();
    focus(draft ? actions.lastElementChild : input);
  }

  function signout(cancel) {
    const yes = action('Sign out', async () => {
      busy = true;
      setStartup(api,'ask');
      yes.textContent = 'Signing out…';
      try { await api.signout(); }
      catch { if (current()) notice('Signed out on this TV. Watched could not confirm the sign-out online.'); }
      finally { busy = false; }
      if (current()) choose(null);
    }, null, 'acct-danger');
    prompt('Sign out of Watched?', 'You can sign back in with your phone at any time.',
      action('Cancel', cancel, null, 'primary'), yes);
    back = cancel;
  }
  if (!current()) return;
  if (state.mode === 'signout') return signout(goHome);
  if (!api.signedIn) return pair();
  return loadProfiles();
}
