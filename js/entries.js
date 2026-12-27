// ---------------------------------------------------------------------------
// DUAL-WRITE to the new entries table
//
// Step 1 of the cutover. Every submission still writes to the legacy `scores`
// table exactly as before; this additionally writes it to `entries`, so the
// new model stops drifting and gets proven against the old one in real use
// before anything depends on it.
//
// BEST EFFORT, ALWAYS. A failure here must never block a submission or show
// an error, because `scores` is still the source of truth for everything on
// screen. If the user is signed out, or is not an admin and the target is
// someone else, the entries write is simply skipped.
//
// Who can write what is enforced by can_write_entries_for() in 0002:
//   - your own profile, always
//   - GHOST members of a league you administer, so the commissioner can keep
//     posting for relatives who have not signed up yet
//   - NOT members who have claimed their own account
// ---------------------------------------------------------------------------

let myLeague   = null;   // { league_id, name, slug, role, status, is_admin }
let rosterByName = {};   // 'Caleb' -> profile_id
let rosterList   = [];   // full roster rows, incl. status
let _rosterLoaded = false;

async function loadLeagueContext() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { myLeague = null; rosterByName = {}; _rosterLoaded = false; return null; }

  const { data: leagues, error } = await supabase.rpc('my_leagues');
  if (error || !leagues || !leagues.length) { myLeague = null; return null; }

  // One league for now. Multi-league is a later step.
  myLeague = leagues[0];

  const { data: roster } = await supabase.rpc('league_roster', { p_league: myLeague.league_id });
  rosterByName = {};
  rosterList = roster || [];
  rosterList.forEach(r => { rosterByName[r.display_name] = r.profile_id; });
  _rosterLoaded = true;

  return myLeague;
}

// The emoji grid out of a pasted share, for later board replay and for
// settling disputes about what was actually pasted.
function extractGrid(text) {
  const lines = String(text || '')
    .split('\n')
    .filter(l => /[\u2B1B\u2B1C\u{1F7E8}\u{1F7E9}\u{1F7E6}\u{1F7E7}]/u.test(l));
  return lines.length ? lines.join('\n') : null;
}

// Mirror one submission into entries. Resolves to true only if a row landed.
async function mirrorEntryToNewModel(player, parsed, rawText) {
  try {
    if (!_rosterLoaded) await loadLeagueContext();
    if (!myLeague) return false;

    const profileId = rosterByName[player];
    if (!profileId) return false;

    const solved  = parsed.score !== 'X';
    const guesses = solved ? Number(parsed.score) : null;

    const { error } = await supabase.from('entries').insert([{
      profile_id: profileId,
      game_id:    'wordle',
      puzzle_no:  Number(parsed.puzzleNum),
      guesses,
      solved,
      raw_share:  rawText || null,
      grid:       extractGrid(rawText),
    }]);

    if (error) {
      // 23505 is the unique violation, i.e. already submitted. Expected
      // whenever a score is re-entered; not worth a console warning.
      if (error.code !== '23505') {
        console.warn('[entries] mirror failed:', error.message);
      }
      return false;
    }
    return true;
  } catch (e) {
    console.warn('[entries] mirror threw:', e && e.message);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Drift check: does the new table agree with the old one?
// Exposed for the console rather than the UI; this is a migration tool.
// ---------------------------------------------------------------------------
async function checkEntriesDrift() {
  if (!myLeague) await loadLeagueContext();
  if (!myLeague) { console.log('Sign in first.'); return; }

  const { data: rows, error } = await supabase
    .from('entries')
    .select('profile_id, puzzle_no, guesses, solved');
  if (error) { console.log('Could not read entries:', error.message); return; }

  const idToName = {};
  Object.keys(rosterByName).forEach(n => { idToName[rosterByName[n]] = n; });

  const newSet = new Set(rows.map(r => `${idToName[r.profile_id]}-${r.puzzle_no}`));
  const legacy = loadData();
  const missing = legacy.filter(e => !newSet.has(`${e.player}-${e.puzzleNum}`));

  console.log(`legacy rows: ${legacy.length}`);
  console.log(`entries rows: ${rows.length}`);
  console.log(`in legacy but not in entries: ${missing.length}`);
  if (missing.length && missing.length <= 25) console.table(missing);
  return missing;
}

// ---------------------------------------------------------------------------
// INVITE ADMIN
// Visible only to league admins. Replaces pasting SQL to mint a code.
// ---------------------------------------------------------------------------

function inviteLinkFor(code) {
  return `${location.origin}${location.pathname}?invite=${code}`;
}

async function openInvites() {
  if (!myLeague) await loadLeagueContext();
  if (!myLeague || !myLeague.is_admin) {
    showToast('Only league admins can manage invites', true);
    return;
  }
  closeAccountMenu();
  document.getElementById('invite-modal').classList.add('visible');
  document.getElementById('invite-league').textContent = myLeague.name;
  await renderInvites();
}

function closeInvites() {
  document.getElementById('invite-modal').classList.remove('visible');
}

async function renderInvites() {
  const body = document.getElementById('invite-list');
  body.innerHTML = '<div class="invite-empty">Loading…</div>';

  const { data: invites, error } = await supabase
    .from('invites')
    .select('code, max_uses, uses, expires_at, created_at')
    .eq('league_id', myLeague.league_id)
    .order('created_at', { ascending: false });

  if (error) { body.innerHTML = `<div class="invite-empty">${escapeHTML(error.message)}</div>`; return; }
  if (!invites || !invites.length) {
    body.innerHTML = '<div class="invite-empty">No codes yet. Make one below.</div>';
    return;
  }

  const now = Date.now();
  body.innerHTML = invites.map(i => {
    const expired  = i.expires_at && new Date(i.expires_at).getTime() < now;
    const usedUp   = i.max_uses != null && i.uses >= i.max_uses;
    const dead     = expired || usedUp;
    const uses     = i.max_uses == null ? `${i.uses} uses` : `${i.uses} / ${i.max_uses} used`;
    const why      = expired ? 'EXPIRED' : usedUp ? 'USED UP' : '';
    return `
      <div class="invite-row${dead ? ' dead' : ''}">
        <div class="invite-main">
          <span class="invite-code">${escapeHTML(i.code)}</span>
          <span class="invite-meta">${uses}${why ? ' · ' + why : ''}</span>
        </div>
        <button class="invite-copy" data-code="${escapeHTML(i.code)}">COPY LINK</button>
      </div>`;
  }).join('');

  body.querySelectorAll('.invite-copy').forEach(btn => {
    btn.addEventListener('click', async () => {
      const link = inviteLinkFor(btn.dataset.code);
      try {
        await navigator.clipboard.writeText(link);
        btn.textContent = 'COPIED';
        setTimeout(() => { btn.textContent = 'COPY LINK'; }, 1600);
      } catch (e) {
        // clipboard needs a secure context and can be refused; show it instead
        prompt('Copy this invite link:', link);
      }
    });
  });
}

async function createInvite() {
  const uses = document.getElementById('invite-uses').value;
  const days = document.getElementById('invite-days').value;

  const { data: code, error } = await supabase.rpc('create_invite', {
    p_league:   myLeague.league_id,
    p_max_uses: uses ? Number(uses) : null,
    p_days:     days ? Number(days) : null,
  });

  if (error) { showToast(error.message, true); return; }
  showToast(`Created code ${code}`);
  await renderInvites();
}

// Only show the entry point to admins.
async function refreshAdminUI() {
  await loadLeagueContext();
  const btn = document.getElementById('account-menu-invites');
  const admin = !!(myLeague && myLeague.is_admin);
  if (btn) btn.classList.toggle('visible', admin);
  // The ADMIN badge and the delete buttons in history follow LEAGUE role,
  // not the mere existence of a session.
  if (typeof setAdminState === 'function') setAdminState(admin);
  applySubmitIdentity();
}

// ---------------------------------------------------------------------------
// READ CUTOVER
//
// Everything downstream -- leaderboard, history, profiles, Wrapped, the
// pending-today rule -- consumes rows shaped like the legacy `scores` table
// and reaches them through the single choke point loadData(). So the cutover
// is one adapter that reads `entries` and emits that same shape, rather than
// a rewrite of every consumer.
//
// Selected with ?source=entries (sticky), ?source=scores to go back.
// ---------------------------------------------------------------------------

function dataSource() {
  const q = new URLSearchParams(location.search).get('source');
  if (q === 'entries' || q === 'scores') localStorage.setItem('wordleDataSource', q);
  return localStorage.getItem('wordleDataSource') || 'scores';
}

// ONE DELIBERATE DIFFERENCE FROM LEGACY.
//
// The old table stored `month` and `year` from the submitter's clock at
// insert time, so a score entered late was filed under the wrong month --
// the exact bug behind the phantom season point. Here they are derived from
// the PUZZLE NUMBER, which is immutable. A score for a November puzzle counts
// as November no matter when it was typed in.
function legacyShapeFromEntry(row, nameById) {
  const puzzleNo = Number(row.puzzle_no);
  const d = puzzleDate(puzzleNo);
  return {
    id:        new Date(row.created_at).getTime(),
    player:    nameById[row.profile_id] || null,
    puzzleNum: String(puzzleNo),
    score:     row.solved ? String(row.guesses) : 'X',
    date:      row.created_at,
    month:     d.getUTCMonth(),
    year:      d.getUTCFullYear(),
    _entryId:  row.id,
  };
}

// Returns rows in legacy shape, or null if this source cannot be used right
// now (signed out, no league, read refused). Callers fall back to `scores`.
async function fetchScoresFromEntries() {
  if (!_rosterLoaded) await loadLeagueContext();
  if (!myLeague) return null;

  const nameById = {};
  Object.keys(rosterByName).forEach(n => { nameById[rosterByName[n]] = n; });

  const PAGE = 1000;
  let all = [], from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('entries')
      .select('id, profile_id, puzzle_no, guesses, solved, created_at')
      .eq('game_id', 'wordle')
      .order('puzzle_no', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) { console.warn('[entries] read failed:', error.message); return null; }
    if (!data || !data.length) break;
    all = all.concat(data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  if (!all.length) return null;

  // Rows for profiles outside this league's roster cannot be displayed.
  return all.map(r => legacyShapeFromEntry(r, nameById)).filter(e => e.player);
}

// ---------------------------------------------------------------------------
// SIDE BY SIDE
// Loads both sources and reports every difference. Console tool.
// ---------------------------------------------------------------------------
async function compareDataSources() {
  const legacy = loadData();
  const fresh  = await fetchScoresFromEntries();
  if (!fresh) { console.log('entries unavailable — sign in first'); return; }

  const key = e => `${e.player}-${e.puzzleNum}`;
  const L = new Map(legacy.map(e => [key(e), e]));
  const E = new Map(fresh.map(e  => [key(e), e]));

  const onlyLegacy = [...L.keys()].filter(k => !E.has(k));
  const onlyNew    = [...E.keys()].filter(k => !L.has(k));

  const scoreDiff = [], monthDiff = [];
  L.forEach((l, k) => {
    const e = E.get(k); if (!e) return;
    if (String(l.score) !== String(e.score)) scoreDiff.push({ key: k, scores: l.score, entries: e.score });
    if (l.month !== e.month || l.year !== e.year) {
      monthDiff.push({
        key: k,
        scores:  `${MONTHS[l.month]} ${l.year}`,
        entries: `${MONTHS[e.month]} ${e.year}`,
        puzzleDate: puzzleDateLabel(e.puzzleNum),
      });
    }
  });

  console.log(`legacy rows   : ${legacy.length}`);
  console.log(`entries rows  : ${fresh.length}`);
  console.log(`missing from entries : ${onlyLegacy.length}`);
  console.log(`only in entries      : ${onlyNew.length}`);
  console.log(`score disagreements  : ${scoreDiff.length}`);
  console.log(`month disagreements  : ${monthDiff.length}  <- expected: entries files by PUZZLE date`);

  if (onlyLegacy.length) console.log('missing:', onlyLegacy.slice(0, 40));
  if (scoreDiff.length)  console.table(scoreDiff);
  if (monthDiff.length)  console.table(monthDiff);

  // The thing that actually matters: do the standings come out the same?
  const standings = src => {
    const saved = allScores;
    allScores = src;
    if (typeof clearPointsCache === 'function') clearPointsCache();
    const out = SEASONS.map(s => ({
      season: s.name,
      points: PLAYERS.map(p => `${p}:${getSeasonPoints(p, s)}`).join(' '),
    }));
    allScores = saved;
    if (typeof clearPointsCache === 'function') clearPointsCache();
    return out;
  };
  console.log('\nSEASON POINTS');
  console.log('  from scores :', JSON.stringify(standings(legacy)));
  console.log('  from entries:', JSON.stringify(standings(fresh)));
  return { onlyLegacy, onlyNew, scoreDiff, monthDiff };
}


// ---------------------------------------------------------------------------
// SUBMIT IDENTITY
//
// The picker offered all five names to everyone, so a signed-in user could
// still post a score as anybody. The database already refuses this on the
// entries side -- can_write_entries_for() allows your own profile and ghost
// members of a league you administer, nothing else -- but the legacy scores
// table has no such protection, and the picker should not offer what the
// rules forbid.
//
// Signed out, the picker is left alone: the cutover is not the default yet
// and the family still needs to post.
// ---------------------------------------------------------------------------
function applySubmitIdentity() {
  const sel = document.getElementById('submit-player');
  if (!sel) return;

  const note = document.getElementById('submit-identity-note');

  if (!accountProfile || !myLeague) {
    // Restore the full list for signed-out use.
    sel.disabled = false;
    if (note) note.textContent = '';
    return;
  }

  const me = accountProfile.display_name;
  // Admins may also post for members who have not claimed an account yet.
  const ghosts = myLeague.is_admin
    ? rosterList.filter(r => r.status === 'ghost').map(r => r.display_name)
    : [];
  const allowed = [me, ...ghosts.filter(g => g !== me)];

  const keep = new Set(allowed);
  [...sel.options].forEach(o => {
    if (!o.value && !o.textContent.trim()) return;
    const name = o.value || o.textContent.trim();
    if (name === 'Select...' || name === '') return;
    o.hidden   = !keep.has(name);
    o.disabled = !keep.has(name);
  });

  if (!keep.has(sel.value)) sel.value = me;
  sel.disabled = allowed.length === 1;

  if (note) {
    note.textContent = ghosts.length
      ? `Posting as ${me}. As league admin you can also post for ${ghosts.join(', ')} until they sign up.`
      : `Posting as ${me}.`;
  }
}
