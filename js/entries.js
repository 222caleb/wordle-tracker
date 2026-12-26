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
  (roster || []).forEach(r => { rosterByName[r.display_name] = r.profile_id; });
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
  if (btn) btn.classList.toggle('visible', !!(myLeague && myLeague.is_admin));
}
