// --- Auth ---
//
// THIS FILE IS THE LEGACY SHARED-ADMIN LOGIN. It predates per-person
// accounts in js/account.js and the two were colliding: checkSession()
// granted admin to ANY Supabase session, so simply signing in as yourself
// lit up the ADMIN badge. Worse, adminLogout() called supabase.auth.signOut()
// without clearing accountProfile, so the header still showed your name
// while you were actually signed out -- the UI lied about who you were.
//
// Admin now means LEAGUE admin, set from myLeague.is_admin by
// refreshAdminUI(). Being signed in grants nothing by itself.
async function checkSession() {
  // Intentionally does nothing. Admin state is derived from league role.
}

function setAdminState(val) {
  isAdmin = val;
  document.getElementById('admin-badge').classList.toggle('visible', val);
  document.getElementById('logout-btn').classList.toggle('visible', val);
  renderHistory();
}

async function adminLogin() {
  const email = document.getElementById('admin-email').value.trim();
  const password = document.getElementById('admin-password').value;
  const errEl = document.getElementById('login-error');
  errEl.textContent = '';
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) { errEl.textContent = 'Invalid email or password.'; return; }
  closeAdminModal();
  // Signing in proves who you are, not what you may do. Admin follows from
  // league role; granting it here was the same bug by another door.
  if (typeof loadAccountProfile === 'function') await loadAccountProfile();
  if (typeof refreshAdminUI === 'function') await refreshAdminUI();
  if (typeof fetchScores === 'function') fetchScores();
  showToast(isAdmin ? 'Logged in as admin' : 'Signed in');
}

async function adminLogout() {
  // Route through the single sign-out path so every piece of UI that
  // depends on identity is updated together.
  setAdminState(false);
  if (typeof signOutAccount === 'function') {
    await signOutAccount();
  } else {
    await supabase.auth.signOut();
    showToast('Logged out');
  }
}

function openAdminModal() {
  document.getElementById('admin-modal').classList.add('visible');
  document.getElementById('admin-email').value = '';
  document.getElementById('admin-password').value = '';
  document.getElementById('login-error').textContent = '';
  setTimeout(() => document.getElementById('admin-email').focus(), 50);
}

function closeAdminModal() {
  document.getElementById('admin-modal').classList.remove('visible');
}

document.getElementById('admin-modal').addEventListener('click', function(e) {
  if (e.target === this) closeAdminModal();
});

document.getElementById('admin-password').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') adminLogin();
});

function checkHash() {
  if (window.location.hash === '#admin') {
    if (!isAdmin) openAdminModal();
    history.replaceState(null, '', window.location.pathname);
  }
}
window.addEventListener('hashchange', checkHash);
