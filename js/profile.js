// --- Character builder config ---
const CHAR_BUILDER = {
  skinColor: {
    label: 'Skin',
    type: 'color',
    opts: ['f2d3b1','ecad80','9e5622','763900','edb98a','d78774','ae5d29','614335'],
  },
  hair: {
    label: 'Hair',
    type: 'style',
    opts: ['long01','long02','long03','long04','long05','long06','long07','long08',
           'long09','long10','long11','long12','long13','long14','long15','long16',
           'long17','long18','long19','long20','long21','long22','long23','long24',
           'long25','long26','short01','short02','short03','short04','short05',
           'short06','short07','short08','short09','short10','short11','short12',
           'short13','short14','short15','short16','short17','short18','short19'],
  },
  hairColor: {
    label: 'Hair Color',
    type: 'color',
    opts: ['0e0e0e','562306','6a4e35','796a45','b9a05f','e5d7a3','afafaf',
           'ac6511','cb6820','ab2a18','3eac2c','85c2c6','dba3be','592454'],
  },
  eyes: {
    label: 'Eyes',
    type: 'style',
    opts: ['variant01','variant02','variant03','variant04','variant05','variant06',
           'variant07','variant08','variant09','variant10','variant11','variant12',
           'variant13','variant14','variant15','variant16','variant17','variant18',
           'variant19','variant20','variant21','variant22','variant23','variant24',
           'variant25','variant26'],
  },
  eyebrows: {
    label: 'Eyebrows',
    type: 'style',
    opts: ['variant01','variant02','variant03','variant04','variant05','variant06',
           'variant07','variant08','variant09','variant10','variant11','variant12',
           'variant13','variant14','variant15'],
  },
  mouth: {
    label: 'Mouth',
    type: 'style',
    opts: ['variant01','variant02','variant03','variant04','variant05','variant06',
           'variant07','variant08','variant09','variant10','variant11','variant12',
           'variant13','variant14','variant15','variant16','variant17','variant18',
           'variant19','variant20','variant21','variant22','variant23','variant24',
           'variant25','variant26','variant27','variant28','variant29','variant30'],
  },
  earrings: {
    label: 'Earrings',
    type: 'style',
    opts: ['none','variant01','variant02','variant03','variant04','variant05','variant06'],
  },
  glasses: {
    label: 'Glasses',
    type: 'style',
    opts: ['none','variant01','variant02','variant03','variant04','variant05'],
  },
  backgroundColor: {
    label: 'Background',
    type: 'color',
    opts: ['transparent','b6e3f4','c0aede','d1d4f9','ffd5dc','ffdfbf','1a1a1b','121213'],
  },
};

// Array-type params that need [] notation in the DiceBear v9 API
const ARRAY_PARAMS = new Set(['skinColor','hair','hairColor','eyes','eyebrows','mouth',
                              'earrings','glasses','backgroundColor']);

// --- Cross-device avatar cache ---
let _avatarCache = {};

let _avatarsLoaded = false;

async function loadAvatars() {
  try {
    const { data, error } = await supabase.from('avatars').select('player, config');
    if (error) {
      // This used to be swallowed by an empty catch, so a failure here was
      // indistinguishable from everyone genuinely having a default avatar.
      console.warn('[avatars] load failed:', error.message);
      return false;
    }
    // An RLS-protected table returns an EMPTY ARRAY, not an error, to a role
    // with no matching policy. [] is truthy, so the previous version marked
    // avatars as loaded with an empty cache and silently rendered defaults --
    // the same class of bug as the empty catch it replaced.
    if (data && !data.length) {
      console.warn('[avatars] query returned 0 rows. If this only happens ' +
                   'while signed in, the avatars table has RLS enabled with ' +
                   'no policy for the authenticated role.');
      return false;
    }
    if (data) {
      data.forEach(row => { _avatarCache[row.player] = row.config; });
      _avatarsLoaded = true;
      // renderAll, not just the leaderboard: avatars appear in several views
      // and whichever render happened to run first would otherwise keep the
      // default DiceBear seed.
      if (typeof renderAll === 'function') renderAll(); else renderLeaderboard();
      return true;
    }
  } catch (e) {
    console.warn('[avatars] load threw:', e && e.message);
  }
  return false;
}

// Called after any data refetch: if avatars arrived first, the re-render
// already has them; if they have not arrived yet, fetch them now.
function ensureAvatars() {
  if (!_avatarsLoaded) loadAvatars();
}

// --- Avatar helpers ---
function getPlayerAvatar(player) {
  if (_avatarCache[player]) return _avatarCache[player];
  try {
    const s = localStorage.getItem(`wordleAvatar_${player}`);
    if (s) return JSON.parse(s);
  } catch(e) {}
  return { style: 'adventurer', seed: player.toLowerCase(), attrs: {} };
}

function getAvatarUrl(player) {
  const config = getPlayerAvatar(player);
  return _buildDiceBearUrl(config.attrs || {}, config.seed || player.toLowerCase());
}

function _buildDiceBearUrl(attrs, seed) {
  const params = new URLSearchParams({ seed: seed || 'default' });
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (!v) return;
    if (k === 'earrings') {
      if (v === 'none') { params.append('earringsProbability', '0'); return; }
      params.append('earrings[]', v);
      params.append('earringsProbability', '100');
      return;
    }
    if (k === 'glasses') {
      if (v === 'none') { params.append('glassesProbability', '0'); return; }
      params.append('glasses[]', v);
      params.append('glassesProbability', '100');
      return;
    }
    if (ARRAY_PARAMS.has(k)) {
      if (v === 'transparent') return;
      params.append(k + '[]', v);
    } else {
      params.append(k, v);
    }
  });
  return `https://api.dicebear.com/9.x/adventurer/svg?${params}`;
}

function avatarImgHTML(player, className = 'player-avatar', clickable = false) {
  const url = getAvatarUrl(player);
  const color = PLAYER_COLORS[player] || '#555';
  const clickAttr = clickable
    ? `onclick="openProfile('${player}', event)" title="View ${player}'s profile" style="background:${color};cursor:pointer"`
    : `style="background:${color}"`;
  return `<div class="${className}" ${clickAttr}>
    <img src="${url}" class="avatar-img" alt="${player[0]}" onerror="this.remove()">
    <span class="avatar-fallback">${player[0]}</span>
  </div>`;
}

// --- Profile overlay ---
let _profilePlayer = null;

function openProfile(player, event) {
  if (event) event.stopPropagation();
  _profilePlayer = player;
  renderProfileContent(player);
  document.getElementById('profile-overlay').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeProfile() {
  document.getElementById('profile-overlay').classList.remove('active');
  document.body.style.overflow = '';
}

function renderProfileContent(player) {
  const data = loadData();
  const now = new Date();
  const isMe = player === localStorage.getItem('wordlePlayer');
  const color = PLAYER_COLORS[player] || '#f5c518';

  const all = data.filter(e => e.player === player);
  const allS = all.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
  const allAvg = allS.length ? allS.reduce((a,b)=>a+b,0)/allS.length : null;

  const curr = all.filter(e => e.month === now.getMonth() && e.year === now.getFullYear());
  const currS = curr.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
  const currTotal = currS.length ? currS.reduce((a,b)=>a+b,0) : null;
  const currAvg = currS.length ? currTotal/currS.length : null;

  const viewSeason = getSeason(currentSeasonId);
  const sKeys = seasonMonthKeys(viewSeason);

  let bestM = null, bestA = Infinity, worstM = null, worstA = -Infinity;
  sKeys.forEach(key => {
    const { year, month } = keyToYM(key);
    const me = all.filter(e => e.month === month && e.year === year);
    if (!me.length) return;
    const ms = me.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
    const ma = ms.reduce((a,b)=>a+b,0)/ms.length;
    if (ma < bestA) { bestA = ma; bestM = month; }
    if (ma > worstA) { worstA = ma; worstM = month; }
  });

  // Same first-place rule as the leaderboard, so the two never disagree.
  const rankStats = rankWithPendingLast(
    PLAYERS.map(p => {
      const pe = data.filter(e => e.player === p && e.month === now.getMonth() && e.year === now.getFullYear());
      const ps = pe.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
      const pt = ps.length ? ps.reduce((a,b)=>a+b,0) : null;
      return { player: p, total: pt, avg: ps.length ? pt/ps.length : null };
    }).filter(s => s.total !== null).sort((a,b) => a.total !== b.total ? a.total-b.total : a.avg-b.avg),
    data
  );
  const rank = rankStats.findIndex(s => s.player === player) + 1;

  const dist = {};
  ['1','2','3','4','5','6','X'].forEach(v => dist[v] = 0);
  all.forEach(e => { const k = e.score === 'X' ? 'X' : String(e.score); dist[k]++; });
  const maxDist = Math.max(...Object.values(dist), 1);

  const trend = sKeys.filter(k => k <= todayKey()).map(key => {
    const { year, month } = keyToYM(key);
    const me = all.filter(e => e.month === month && e.year === year);
    const ms = me.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
    return { m: month, avg: ms.length ? ms.reduce((a,b)=>a+b,0)/ms.length : null };
  });

  document.getElementById('profile-avatar-img').src = getAvatarUrl(player);
  const nameEl = document.getElementById('profile-name');
  nameEl.textContent = player.toUpperCase();
  nameEl.style.color = color;
  document.getElementById('profile-avatar-edit-btn').style.display = isMe ? '' : 'none';
  document.getElementById('profile-rank').textContent = rank > 0 ? `#${rank} THIS MONTH` : 'NO SCORES YET';

  document.getElementById('profile-stats-grid').innerHTML = [
    { v: allS.length,                                                           label: 'ALL-TIME GAMES' },
    { v: allAvg ? allAvg.toFixed(2) : '—',                                     label: 'ALL-TIME AVG'   },
    { v: currS.length || '—',                                                   label: 'THIS MONTH'     },
    { v: currAvg ? currAvg.toFixed(2) : '—',                                   label: 'MONTH AVG'      },
    { v: bestM  !== null ? FULL_MONTHS[bestM].slice(0,3).toUpperCase()  : '—', label: 'BEST MONTH'     },
    { v: worstM !== null ? FULL_MONTHS[worstM].slice(0,3).toUpperCase() : '—', label: 'WORST MONTH'    },
  ].map(s => `<div class="pstat"><div class="pstat-val">${s.v}</div><div class="pstat-label">${s.label}</div></div>`).join('');

  document.getElementById('profile-dist').innerHTML = ['1','2','3','4','5','6','X'].map(v => {
    const c = dist[v] || 0;
    const w = Math.round((c/maxDist)*100);
    return `<div class="dist-bar-row">
      <span class="dist-score-label ${v === 'X' ? 'score-X' : 'score-'+v}">${v}</span>
      <div class="dist-bar-bg"><div class="dist-bar-inner" style="width:${w}%"></div></div>
      <span class="dist-count">${c}</span>
    </div>`;
  }).join('');

  document.getElementById('profile-monthly').innerHTML = trend.map(t => {
    const barH = t.avg !== null ? Math.max(4, Math.round((t.avg/7)*60)) : 0;
    const bc = !t.avg ? 'var(--border)' : t.avg <= 3.5 ? 'var(--green)' : t.avg <= 5 ? 'var(--yellow)' : '#e74c3c';
    return `<div class="monthly-bar-col">
      <div class="monthly-bar-wrap"><div class="monthly-bar" style="height:${barH}px;background:${bc}"></div></div>
      <div class="monthly-bar-label">${FULL_MONTHS[t.m].slice(0,3).toUpperCase()}</div>
    </div>`;
  }).join('');
}

// --- Character builder (avatar picker) ---
let _pickerPlayer  = null;
let _activeAttr    = 'skinColor';
let _builderState  = { seed: '', attrs: {} };

function openAvatarPicker() {
  _pickerPlayer = _profilePlayer;
  const saved = getPlayerAvatar(_pickerPlayer);
  _builderState = { seed: saved.seed || _pickerPlayer.toLowerCase(), attrs: { ...(saved.attrs || {}) } };
  _activeAttr = 'skinColor';
  _renderBuilder();
  document.getElementById('avatar-picker-overlay').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeAvatarPicker() {
  document.getElementById('avatar-picker-overlay').classList.remove('active');
  // keep body lock — profile is still open
}

function _renderBuilder() {
  document.getElementById('avatar-preview-img').src = _buildDiceBearUrl(_builderState.attrs, _builderState.seed);

  // attribute tabs
  document.getElementById('builder-attr-tabs').innerHTML = Object.entries(CHAR_BUILDER).map(([key, def]) =>
    `<button class="builder-attr-tab ${key === _activeAttr ? 'active' : ''}" onclick="selectBuilderAttr('${key}')">${def.label}</button>`
  ).join('');

  // options panel
  const def = CHAR_BUILDER[_activeAttr];
  const current = _builderState.attrs[_activeAttr] || '';

  if (def.type === 'color') {
    document.getElementById('builder-options').innerHTML = def.opts.map(v => {
      const hex = v === 'transparent' ? 'transparent' : '#' + v;
      const border = v === 'transparent' ? '2px dashed var(--text3)' : '';
      const selected = current === v;
      return `<div class="color-swatch ${selected ? 'selected' : ''}" style="background:${hex};${border ? 'border:' + border : ''}"
        onclick="selectBuilderOption('${v}')">${selected ? '<span class="swatch-check">✓</span>' : ''}</div>`;
    }).join('');
  } else {
    document.getElementById('builder-options').innerHTML = def.opts.map(v => {
      const isNone = v === 'none';
      const previewAttrs = { ..._builderState.attrs, [_activeAttr]: v };
      const url = isNone ? null : _buildDiceBearUrl(previewAttrs, _builderState.seed);
      const selected = (current === v) || (!current && isNone);
      if (isNone) {
        return `<div class="style-option ${selected ? 'selected' : ''} style-option-none" onclick="selectBuilderOption('${v}')">
          <span>NONE</span>
        </div>`;
      }
      return `<div class="style-option ${selected ? 'selected' : ''}" onclick="selectBuilderOption('${v}')">
        <img src="${url}" class="style-option-img" alt="" loading="lazy">
      </div>`;
    }).join('');
  }
}

function selectBuilderAttr(key) {
  _activeAttr = key;
  _renderBuilder();
}

function selectBuilderOption(value) {
  _builderState.attrs[_activeAttr] = value;
  _renderBuilder();
}

function randomizeSeed() {
  _builderState.seed = Math.random().toString(36).slice(2, 10);
  _renderBuilder();
}

async function saveAvatar(btn) {
  if (!_pickerPlayer) return;
  if (btn) { btn.textContent = 'SAVING...'; btn.disabled = true; }
  const config = { style: 'adventurer', seed: _builderState.seed, attrs: _builderState.attrs };

  // save to localStorage immediately
  localStorage.setItem(`wordleAvatar_${_pickerPlayer}`, JSON.stringify(config));
  _avatarCache[_pickerPlayer] = config;

  // sync to Supabase for cross-device
  try {
    await supabase.from('avatars').upsert(
      { player: _pickerPlayer, config, updated_at: new Date().toISOString() },
      { onConflict: 'player' }
    );
  } catch(e) {}

  if (btn) { btn.textContent = 'SAVED! ✓'; }
  setTimeout(() => closeAvatarPicker(), 600);
  renderProfileContent(_pickerPlayer);
  document.getElementById('profile-avatar-img').src = getAvatarUrl(_pickerPlayer);
  renderLeaderboard();
}

// --- Hall of Fame ---
function renderHallOfFame() {
  const container = document.getElementById('hof-list');
  // Every completed month across every season, oldest first.
  const entries = SEASONS.flatMap(s =>
    seasonMonthResults(s).map(r => ({ m: r.month, y: r.year, stats: r.stats, season: s }))
  );

  if (!entries.length) {
    container.innerHTML = '<div class="hof-empty">No completed months yet — check back next month.</div>';
    return;
  }

  container.innerHTML = [...entries].reverse().map(({ m, y, stats, season }) => {
    const winner = stats[0];
    const runnerUp = stats[1] || null;
    const wc = PLAYER_COLORS[winner.player] || '#f5c518';
    const rc = runnerUp ? (PLAYER_COLORS[runnerUp.player] || '#aaa') : null;

    const runnerHTML = runnerUp ? `
      <div class="hof-podium-runner">
        <div class="hof-medal">🥈</div>
        ${avatarImgHTML(runnerUp.player, 'player-avatar player-avatar-md')}
        <div class="hof-podium-name hof-podium-name-sm" style="color:${rc}">${runnerUp.player.toUpperCase()}</div>
        <div class="hof-podium-stats">${runnerUp.total} pts</div>
      </div>` : '';

    return `<div class="hof-card">
      <div class="hof-month-label">
        ${FULL_MONTHS[m].toUpperCase()} ${y}
        <span class="hof-season-tag">${season.name}</span>
      </div>
      <div class="hof-podium">
        <div class="hof-podium-winner">
          <div class="hof-trophy">🏆</div>
          ${avatarImgHTML(winner.player, 'player-avatar player-avatar-xl')}
          <div class="hof-podium-name hof-podium-name-lg" style="color:${wc}">${winner.player.toUpperCase()}</div>
          <div class="hof-podium-stats">${winner.total} pts · ${winner.avg.toFixed(2)} avg</div>
        </div>
        ${runnerHTML}
      </div>
    </div>`;
  }).join('');
}

// --- Wall of Shame ---
function renderWallOfShame() {
  const container = document.getElementById('wos-list');
  const entries = [];

  SEASONS.forEach(s => {
    seasonMonthResults(s).forEach(({ month, year, stats }) => {
      // last place = highest total (worst score). check if 4th ties with 5th
      const last = stats[stats.length - 1];
      const secondLast = stats.length >= 2 ? stats[stats.length - 2] : null;
      const losers = (secondLast && secondLast.total === last.total)
        ? [secondLast, last]
        : [last];
      entries.push({ m: month, y: year, losers, season: s });
    });
  });

  if (!entries.length) {
    container.innerHTML = '<div class="wos-empty">No completed months yet — check back next month.</div>';
    return;
  }

  container.innerHTML = [...entries].reverse().map(({ m, y, losers, season }) => {
    const losersHTML = losers.map(s => {
      const c = PLAYER_COLORS[s.player] || '#e74c3c';
      const avId = `wos-av-${s.player}-${y}-${m}`;
      return `<div class="wos-loser">
        <div class="wos-skull">💀</div>
        <div id="${avId}" class="wos-avatar-wrap">
          ${avatarImgHTML(s.player, 'player-avatar player-avatar-xl')}
        </div>
        <div class="wos-loser-name" style="color:${c}">${s.player.toUpperCase()}</div>
        <div class="wos-loser-stats">${s.total} pts · ${s.avg.toFixed(2)} avg</div>
        <button class="wos-throw-btn"
          onmousedown="startThrowing('${avId}',this)" onmouseup="stopThrowing()" onmouseleave="stopThrowing()"
          ontouchstart="startThrowing('${avId}',this);event.preventDefault()" ontouchend="stopThrowing()">
          🍅 THROW
        </button>
      </div>`;
    }).join('');

    return `<div class="wos-card">
      <div class="wos-month-label">
        ${FULL_MONTHS[m].toUpperCase()} ${y}
        <span class="hof-season-tag">${season.name}</span>
      </div>
      <div class="wos-losers">${losersHTML}</div>
    </div>`;
  }).join('');
}

// --- Tomato Throwing ---
let _throwInterval = null;

function startThrowing(avatarId, btn) {
  throwTomato(avatarId, btn);
  _throwInterval = setInterval(() => throwTomato(avatarId, btn), 220);
}

function stopThrowing() {
  clearInterval(_throwInterval);
  _throwInterval = null;
}

function throwTomato(avatarId, btn) {
  const avatarEl = document.getElementById(avatarId);
  if (!avatarEl) return;

  const btnRect = btn.getBoundingClientRect();
  const avRect  = avatarEl.getBoundingClientRect();

  const startX = btnRect.left + btnRect.width  / 2;
  const startY = btnRect.top  + btnRect.height / 2;
  const endX   = avRect.left  + avRect.width   / 2;
  const endY   = avRect.top   + avRect.height  / 2;

  const peakX = (startX + endX) / 2 + (Math.random() - 0.5) * 28;
  const peakY = Math.min(startY, endY) - 55 - Math.random() * 45;
  const rot   = 240 + Math.random() * 180;

  const tomato = document.createElement('div');
  tomato.className = 'tomato-projectile';
  tomato.textContent = '🍅';
  document.body.appendChild(tomato);

  const anim = tomato.animate([
    { left: startX + 'px', top: startY + 'px', transform: 'translate(-50%,-50%) scale(1) rotate(0deg)',         easing: 'ease-out' },
    { left: peakX  + 'px', top: peakY  + 'px', transform: `translate(-50%,-50%) scale(1.3) rotate(${rot*.5}deg)`, easing: 'ease-in'  },
    { left: endX   + 'px', top: endY   + 'px', transform: `translate(-50%,-50%) scale(0.5) rotate(${rot}deg)` },
  ], { duration: 380 + Math.random() * 140, fill: 'forwards' });

  anim.onfinish = () => {
    tomato.remove();
    splatAt(endX, endY, avRect.width, avatarEl);
  };
}

function splatAt(cx, cy, avSize, avatarEl) {
  // shake the avatar
  avatarEl.animate([
    { transform: 'translate(-4px,3px) rotate(-3deg)' },
    { transform: 'translate(4px,-2px) rotate(2deg)'  },
    { transform: 'translate(-2px,2px) rotate(-1deg)' },
    { transform: 'translate(0,0) rotate(0deg)'       },
  ], { duration: 280, easing: 'ease-out' });

  const splat = document.createElement('div');
  splat.className = 'tomato-splat';
  splat.style.left   = cx + 'px';
  splat.style.top    = cy + 'px';
  splat.style.width  = avSize * 0.82 + 'px';
  splat.style.height = avSize * 0.82 + 'px';
  document.body.appendChild(splat);

  const drips = 6 + Math.floor(Math.random() * 5);
  for (let i = 0; i < drips; i++) {
    const drip  = document.createElement('div');
    drip.className = 'tomato-drip';
    const angle = (Math.PI * 2 / drips) * i + (Math.random() - 0.5) * 0.5;
    const dist  = avSize * 0.42 + Math.random() * avSize * 0.22;
    const dSize = 5 + Math.random() * 8;
    drip.style.width  = dSize + 'px';
    drip.style.height = dSize + 'px';
    drip.style.left   = `calc(50% + ${Math.cos(angle) * dist}px)`;
    drip.style.top    = `calc(50% + ${Math.sin(angle) * dist}px)`;
    splat.appendChild(drip);
  }

  setTimeout(() => {
    splat.style.transition = 'opacity 0.5s ease';
    splat.style.opacity = '0';
    setTimeout(() => splat.remove(), 500);
  }, 1300);
}
