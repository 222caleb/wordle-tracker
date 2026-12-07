// =========================================================================
// SEASON WRAPPED — Spotify-Wrapped-style story cards for a finished season
// =========================================================================

// Wordle #0 = 2021-06-19 (verified against this league's own data:
// Nov 1 2026 = #1961, Dec 7 2026 = #1997). Lets us date any puzzle exactly.
const WORDLE_EPOCH = Date.UTC(2021, 5, 19);

function puzzleDate(n) {
  return new Date(WORDLE_EPOCH + Number(n) * 86400000);
}

function puzzleDateLabel(n) {
  const d = puzzleDate(n);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

const scoreVal = e => e.score === 'X' ? 7 : parseInt(e.score, 10);

// --- Stat engine ----------------------------------------------------------
function buildWrappedStats(player, season) {
  const all = seasonScores(season, loadData());
  const mine = all.filter(e => e.player === player);
  const vals = mine.map(scoreVal);

  const games = vals.length;
  const totalGuesses = vals.reduce((a, b) => a + b, 0);
  const avg = games ? totalGuesses / games : 0;

  // Field average across everyone in the season
  const fieldVals = all.map(scoreVal);
  const fieldAvg = fieldVals.length ? fieldVals.reduce((a, b) => a + b, 0) / fieldVals.length : 0;

  // Distribution
  const dist = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, 'X': 0 };
  mine.forEach(e => { dist[e.score === 'X' ? 'X' : String(e.score)]++; });
  const favourite = Object.entries(dist)
    .filter(([k]) => k !== 'X')
    .sort((a, b) => b[1] - a[1])[0];

  // How many days the league actually played
  const leagueDays = new Set(all.map(e => String(e.puzzleNum))).size;

  // Best day: lowest score, tie broken by how far below the field you were
  const byPuzzle = {};
  all.forEach(e => {
    const k = String(e.puzzleNum);
    (byPuzzle[k] = byPuzzle[k] || []).push(e);
  });
  const dayAvg = k => {
    const g = byPuzzle[k] || [];
    return g.length ? g.map(scoreVal).reduce((a, b) => a + b, 0) / g.length : 0;
  };

  const ranked = [...mine].sort((a, b) => {
    const d = scoreVal(a) - scoreVal(b);
    if (d !== 0) return d;
    return (dayAvg(String(b.puzzleNum)) - scoreVal(b)) - (dayAvg(String(a.puzzleNum)) - scoreVal(a));
  });
  const bestDay = ranked[0] || null;

  // Longest streak of solved puzzles (no X), walked in puzzle order
  const ordered = [...mine].sort((a, b) => Number(a.puzzleNum) - Number(b.puzzleNum));
  let streak = 0, bestStreak = 0, prevNum = null;
  ordered.forEach(e => {
    const n = Number(e.puzzleNum);
    const consecutive = prevNum === null || n === prevNum + 1;
    streak = (e.score !== 'X' && consecutive) ? streak + 1 : (e.score !== 'X' ? 1 : 0);
    if (streak > bestStreak) bestStreak = streak;
    prevNum = n;
  });

  // Head-to-head on shared puzzles
  const myByPuzzle = {};
  mine.forEach(e => { myByPuzzle[String(e.puzzleNum)] = scoreVal(e); });
  const h2h = PLAYERS.filter(p => p !== player).map(opp => {
    let w = 0, l = 0, t = 0;
    all.filter(e => e.player === opp).forEach(e => {
      const k = String(e.puzzleNum);
      if (!(k in myByPuzzle)) return;
      const d = myByPuzzle[k] - scoreVal(e);
      if (d < 0) w++; else if (d > 0) l++; else t++;
    });
    return { opp, w, l, t, played: w + l + t, diff: w - l };
  }).filter(r => r.played > 0).sort((a, b) => b.diff - a.diff);

  // Monthly placements across completed months
  const placements = seasonMonthResults(season).map(r => {
    const idx = r.stats.findIndex(s => s.player === player);
    return { month: r.month, year: r.year, place: idx === -1 ? null : idx + 1, of: r.stats.length };
  });
  const wins = placements.filter(p => p.place === 1).length;

  // Best / worst month by average
  let bestMonth = null, worstMonth = null;
  seasonMonthKeys(season).forEach(key => {
    const { year, month } = keyToYM(key);
    const me = mine.filter(e => e.month === month && e.year === year);
    if (!me.length) return;
    const a = me.map(scoreVal).reduce((x, y) => x + y, 0) / me.length;
    if (!bestMonth  || a < bestMonth.avg)  bestMonth  = { month, year, avg: a, games: me.length };
    if (!worstMonth || a > worstMonth.avg) worstMonth = { month, year, avg: a, games: me.length };
  });

  const pts = computeSeasonPoints(season);
  const standings = [...PLAYERS]
    .map(p => ({ player: p, pts: pts[p] || 0 }))
    .sort((a, b) => b.pts - a.pts);

  return {
    player, season, games, totalGuesses, avg, fieldAvg, dist, favourite,
    leagueDays, bestDay, bestDayField: bestDay ? dayAvg(String(bestDay.puzzleNum)) : 0,
    fails: dist.X, bestStreak, h2h, placements, wins, bestMonth, worstMonth, standings,
    champion: standings[0], shared: standings.filter(s => s.pts === standings[0].pts),
  };
}

// --- Card builders --------------------------------------------------------
function buildWrappedCards(player, season) {
  const s = buildWrappedStats(player, season);
  const color = PLAYER_COLORS[player] || '#f5c518';
  const cards = [];
  const pct = n => Math.round(n * 100);

  // 1 — Intro
  cards.push({
    bg: 'linear-gradient(160deg,#1a1a1b 0%,#2d2a4a 55%,#4a2d5e 100%)',
    html: `
      <div class="wr-tiles">
        ${['#3a3a3c','#538d4e','#b59f3b','#538d4e','#538d4e']
          .map((c, i) => `<div class="wr-tile" style="background:${c};animation-delay:${i * 90}ms"></div>`).join('')}
      </div>
      <div class="wr-kicker">${season.name} WRAPPED</div>
      <div class="wr-hero">${seasonLabel(season).toUpperCase()}</div>
      <div class="wr-sub">Let's see how you did, <strong style="color:${color}">${player}</strong>.</div>
      <div class="wr-hint">tap to begin →</div>`,
  });

  // 2 — Volume
  cards.push({
    bg: 'linear-gradient(160deg,#10231a 0%,#1d4a33 60%,#2f7a4f 100%)',
    html: `
      <div class="wr-kicker">YOU SHOWED UP</div>
      <div class="wr-bignum">${s.games}</div>
      <div class="wr-biglabel">puzzles played</div>
      <div class="wr-sub">
        That's <strong>${s.totalGuesses.toLocaleString()}</strong> guesses across
        <strong>${s.leagueDays}</strong> days of family Wordle.
      </div>
      <div class="wr-meter"><div class="wr-meter-fill" style="width:${pct(s.games / Math.max(s.leagueDays, 1))}%"></div></div>
      <div class="wr-meterlabel">${pct(s.games / Math.max(s.leagueDays, 1))}% attendance</div>`,
  });

  // 3 — Average vs field
  const beatField = s.avg < s.fieldAvg;
  cards.push({
    bg: beatField
      ? 'linear-gradient(160deg,#0f2030 0%,#1b4a63 60%,#2b7d8f 100%)'
      : 'linear-gradient(160deg,#2b1410 0%,#5e2a1c 60%,#8f4a2b 100%)',
    html: `
      <div class="wr-kicker">YOUR AVERAGE</div>
      <div class="wr-bignum">${s.avg.toFixed(2)}</div>
      <div class="wr-biglabel">guesses per puzzle</div>
      <div class="wr-compare">
        <div class="wr-compare-row"><span>You</span><strong style="color:${color}">${s.avg.toFixed(2)}</strong></div>
        <div class="wr-compare-row"><span>The family</span><strong>${s.fieldAvg.toFixed(2)}</strong></div>
      </div>
      <div class="wr-sub">${beatField
        ? `You beat the family average by <strong>${(s.fieldAvg - s.avg).toFixed(2)}</strong>. Quietly excellent.`
        : `The family edged you by <strong>${(s.avg - s.fieldAvg).toFixed(2)}</strong>. There's always next season.`}</div>`,
  });

  // 4 — Best day
  if (s.bestDay) {
    const edge = s.bestDayField - scoreVal(s.bestDay);
    cards.push({
      bg: 'linear-gradient(160deg,#2a2410 0%,#5e5220 60%,#b59f3b 100%)',
      html: `
        <div class="wr-kicker">YOUR FINEST HOUR</div>
        <div class="wr-bignum">${s.bestDay.score === 'X' ? 'X' : s.bestDay.score}<span class="wr-outof">/6</span></div>
        <div class="wr-biglabel">Wordle #${s.bestDay.puzzleNum}</div>
        <div class="wr-sub">${puzzleDateLabel(s.bestDay.puzzleNum)}</div>
        ${edge > 0 ? `<div class="wr-badge">${edge.toFixed(1)} better than the family that day</div>` : ''}`,
    });
  }

  // 5 — Distribution
  const maxD = Math.max(...Object.values(s.dist), 1);
  cards.push({
    bg: 'linear-gradient(160deg,#1a1026 0%,#36194d 60%,#6b2d8f 100%)',
    html: `
      <div class="wr-kicker">HOW YOU SOLVE</div>
      <div class="wr-dist">
        ${['1','2','3','4','5','6','X'].map((k, i) => `
          <div class="wr-dist-row">
            <span class="wr-dist-key ${k === 'X' ? 'is-x' : ''}">${k}</span>
            <div class="wr-dist-track">
              <div class="wr-dist-bar ${k === 'X' ? 'is-x' : ''}"
                   style="--w:${Math.round((s.dist[k] / maxD) * 100)}%;animation-delay:${i * 80}ms"></div>
            </div>
            <span class="wr-dist-n">${s.dist[k]}</span>
          </div>`).join('')}
      </div>
      ${s.favourite ? `<div class="wr-sub">You landed it in <strong>${s.favourite[0]}</strong> more than any other number — <strong>${s.favourite[1]}</strong> times.</div>` : ''}`,
  });

  // 6 — Streak & fails
  cards.push({
    bg: 'linear-gradient(160deg,#101d2b 0%,#1d3a5e 60%,#2f5f9e 100%)',
    html: `
      <div class="wr-kicker">GRIT</div>
      <div class="wr-split">
        <div class="wr-split-half">
          <div class="wr-midnum">${s.bestStreak}</div>
          <div class="wr-biglabel">longest solve streak</div>
        </div>
        <div class="wr-split-div"></div>
        <div class="wr-split-half">
          <div class="wr-midnum" style="color:#e74c3c">${s.fails}</div>
          <div class="wr-biglabel">times the word won</div>
        </div>
      </div>
      <div class="wr-sub">${s.fails === 0
        ? 'You never once failed to solve. Flawless season.'
        : s.bestStreak >= 20
          ? `A ${s.bestStreak}-puzzle run without a miss. That's a real streak.`
          : 'Every streak ends. The trick is starting another one.'}</div>`,
  });

  // 7 — Best / worst month
  if (s.bestMonth && s.worstMonth) {
    cards.push({
      bg: 'linear-gradient(160deg,#0f2622 0%,#1d4f45 60%,#2f8f78 100%)',
      html: `
        <div class="wr-kicker">YOUR SWINGS</div>
        <div class="wr-split">
          <div class="wr-split-half">
            <div class="wr-monthname">${FULL_MONTHS[s.bestMonth.month].toUpperCase()}</div>
            <div class="wr-midnum" style="color:#538d4e">${s.bestMonth.avg.toFixed(2)}</div>
            <div class="wr-biglabel">your peak</div>
          </div>
          <div class="wr-split-div"></div>
          <div class="wr-split-half">
            <div class="wr-monthname">${FULL_MONTHS[s.worstMonth.month].toUpperCase()}</div>
            <div class="wr-midnum" style="color:#e67e22">${s.worstMonth.avg.toFixed(2)}</div>
            <div class="wr-biglabel">your valley</div>
          </div>
        </div>
        <div class="wr-sub">A <strong>${(s.worstMonth.avg - s.bestMonth.avg).toFixed(2)}</strong> swing between your best and worst month.</div>`,
    });
  }

  // 8 — Head to head
  if (s.h2h.length) {
    const closest = [...s.h2h].sort((a, b) => Math.abs(a.diff) - Math.abs(b.diff))[0];
    cards.push({
      bg: 'linear-gradient(160deg,#2b1020 0%,#5e1d42 60%,#9e2f6b 100%)',
      html: `
        <div class="wr-kicker">HEAD TO HEAD</div>
        <div class="wr-h2h">
          ${s.h2h.map((r, i) => `
            <div class="wr-h2h-row" style="animation-delay:${i * 90}ms">
              ${avatarImgHTML(r.opp, 'player-avatar player-avatar-sm')}
              <span class="wr-h2h-name">${r.opp}</span>
              <span class="wr-h2h-rec">
                <strong style="color:#538d4e">${r.w}</strong>–<strong style="color:#e74c3c">${r.l}</strong>${r.t ? `–${r.t}` : ''}
              </span>
              <span class="wr-h2h-diff ${r.diff > 0 ? 'up' : r.diff < 0 ? 'down' : ''}">
                ${r.diff > 0 ? '+' : ''}${r.diff}
              </span>
            </div>`).join('')}
        </div>
        <div class="wr-sub">Your tightest rivalry was <strong>${closest.opp}</strong> — ${closest.w}–${closest.l}${closest.t ? `–${closest.t}` : ''} on shared puzzles.</div>`,
    });
  }

  // 9 — Monthly placements
  if (s.placements.length) {
    cards.push({
      bg: 'linear-gradient(160deg,#241a0f 0%,#4f3a1d 60%,#8f6b2f 100%)',
      html: `
        <div class="wr-kicker">MONTH BY MONTH</div>
        <div class="wr-places">
          ${s.placements.map((p, i) => {
            const medal = p.place === 1 ? '🏆' : p.place === 2 ? '🥈' : p.place === 3 ? '🥉' : '';
            return `<div class="wr-place" style="animation-delay:${i * 80}ms">
              <div class="wr-place-month">${MONTHS[p.month].toUpperCase()}</div>
              <div class="wr-place-pos ${p.place === 1 ? 'is-win' : ''}">${medal || (p.place ? '#' + p.place : '—')}</div>
            </div>`;
          }).join('')}
        </div>
        <div class="wr-sub">${s.wins > 0
          ? `You took <strong>${s.wins}</strong> month${s.wins > 1 ? 's' : ''} this season.`
          : 'No monthly wins this season — but you were there every month that counted.'}</div>`,
    });
  }

  // 10 — Champion
  const champIsMe = s.champion && s.champion.player === player;
  cards.push({
    bg: champIsMe
      ? 'linear-gradient(160deg,#2a2410 0%,#6b5620 55%,#f5c518 100%)'
      : 'linear-gradient(160deg,#101021 0%,#23234a 60%,#3a3a7a 100%)',
    html: `
      <div class="wr-kicker">${season.name} CHAMPION</div>
      <div class="wr-trophy">🏆</div>
      <div class="wr-champ" style="color:${PLAYER_COLORS[s.champion.player] || '#f5c518'}">
        ${s.shared.length > 1 ? s.shared.map(x => x.player.toUpperCase()).join(' & ') : s.champion.player.toUpperCase()}
      </div>
      <div class="wr-sub">${s.champion.pts} monthly win${s.champion.pts === 1 ? '' : 's'}${s.shared.length > 1 ? ' — shared title' : ''}</div>
      <div class="wr-standings">
        ${s.standings.map(x => `
          <div class="wr-standing-row${x.player === player ? ' is-me' : ''}">
            <span>${x.player}</span>
            <span class="wr-standing-pts">${x.pts}</span>
          </div>`).join('')}
      </div>
      ${champIsMe ? '<div class="wr-badge">That\'s you. Go collect your $100.</div>' : ''}`,
  });

  // 11 — Outro
  const next = SEASONS.find(x => seasonStartKey(x) > seasonEndKey(season));
  cards.push({
    bg: 'linear-gradient(160deg,#1a1a1b 0%,#2d2a4a 55%,#4a2d5e 100%)',
    html: `
      <div class="wr-kicker">THAT'S A WRAP</div>
      <div class="wr-hero">SEE YOU<br>NEXT SEASON</div>
      ${next ? `<div class="wr-sub"><strong>${next.name}</strong> is live — ${seasonLabel(next).toUpperCase()}. Everyone's back to zero.</div>` : ''}
      <button class="wr-restart" onclick="wrappedRestart()">↻ WATCH AGAIN</button>`,
  });

  return cards;
}

// --- Player picker + player state ----------------------------------------
let _wrCards = [], _wrIdx = 0, _wrPlayer = null, _wrSeason = null;

function openWrapped(seasonId) {
  _wrSeason = getSeason(seasonId);
  const saved = localStorage.getItem('wordlePlayer');
  if (saved && PLAYERS.includes(saved)) {
    startWrapped(saved);
  } else {
    showWrappedPicker();
  }
}

function showWrappedPicker() {
  const ov = document.getElementById('wrapped-overlay');
  ov.classList.add('active');
  document.body.style.overflow = 'hidden';
  document.getElementById('wrapped-progress').innerHTML = '';
  document.getElementById('wrapped-stage').innerHTML = `
    <div class="wr-card wr-picker" style="background:linear-gradient(160deg,#1a1a1b 0%,#2d2a4a 55%,#4a2d5e 100%)">
      <div class="wr-kicker">${_wrSeason.name} WRAPPED</div>
      <div class="wr-hero" style="font-size:clamp(28px,7vw,44px)">WHO ARE YOU?</div>
      <div class="wr-pickgrid">
        ${PLAYERS.map(p => `
          <button class="wr-pick" onclick="startWrapped('${p}')">
            ${avatarImgHTML(p, 'player-avatar player-avatar-md')}
            <span style="color:${PLAYER_COLORS[p]}">${p.toUpperCase()}</span>
          </button>`).join('')}
      </div>
    </div>`;
}

function startWrapped(player) {
  _wrPlayer = player;
  _wrCards = buildWrappedCards(player, _wrSeason);
  _wrIdx = 0;
  document.getElementById('wrapped-overlay').classList.add('active');
  document.body.style.overflow = 'hidden';
  renderWrappedCard();
}

function renderWrappedCard() {
  const card = _wrCards[_wrIdx];
  if (!card) return;

  document.getElementById('wrapped-progress').innerHTML = _wrCards.map((_, i) =>
    `<div class="wr-pbar"><div class="wr-pbar-fill ${i < _wrIdx ? 'done' : i === _wrIdx ? 'live' : ''}"></div></div>`
  ).join('');

  const stage = document.getElementById('wrapped-stage');
  stage.innerHTML = `<div class="wr-card" style="background:${card.bg}">${card.html}</div>`;
}

function wrappedNext() {
  if (_wrIdx < _wrCards.length - 1) { _wrIdx++; renderWrappedCard(); }
  else closeWrapped();
}

function wrappedPrev() {
  if (_wrIdx > 0) { _wrIdx--; renderWrappedCard(); }
}

function wrappedRestart() { _wrIdx = 0; renderWrappedCard(); }

function closeWrapped() {
  document.getElementById('wrapped-overlay').classList.remove('active');
  document.body.style.overflow = '';
  _wrCards = []; _wrIdx = 0;
}

// --- Navigation: tap halves, swipe, keyboard -----------------------------
(function initWrappedNav() {
  const stage = document.getElementById('wrapped-stage');
  if (!stage) return;

  stage.addEventListener('click', e => {
    if (e.target.closest('button')) return;      // let buttons do their thing
    if (!_wrCards.length) return;
    const r = stage.getBoundingClientRect();
    (e.clientX - r.left < r.width * 0.32) ? wrappedPrev() : wrappedNext();
  });

  let sx = 0;
  stage.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', e => {
    if (!_wrCards.length) return;
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 45) { dx < 0 ? wrappedNext() : wrappedPrev(); }
  }, { passive: true });

  document.addEventListener('keydown', e => {
    if (!document.getElementById('wrapped-overlay').classList.contains('active')) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); wrappedNext(); }
    if (e.key === 'ArrowLeft') wrappedPrev();
    if (e.key === 'Escape') closeWrapped();
  });
})();
