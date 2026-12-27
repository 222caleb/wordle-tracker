// ---------------------------------------------------------------------------
// ACCOUNTS — sign up, sign in, and claiming an existing player
//
// This is separate from js/auth.js on purpose. That file is the single
// shared ADMIN password that gates delete buttons; this one is per-person
// identity, which is what every RLS policy keys off. They coexist until the
// data layer moves to entries, at which point auth.js goes away.
//
// The flow is driven entirely by an invite link:  index.html?invite=CODE
// ---------------------------------------------------------------------------

let accountProfile = null;         // this browser's profiles row, or null
let joinCode       = null;         // invite code currently being redeemed
let joinGhostId    = null;         // ghost chosen in step 1, or null for "I'm new"
let joinGhostName  = null;

const PENDING_KEY  = 'wordlePendingClaim';
// Supabase's own default. The server is authoritative: if the project
// raises the minimum or adds character requirements, its error is shown
// verbatim rather than being second-guessed here.
const MIN_PASSWORD = 6;

// --- helpers ---------------------------------------------------------------

// Display names are user-supplied and arrive from the database, so anything
// bound for innerHTML goes through here first.
function escapeHTML(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function inviteCodeFromURL() {
  const q = new URLSearchParams(location.search).get('invite');
  if (q) return q.trim().toUpperCase();
  const m = location.hash.match(/^#join\/([A-Z0-9]+)$/i);
  return m ? m[1].toUpperCase() : null;
}

function joinErr(msg) {
  const el = document.getElementById('join-error');
  if (el) el.textContent = msg || '';
}

function joinBusy(on) {
  const el = document.getElementById('join-overlay');
  if (el) el.classList.toggle('busy', !!on);
}

// Supabase surfaces errors as prose; map the ones users will actually hit.
// Supabase states password rules precisely; our job is not to paraphrase
// them. An earlier version matched the bare substring 'at least', which also
// appears in "Password should contain at least one character of each: ...",
// and rewrote that as "must be at least 6 characters". A password that was
// long but missing a digit got a message about length, sending the user to
// fix the one thing that was already fine.
function friendlyAuthError(error) {
  const raw = (error && error.message) || '';
  const m   = raw.toLowerCase();
  const code = (error && (error.code || error.error_code)) || '';

  // Password rules: pass the server's own wording through. It names the
  // actual requirement; anything we invent here can only be less accurate.
  if (code === 'weak_password' || m.includes('password should contain')) {
    return raw.replace(/^password/i, 'Password') +
           (/[.!]$/.test(raw) ? '' : '.');
  }
  if (m.includes('password') && m.includes('should be at least')) {
    const n = raw.match(/at least (\d+)/);
    return `Password must be at least ${n ? n[1] : MIN_PASSWORD} characters.`;
  }

  if (m.includes('already registered') || code === 'user_already_exists')
    return 'That email already has an account — try signing in instead.';
  if (m.includes('invalid login') || code === 'invalid_credentials')
    return 'Wrong email or password.';
  if (m.includes('email not confirmed'))
    return 'That account still needs confirming — check your email.';
  if (m.includes('not claimable'))  return 'Someone already claimed that player.';
  if (m.includes('invalid invite')) return 'That invite code is not valid.';
  if (m.includes('expired'))        return 'That invite link has expired.';
  if (m.includes('used up'))        return 'That invite link has already been used.';
  if (m.includes('invalid email') || m.includes('unable to validate email'))
    return 'That email address was not accepted.';

  return raw || 'Something went wrong.';
}

// --- who am I --------------------------------------------------------------

async function loadAccountProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    // Must still render: this is what shows the SIGN IN button. Returning
    // early here left signed-out visitors with no way into an account.
    accountProfile = null;
    renderAccountChip();
    return null;
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('id, handle, display_name, avatar_config')
    .eq('auth_id', session.user.id)
    .maybeSingle();
  accountProfile = error ? null : data;
  renderAccountChip();
  return accountProfile;
}

function renderAccountChip() {
  const el = document.getElementById('account-chip');
  if (!el) return;
  const signin = document.getElementById('signin-btn');
  if (accountProfile) {
    el.textContent = accountProfile.display_name;
    el.classList.add('visible');
    if (signin) signin.classList.remove('visible');
  } else {
    el.classList.remove('visible');
    if (signin) signin.classList.add('visible');
  }
}

// The chip used to sign out on a single click, which is far too easy to do
// by accident when it is the only thing in the corner showing your name.
function toggleAccountMenu(e) {
  if (e) e.stopPropagation();
  const m = document.getElementById('account-menu');
  if (!m) return;
  const who = document.getElementById('account-menu-who');
  if (who && accountProfile) who.textContent = accountProfile.display_name;
  m.classList.toggle('open');
}

function closeAccountMenu() {
  const m = document.getElementById('account-menu');
  if (m) m.classList.remove('open');
}
document.addEventListener('click', closeAccountMenu);

async function signOutAccount() {
  closeAccountMenu();
  await supabase.auth.signOut();
  accountProfile = null;
  renderAccountChip();
  if (typeof myLeague !== 'undefined') myLeague = null;
  if (typeof setAdminState === 'function') setAdminState(false);
  if (typeof refreshAdminUI === 'function') await refreshAdminUI();
  if (typeof applySubmitIdentity === 'function') applySubmitIdentity();
  if (typeof fetchScores === 'function') fetchScores();
  if (typeof showToast === 'function') showToast('Signed out');
}

// --- the join overlay ------------------------------------------------------

// Sign in with no invite involved. Without this the only way into an account
// is an invite link, so signing out locks you out of your own site.
function openSignIn() {
  closeAccountMenu();
  joinCode = joinGhostId = joinGhostName = null;
  document.getElementById('join-overlay').classList.add('active');
  document.body.style.overflow = 'hidden';
  document.getElementById('join-claiming').textContent = '';
  document.getElementById('join-name-group').classList.remove('visible');
  joinErr('');
  // force sign-in mode
  document.getElementById('join-mode-toggle').dataset.mode = 'signup';
  toggleJoinMode();
  showJoinStep('account');
  setTimeout(() => document.getElementById('join-email').focus(), 50);
}

async function openJoin(code) {
  joinCode = code;
  joinGhostId = joinGhostName = null;
  document.getElementById('join-overlay').classList.add('active');
  document.body.style.overflow = 'hidden';
  joinErr('');

  if (await populateJoinRoster(code)) showJoinStep('who');
}

// Fills in the league name and the claimable roster. Returns false if the
// invite is dead, having already shown the dead-link step.
async function populateJoinRoster(code) {
  joinBusy(true);
  const { data: leagueName, error } = await supabase.rpc('invite_league_name', { p_code: code });
  joinBusy(false);

  if (error || !leagueName) {
    showJoinStep('bad');
    return false;
  }
  document.getElementById('join-league-name').textContent = leagueName;

  const { data: members } = await supabase.rpc('claimable_members', { p_code: code });
  // Names come from the database, so they go through escapeHTML before they
  // reach innerHTML, and the click handler reads them from a data attribute
  // rather than being interpolated into an inline string.
  const list = document.getElementById('join-members');
  list.innerHTML = (members || []).map(m => `
    <button class="join-member" data-ghost="${escapeHTML(m.profile_id)}"
            data-name="${escapeHTML(m.display_name)}">
      <span class="join-member-name">${escapeHTML(m.display_name)}</span>
      <span class="join-member-meta">${Number(m.entry_count)} games</span>
    </button>
  `).join('') || '<div class="join-empty">Everyone here has already been claimed.</div>';

  list.querySelectorAll('.join-member').forEach(btn => {
    btn.addEventListener('click', () => pickGhost(btn.dataset.ghost, btn.dataset.name));
  });

  return true;
}

function showJoinStep(step) {
  ['who', 'account', 'done', 'bad', 'check'].forEach(s => {
    const el = document.getElementById('join-step-' + s);
    if (el) el.classList.toggle('active', s === step);
  });
}

function pickGhost(id, name) {
  joinGhostId = id;
  joinGhostName = name;
  document.getElementById('join-claiming').textContent = name
    ? `Claiming ${name}'s history`
    : 'Starting fresh';
  joinErr('');
  showJoinStep('account');
  setTimeout(() => document.getElementById('join-email').focus(), 50);
}

function pickNewPlayer() {
  joinGhostId = joinGhostName = null;
  document.getElementById('join-claiming').textContent = 'Joining as a new player';
  document.getElementById('join-name-group').classList.add('visible');
  joinErr('');
  showJoinStep('account');
  setTimeout(() => document.getElementById('join-email').focus(), 50);
}

function toggleJoinMode() {
  const btn = document.getElementById('join-mode-toggle');
  const isNew = btn.dataset.mode !== 'signin';
  btn.dataset.mode = isNew ? 'signin' : 'signup';
  const title = document.getElementById('join-account-title');
  if (title) title.textContent = isNew ? 'Sign in' : 'Create your account';
  // "& CLAIM" only makes sense when an invite is actually being redeemed.
  document.getElementById('join-submit').textContent =
    isNew ? (joinCode ? 'SIGN IN & CLAIM' : 'SIGN IN') : 'CREATE ACCOUNT';
  btn.textContent = isNew ? 'Need an account? Create one' : 'Already have an account? Sign in';
  document.getElementById('join-name-group').classList.toggle(
    'visible', !isNew && !joinGhostId
  );
  joinErr('');
}

async function submitJoin() {
  const email = document.getElementById('join-email').value.trim();
  const pass  = document.getElementById('join-password').value;
  const name  = document.getElementById('join-name').value.trim();
  const mode  = document.getElementById('join-mode-toggle').dataset.mode === 'signin'
    ? 'signin' : 'signup';

  if (!email || !pass) { joinErr('Email and password are both required.'); return; }
  if (mode === 'signup' && pass.length < MIN_PASSWORD) {
    joinErr(`Password must be at least ${MIN_PASSWORD} characters.`); return;
  }

  joinErr('');
  joinBusy(true);

  let session = null;
  if (mode === 'signin') {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass });
    if (error) { joinBusy(false); joinErr(friendlyAuthError(error)); return; }
    session = data.session;
  } else {
    const { data, error } = await supabase.auth.signUp({
      email,
      password: pass,
      options: { data: { display_name: name || joinGhostName || email.split('@')[0] } },
    });
    if (error) { joinBusy(false); joinErr(friendlyAuthError(error)); return; }
    session = data.session;
  }

  // Email confirmation is on: there is no session yet. Park the claim so it
  // completes when they come back through the emailed link.
  if (!session) {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ code: joinCode, ghostId: joinGhostId, at: Date.now() }));
    joinBusy(false);
    document.getElementById('join-check-email').textContent = email;
    showJoinStep('check');
    return;
  }

  if (!joinCode) {
    // Plain sign-in, no invite: nothing to redeem. Close immediately -- the
    // profile fetch, admin check and refetch took a second or two and the
    // overlay just sat there looking stuck.
    joinBusy(false);
    closeJoin();
    if (typeof showToast === 'function') showToast('Signing in…');
    loadAccountProfile().then(async () => {
      if (typeof refreshAdminUI === 'function') await refreshAdminUI();
      if (typeof applySubmitIdentity === 'function') applySubmitIdentity();
      if (typeof fetchScores === 'function') fetchScores();
      if (typeof showToast === 'function') {
        showToast(`Signed in as ${(accountProfile && accountProfile.display_name) || 'you'}`);
      }
    });
    return;
  }

  await finishClaim(joinCode, joinGhostId);
  joinBusy(false);
}

// Runs the actual RPC. Shared by submitJoin and the resume-after-email path.
async function finishClaim(code, ghostId) {
  const fn   = ghostId ? 'claim_ghost' : 'redeem_invite';
  const args = ghostId ? { p_code: code, p_ghost: ghostId } : { p_code: code };

  const { error } = await supabase.rpc(fn, args);
  if (error) { joinErr(friendlyAuthError(error)); return false; }

  localStorage.removeItem(PENDING_KEY);
  await loadAccountProfile();

  document.getElementById('join-done-name').textContent =
    (accountProfile && accountProfile.display_name) || 'you';
  showJoinStep('done');
  return true;
}

// Clears a parked claim and returns to the roster. The way out when a
// recovery attempt is itself wrong -- e.g. the account was deleted.
async function restartJoin() {
  localStorage.removeItem(PENDING_KEY);
  joinGhostId = joinGhostName = null;
  document.getElementById('join-mode-toggle').dataset.mode = 'signin';
  toggleJoinMode();
  joinErr('');
  if (joinCode) { await openJoin(joinCode); } else { closeJoin(); }
}

function closeJoin() {
  document.getElementById('join-overlay').classList.remove('active');
  document.body.style.overflow = '';
  history.replaceState(null, '', location.pathname);
}

// --- boot ------------------------------------------------------------------

async function initAccounts() {
  await loadAccountProfile();

  // Coming back from a confirmation email mid-claim?
  const pending = localStorage.getItem(PENDING_KEY);
  if (pending) {
    try {
      const { code, ghostId, at } = JSON.parse(pending);
      // A parked claim older than a day is almost certainly abandoned.
      // Without this it hijacks every later visit to the site.
      if (at && Date.now() - at > 86400000) throw new Error('stale');
      joinCode    = code;
      joinGhostId = ghostId;
      document.getElementById('join-overlay').classList.add('active');
      document.body.style.overflow = 'hidden';

      if (accountProfile) {
        const ok = await finishClaim(code, ghostId);
        if (!ok) showJoinStep('account');
        return;
      }

      // Signed up but never got a session: the confirmation link expired, or
      // was opened somewhere this browser cannot see. Previously this fell
      // through in silence and looked like the link simply did nothing.
      await populateJoinRoster(code);
      showJoinStep('account');
      document.getElementById('join-mode-toggle').dataset.mode = 'signup';
      toggleJoinMode();   // flip to sign-in, since the account already exists
      joinErr('You already created this account. Sign in to finish claiming it.');
      return;
    } catch (e) {
      localStorage.removeItem(PENDING_KEY);
    }
  }

  const code = inviteCodeFromURL();
  if (code) openJoin(code);
}
