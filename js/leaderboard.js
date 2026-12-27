// --- Score badges ---
const SCORE_BADGES = {
  '1': { label: 'ACES',    desc: n => `${n} holes-in-one. Are you even human?` },
  '2': { label: 'EAGLES',  desc: n => `${n} eagles. The leaderboard doesn\'t deserve you.` },
  '3': { label: 'BIRDIES', desc: n => `${n} birdies. Locked in and cooking.` },
  '4': { label: 'PARS',    desc: n => `${n} pars. Right down the middle, no drama.` },
  '5': { label: 'BOGEYS',  desc: n => `${n} bogeys. You saw the answer and still took 5.` },
  '6': { label: 'DOUBLES', desc: n => `${n} doubles. The last guess is always the right one.` },
  'X': { label: 'DNFs',    desc: n => `${n} DNFs. The Wordle has claimed its victim.` },
};

function showBadgeInfo(event, score, count) {
  event.stopPropagation();
  const b = SCORE_BADGES[score];
  showToast(`${b.desc(count)}`);
}

// --- Stats for a single calendar month (by absolute month key) ---
function statsForMonthKey(key, data) {
  const { year, month } = keyToYM(key);
  const md = (data || loadData()).filter(e => e.month === month && e.year === year);
  if (!md.length) return [];
  return PLAYERS.map(p => {
    const entries = md.filter(e => e.player === p);
    const scores = entries.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
    const total = scores.length ? scores.reduce((a,b)=>a+b,0) : null;
    const avg   = scores.length ? total / scores.length : null;
    return { player: p, total, avg, count: entries.length };
  }).filter(s => s.total !== null)
    .sort((a,b) => a.total !== b.total ? a.total - b.total : a.avg - b.avg);
}

// --- Pending today -------------------------------------------------------
// You don't get to sit in first place while you still owe today's puzzle.
function playersPendingToday(data) {
  const today = String(todaysPuzzleNum());
  const posted = new Set(
    (data || loadData()).filter(e => String(e.puzzleNum) === today).map(e => e.player)
  );
  return new Set(PLAYERS.filter(p => !posted.has(p)));
}

// Anyone who still owes today's puzzle sorts below everyone who has posted,
// keeping their normal order among themselves. Post your score and you snap
// straight back to your real position.
//
// If nobody has posted yet (early morning) everyone is pending, so there is
// nothing to sink them below and the order is left alone.
function rankWithPendingLast(stats, data) {
  if (!stats.length) return stats;
  const pending = playersPendingToday(data);
  if (!pending.size || pending.size === PLAYERS.length) return stats;
  return [
    ...stats.filter(s => !pending.has(s.player)),
    ...stats.filter(s =>  pending.has(s.player)),
  ];
}

// --- Season points (memoized — this was running 6x per render) ---
let _ptsCache = {};
function clearPointsCache() { _ptsCache = {}; }

function computeSeasonPoints(season) {
  const s = season || getSeason(currentSeasonId);
  if (_ptsCache[s.id]) return _ptsCache[s.id];

  const data = loadData();
  const pts = {};
  PLAYERS.forEach(p => pts[p] = 0);

  // Only completed months award points. The final month of a season now
  // counts as soon as that month is over, instead of never.
  seasonMonthKeys(s).forEach(key => {
    if (!isMonthComplete(key)) return;
    const stats = statsForMonthKey(key, data);
    if (!stats.length) return;
    pts[stats[0].player]++;
  });

  _ptsCache[s.id] = pts;
  return pts;
}

function getSeasonPoints(player, season) { return computeSeasonPoints(season)[player] || 0; }

function hasSeasonPoints(season) {
  return Object.values(computeSeasonPoints(season)).some(v => v > 0);
}

// Month-by-month winners for a season (used by Hall of Fame + Wrapped).
function seasonMonthResults(season) {
  const s = season || getSeason(currentSeasonId);
  const data = loadData();
  return seasonMonthKeys(s)
    .filter(key => isMonthComplete(key))
    .map(key => ({ key, ...keyToYM(key), stats: statsForMonthKey(key, data) }))
    .filter(r => r.stats.length > 0);
}

// --- Sparkline ---
function buildSparkline(playerScores) {
  const recent = [...playerScores].sort((a, b) => a.id - b.id).slice(-10);
  if (recent.length < 2) return '';

  const vals = recent.map(s => s.score === 'X' ? 7 : parseInt(s.score, 10));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const W = 56, H = 20;

  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * W;
    // lower score = lower y = higher on chart (better performance = line goes up)
    const y = ((v - min) / range) * (H - 6) + 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  // negative trend = recent scores lower = improving = green
  const trend = vals[vals.length - 1] - vals[0];
  const color = trend < 0 ? '#538d4e' : trend > 0 ? '#e67e22' : '#565758';
  const lastX = W;
  const lastY = ((vals[vals.length - 1] - min) / range) * (H - 6) + 3;

  return `<svg class="sparkline" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${lastX}" cy="${lastY.toFixed(1)}" r="2.5" fill="${color}"/>
  </svg>`;
}

// --- Count-up ---
function startCountUps(container) {
  const duration = 700;
  container.querySelectorAll('[data-count-up]').forEach(el => {
    const target = parseFloat(el.dataset.countUp);
    if (isNaN(target) || target === 0) return;
    const decimals = parseInt(el.dataset.decimals || '0');
    const start = performance.now();
    function tick(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = decimals ? (target * eased).toFixed(decimals) : Math.round(target * eased);
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

// --- Leaderboard ---
function toggleDist(card) {
  const isExpanding = !card.classList.contains('expanded');
  card.classList.toggle('expanded');
  if (isExpanding) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        card.querySelectorAll('.dist-bar-inner[data-width]').forEach(el => {
          el.style.width = el.dataset.width + '%';
        });
      });
    });
  } else {
    card.querySelectorAll('.dist-bar-inner').forEach(el => {
      el.style.width = '0%';
    });
  }
}

function renderLeaderboard(shouldAnimate = false) {
  const data = loadData();
  const season = getSeason(currentSeasonId);
  const { year: viewYear, month: viewMonth } = keyToYM(currentMonthKey);
  const monthData = data.filter(e => e.month === viewMonth && e.year === viewYear);

  const monthLabelEl = document.getElementById('month-label');
  const showYear = season.start.year !== season.end.year;
  monthLabelEl.textContent = showYear
    ? `${FULL_MONTHS[viewMonth].toUpperCase()} ${viewYear}`
    : FULL_MONTHS[viewMonth].toUpperCase();
  monthLabelEl.classList.toggle('current-month', currentMonthKey === todayKey());

  // Disable arrows at the season's edges.
  const prevBtn = document.getElementById('month-prev');
  const nextBtn = document.getElementById('month-next');
  if (prevBtn) prevBtn.disabled = currentMonthKey <= seasonStartKey(season);
  if (nextBtn) nextBtn.disabled = currentMonthKey >= seasonEndKey(season);

  const showSeasonPts = hasSeasonPoints(season);

  const stats = PLAYERS.map(p => {
    const entries = monthData.filter(e => e.player === p);
    const allEntries = data.filter(e => e.player === p);
    const scores = entries.map(e => e.score === 'X' ? 7 : parseInt(e.score, 10));
    const avg = scores.length ? scores.reduce((a,b)=>a+b,0)/scores.length : null;
    const total = scores.length ? scores.reduce((a,b)=>a+b,0) : null;

    const dist = {};
    ['1','2','3','4','5','6','X'].forEach(v => dist[v] = 0);
    entries.forEach(e => {
      const key = e.score === 'X' ? 'X' : String(e.score);
      dist[key] = (dist[key] || 0) + 1;
    });

    return { player: p, count: entries.length, avg, total, dist, allEntries };
  });

  stats.sort((a,b) => {
    if (a.total === null && b.total === null) return 0;
    if (a.total === null) return 1;
    if (b.total === null) return -1;
    if (a.total !== b.total) return a.total - b.total;
    return a.avg - b.avg;
  });

  // Only the live month has a "today" anyone can still owe. Finished months
  // are settled history and are never reordered.
  const isLiveMonth = currentMonthKey === todayKey();

  // rankWithPendingLast already treats "everyone owes" as a no-op, because
  // ordering by who is behind is meaningless when nobody has played. The tags
  // and the crown have to agree with it: first thing each morning, before
  // anyone has posted, the board would otherwise show no leader and five amber
  // OWES TODAY pills. The tag means "you are behind the others", so when
  // nobody is ahead there is nothing to say.
  let pending = isLiveMonth ? playersPendingToday(data) : new Set();
  if (pending.size === PLAYERS.length) pending = new Set();

  const ranked = isLiveMonth ? rankWithPendingLast(stats, data) : stats;

  const maxCount = Math.max(...ranked.map(s => s.count), 1);
  const lb = document.getElementById('leaderboard');
  lb.innerHTML = '';

  ranked.forEach((s, i) => {
    // No podium styling for anyone who still owes today's puzzle.
    const owesToday = pending.has(s.player);
    const eligible  = s.avg !== null && !owesToday;
    const isLeader = i === 0 && eligible;
    const isSilver = i === 1 && eligible;
    const isBronze = i === 2 && eligible;

    let rowClass = 'player-row';
    if (isLeader) rowClass += ' leader';
    else if (isSilver) rowClass += ' silver';
    else if (isBronze) rowClass += ' bronze';
    if (owesToday) rowClass += ' pending';
    if (!showSeasonPts) rowClass += ' no-season-pts';

    let rankLabel, medal;
    if (isLeader)      { rankLabel = '<span class="rank gold">1</span>';   medal = '<span class="medal">👑</span>'; }
    else if (isSilver) { rankLabel = '<span class="rank silver">2</span>'; medal = '<span class="medal">🥈</span>'; }
    else if (isBronze) { rankLabel = '<span class="rank bronze">3</span>'; medal = '<span class="medal">🥉</span>'; }
    else               { rankLabel = `<span class="rank">${i+1}</span>`;   medal = ''; }

    const avgClass = 'stat-val';
    const barWidth = s.count ? Math.round((s.count / maxCount) * 100) : 0;
    const sparklineHTML = buildSparkline(s.allEntries);
    const seasonPts = getSeasonPoints(s.player, season);

    const seasonPtsCol = showSeasonPts ? `
      <div class="stat-col">
        <div class="stat-val" data-count-up="${seasonPts}">0</div>
        <div class="stat-label">season pts</div>
      </div>` : '';

    const maxDistCount = Math.max(...Object.values(s.dist), 1);
    const distBars = ['1','2','3','4','5','6','X'].map(v => {
      const count = s.dist[v] || 0;
      const w = Math.round((count / maxDistCount) * 100);
      const labelClass = v === 'X' ? 'score-X' : `score-${v}`;
      return `<div class="dist-bar-row">
        <span class="dist-score-label ${labelClass}">${v}</span>
        <div class="dist-bar-bg">
          <div class="dist-bar-inner" data-score="${v}" data-width="${w}" style="width:0%"></div>
        </div>
        <span class="dist-count">${count}</span>
      </div>`;
    }).join('');

    const card = document.createElement('div');
    card.className = 'player-card';
    if (shouldAnimate) {
      card.style.animation = `rowSlideIn 0.4s ease both`;
      card.style.animationDelay = `${i * 65}ms`;
    }
    card.addEventListener('click', () => toggleDist(card));

    const badgesHTML = ['1','2','3','4','5','6','X']
      .filter(v => (s.dist[v] || 0) >= 12)
      .map(v => {
        const count = s.dist[v];
        const b = SCORE_BADGES[v];
        return `<span class="score-badge score-badge-${v}" onclick="showBadgeInfo(event,'${v}',${count})">${count} ${b.label}</span>`;
      }).join('');

    const pendingHTML = owesToday
      ? `<span class="pending-tag" title="Ranked last until today's Wordle is posted">OWES TODAY</span>`
      : '';

    card.innerHTML = `
      <div class="${rowClass}">
        ${rankLabel}
        <div class="player-name">
          ${medal}
          ${avatarImgHTML(s.player, 'player-avatar', true)}
          <div class="name-main">
            <span class="player-name-text" onclick="openProfile('${s.player}', event)">${s.player}</span>
            ${pendingHTML}
            ${badgesHTML}
          </div>
          <div class="name-right">
            ${sparklineHTML}
            <span class="expand-icon">▾</span>
          </div>
        </div>
        <div class="stat-col">
          <div class="${avgClass}" ${s.avg !== null ? `data-count-up="${s.avg.toFixed(2)}" data-decimals="2"` : ''}>${s.avg !== null ? '0.00' : '—'}</div>
          <div class="stat-label">avg</div>
        </div>
        <div class="stat-col">
          <div class="stat-val" ${s.total !== null ? `data-count-up="${s.total}"` : ''}>${s.total !== null ? '0' : '—'}</div>
          <div class="stat-label">total</div>
        </div>
        <div class="stat-col">
          <div class="stat-val" data-count-up="${s.count}">0</div>
          <div class="stat-label">games</div>
        </div>
        ${seasonPtsCol}
        <div class="score-bar-wrap">
          <div class="score-bar"><div class="score-bar-fill" data-width="${barWidth}" style="width:0%"></div></div>
        </div>
      </div>
      <div class="dist-panel">
        <div class="dist-title">Score Distribution — ${FULL_MONTHS[viewMonth]} ${viewYear}</div>
        ${distBars}
      </div>
    `;

    lb.appendChild(card);
  });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      lb.querySelectorAll('.score-bar-fill[data-width]').forEach(el => {
        el.style.width = el.dataset.width + '%';
      });
      startCountUps(lb);
    });
  });
}

// --- Season section ---
function isSeasonComplete(s) { return isMonthComplete(seasonEndKey(s)); }

function renderPrizeSection() {
  const season = getSeason(currentSeasonId);
  const pts = computeSeasonPoints(season);
  const maxPts = Math.max(...Object.values(pts));
  const isAnyPts = maxPts > 0;
  const complete = isSeasonComplete(season);

  const sorted = [...PLAYERS].sort((a, b) => pts[b] - pts[a]);

  const chipsHTML = sorted.map(p => {
    const isLeading = isAnyPts && pts[p] === maxPts;
    const crown = isLeading ? `<span class="season-chip-crown">${complete ? '🏆' : '👑'}</span>` : '';
    return `<div class="season-chip${isLeading ? ' leading' : ''}">
      ${avatarImgHTML(p, 'player-avatar player-avatar-sm')}
      <div class="season-chip-info">
        <div class="season-chip-name">${p.toUpperCase()}</div>
        <div class="season-chip-pts">${pts[p]}</div>
      </div>
      ${crown}
    </div>`;
  }).join('');

  // Season switcher — newest first
  const tabsHTML = [...SEASONS].reverse().map(s => {
    const active = s.id === currentSeasonId;
    const live = !isSeasonComplete(s) && s.id === activeSeason().id;
    return `<button class="season-tab${active ? ' active' : ''}" onclick="switchSeason(${s.id})">
      ${s.name}${live ? '<span class="season-live-dot"></span>' : ''}
    </button>`;
  }).join('');

  const champ = complete && isAnyPts ? sorted[0] : null;
  const champsTied = champ ? sorted.filter(p => pts[p] === maxPts) : [];

  const statusHTML = complete
    ? `<div class="season-final">
         <div class="season-final-label">FINAL · ${seasonLabel(season).toUpperCase()}</div>
         <div class="season-final-champ">
           ${champsTied.length > 1
             ? `🏆 ${champsTied.map(p => p.toUpperCase()).join(' & ')} SHARE IT`
             : `🏆 ${champ ? champ.toUpperCase() : '—'} WINS THE SEASON`}
         </div>
         <button class="wrapped-cta" onclick="openWrapped(${season.id})">
           ✨ VIEW ${season.name} WRAPPED →
         </button>
       </div>`
    : `<div class="season-progress">
         <span class="season-range">${seasonLabel(season).toUpperCase()}</span>
         <span class="season-months-left">${monthsRemaining(season)}</span>
       </div>`;

  document.getElementById('season-section').innerHTML = `
    <div class="season-tabs">${tabsHTML}</div>
    <div class="season-header">
      <div class="season-label">SEASON STANDINGS</div>
      <div class="season-prize-badge">💰 $100 GRAND PRIZE</div>
    </div>
    <div class="season-chips">${chipsHTML}</div>
    ${statusHTML}
  `;
}

function monthsRemaining(season) {
  const left = seasonMonthKeys(season).filter(k => !isMonthComplete(k)).length;
  if (left === 0) return 'season over';
  if (left === 1) return 'final month';
  return `${left} months to play`;
}

function switchSeason(id) {
  currentSeasonId = id;
  const s = getSeason(id);
  // Land on the current month if we're in this season, else its last month.
  currentMonthKey = (todayKey() >= seasonStartKey(s) && todayKey() <= seasonEndKey(s))
    ? todayKey()
    : seasonEndKey(s);
  renderLeaderboard(true);
  renderPrizeSection();
}

function changeMonth(dir) {
  const s = getSeason(currentSeasonId);
  currentMonthKey = Math.max(seasonStartKey(s), Math.min(seasonEndKey(s), currentMonthKey + dir));
  renderLeaderboard(true);
  renderPrizeSection();
}
