import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const $ = (id) => document.getElementById(id);
const config = window.AUCTION_CONFIG || {};
const configured = Boolean(
  config.SUPABASE_URL &&
  config.SUPABASE_ANON_KEY &&
  !config.SUPABASE_URL.includes('YOUR_') &&
  !config.SUPABASE_ANON_KEY.includes('YOUR_')
);
const supabase = configured ? createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY) : null;

const state = {
  user: null,
  room: null,
  roomId: null,
  teamId: null,
  isHost: false,
  members: [],
  teams: [],
  players: [],
  playerStates: [],
  squads: [],
  bids: [],
  auction: null,
  channel: null,
  timer: null,
  settling: false,
  refreshing: false,
  refreshQueued: false,
  toastTimer: null
};

const money = (value) => `₹${Number(value || 0).toFixed(2)} Cr`;
const shortMoney = (value) => `₹${Number(value || 0).toFixed(2)}`;
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '??';
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
}

function setConnection(label, online = false) {
  $('connection-label').textContent = label;
  $('connection-pill').classList.toggle('online', online);
}

async function ensureAuth() {
  if (!supabase) throw new Error('Multiplayer is not configured yet. Add your Supabase URL and key in config.js, then follow README.md.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (sessionData.session?.user) {
    state.user = sessionData.session.user;
    return state.user;
  }
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(`Could not start a guest session: ${error.message}. Enable Anonymous sign-ins in Supabase Authentication settings.`);
  state.user = data.user;
  return state.user;
}

function showHome() {
  $('home-screen').classList.remove('hidden');
  $('room-screen').classList.add('hidden');
  $('leave-room-btn').classList.add('hidden');
  if (state.timer) clearInterval(state.timer);
  if (state.channel) supabase?.removeChannel(state.channel);
  state.channel = null;
  state.room = null;
  state.roomId = null;
  state.auction = null;
}

function showRoom() {
  $('home-screen').classList.add('hidden');
  $('room-screen').classList.remove('hidden');
  $('leave-room-btn').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setEntryTab(tab) {
  document.querySelectorAll('.entry-tab').forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('create-panel').classList.toggle('hidden', tab !== 'create');
  $('join-panel').classList.toggle('hidden', tab !== 'join');
}

document.querySelectorAll('.entry-tab').forEach((button) => button.addEventListener('click', () => setEntryTab(button.dataset.tab)));

async function handleCreate(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const roomName = String(form.get('roomName') || '').trim();
  const displayName = String(form.get('displayName') || '').trim();
  const teamName = String(form.get('teamName') || '').trim();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Creating room…';
  try {
    await ensureAuth();
    const { data, error } = await supabase.rpc('create_auction_room', {
      p_room_name: roomName,
      p_display_name: displayName,
      p_team_name: teamName
    });
    if (error) throw error;
    await enterRoom(data);
    toast(`Room ${data.code} created. Invite your friends!`);
  } catch (error) {
    toast(error.message || 'Unable to create room.');
  } finally {
    button.disabled = false;
    button.innerHTML = 'Create auction room <span>↗</span>';
  }
}

async function handleJoin(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const roomCode = String(form.get('roomCode') || '').trim().toUpperCase();
  const displayName = String(form.get('displayName') || '').trim();
  const teamName = String(form.get('teamName') || '').trim();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Joining room…';
  try {
    await ensureAuth();
    const { data, error } = await supabase.rpc('join_auction_room', {
      p_code: roomCode,
      p_display_name: displayName,
      p_team_name: teamName
    });
    if (error) throw error;
    await enterRoom(data);
    toast(`Welcome to ${roomCode}!`);
  } catch (error) {
    toast(error.message || 'Unable to join room.');
  } finally {
    button.disabled = false;
    button.innerHTML = 'Join auction room <span>↗</span>';
  }
}

async function enterRoom(payload) {
  state.roomId = payload.room_id;
  state.teamId = payload.team_id;
  state.isHost = Boolean(payload.is_host);
  await refreshRoom();
  subscribeRoom();
  showRoom();
  startTimer();
}

async function refreshRoom() {
  if (!state.roomId || !supabase) return;
  if (state.refreshing) {
    state.refreshQueued = true;
    return;
  }
  state.refreshing = true;
  try {
    const roomId = state.roomId;
    const results = await Promise.all([
      supabase.from('auction_rooms').select('*').eq('id', roomId).single(),
      supabase.from('auction_members').select('*').eq('room_id', roomId).order('created_at'),
      supabase.from('auction_teams').select('*').eq('room_id', roomId).order('created_at'),
      supabase.from('auction_sessions').select('*').eq('room_id', roomId).single(),
      supabase.from('auction_players').select('*').order('name'),
      supabase.from('auction_player_states').select('*').eq('room_id', roomId),
      supabase.from('auction_squads').select('*').eq('room_id', roomId).order('created_at', { ascending: false }),
      supabase.from('auction_bids').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(15)
    ]);
    const [roomRes, membersRes, teamsRes, sessionRes, playersRes, statesRes, squadsRes, bidsRes] = results;
    for (const result of results) if (result.error) throw result.error;
    if (roomId !== state.roomId) return;
    state.room = roomRes.data;
    state.members = membersRes.data || [];
    state.teams = teamsRes.data || [];
    state.auction = sessionRes.data;
    state.players = playersRes.data || [];
    state.playerStates = statesRes.data || [];
    state.squads = squadsRes.data || [];
    state.bids = bidsRes.data || [];
    const myMember = state.members.find((member) => member.user_id === state.user?.id);
    if (myMember) {
      state.teamId = myMember.team_id;
      state.isHost = myMember.is_host;
    }
    renderRoom();
  } catch (error) {
    console.error('Auction refresh failed:', error);
    toast(error.message || 'Could not refresh the auction room.');
  } finally {
    state.refreshing = false;
    if (state.refreshQueued) {
      state.refreshQueued = false;
      refreshRoom();
    }
  }
}

function subscribeRoom() {
  if (!supabase || !state.roomId) return;
  if (state.channel) supabase.removeChannel(state.channel);
  const channel = supabase.channel(`auction-room-${state.roomId}`);
  ['auction_rooms', 'auction_members', 'auction_teams', 'auction_sessions', 'auction_player_states', 'auction_squads', 'auction_bids'].forEach((table) => {
    const filter = table === 'auction_rooms' ? `id=eq.${state.roomId}` : `room_id=eq.${state.roomId}`;
    channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => refreshRoom());
  });
  state.channel = channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') setConnection('Live connection', true);
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnection('Reconnecting…', false);
  });
}

function renderRoom() {
  if (!state.room || !state.auction) return;
  const phase = state.room.phase;
  $('room-title').textContent = state.room.name;
  $('room-code-label').textContent = `ROOM · ${state.room.code}`;
  $('waiting-code').textContent = state.room.code;
  $('room-phase-label').textContent = phase.toUpperCase();
  $('member-label').textContent = `${state.members.length} manager${state.members.length === 1 ? '' : 's'}`;
  $('host-chip').classList.toggle('hidden', !state.isHost);
  $('team-count').textContent = `${String(state.teams.length).padStart(2, '0')} / 10`;
  $('waiting-members').innerHTML = state.members.map((member) => `<span class="member-bubble">${escapeHtml(member.display_name)}${member.is_host ? ' ★' : ''}</span>`).join('');

  const auction = state.auction;
  const currentPlayer = state.players.find((player) => player.id === auction.current_player_id);
  const isActive = phase === 'live' && auction.lot_status === 'active' && currentPlayer;
  const isFinishedLot = ['sold', 'unsold'].includes(auction.lot_status) && currentPlayer;
  $('waiting-state').classList.toggle('hidden', Boolean(isActive || isFinishedLot));
  $('active-state').classList.toggle('hidden', !isActive);
  $('finished-state').classList.toggle('hidden', !isFinishedLot);
  $('auction-state-label').innerHTML = phase === 'live' ? '<i></i> LIVE AUCTION' : phase === 'complete' ? '<i></i> AUCTION COMPLETE' : '<i></i> WAITING ROOM';
  $('auction-state-label').classList.toggle('active', phase === 'live');
  $('lot-counter').textContent = `LOT ${String(auction.lot_number || 0).padStart(2, '0')}`;

  if (phase === 'lobby' || (phase === 'live' && !currentPlayer)) {
    const hostCanStart = state.isHost && phase === 'lobby';
    const hostCanNominate = state.isHost && phase === 'live';
    $('start-auction-btn').classList.toggle('hidden', !(hostCanStart || hostCanNominate));
    $('start-auction-btn').innerHTML = hostCanStart ? 'Start live auction <span>→</span>' : 'Nominate next player <span>→</span>';
    $('host-note').textContent = hostCanStart ? 'You are the host. Start when your managers are ready.' : hostCanNominate ? 'Select the next available player to bring them to the auction floor.' : phase === 'lobby' ? 'Waiting for the host to start the auction…' : 'Waiting for the host to nominate the next player…';
    $('waiting-state').querySelector('h2').innerHTML = phase === 'lobby' ? 'Build the room. <em>Own the game.</em>' : 'The auction is live. <em>Next player up.</em>';
    $('waiting-state').querySelector('p').textContent = phase === 'lobby' ? 'Share the invite code with your friends. Once everyone has joined, the host can start the auction.' : 'The current lot is complete. The host can bring the next available player to the auction floor.';
  }

  if (isActive) renderActiveLot(currentPlayer, auction);
  if (isFinishedLot) renderFinishedLot(currentPlayer, auction);
  renderTeams();
  renderSquad();
  renderActivity();
  renderPlayerPool();
  setConnection('Live connection', true);
}

function renderActiveLot(player, auction) {
  $('player-avatar').querySelector('span').textContent = initials(player.name);
  $('player-name').textContent = player.name;
  $('player-role').textContent = player.role.toUpperCase();
  $('player-country').textContent = player.country.toUpperCase();
  $('player-meta').textContent = player.speciality || player.role;
  $('player-base-price').textContent = money(player.base_price);
  $('current-bid').innerHTML = `${shortMoney(auction.current_bid)} <small>Cr</small>`;
  const leadingTeam = state.teams.find((team) => team.id === auction.current_team_id);
  $('current-leader').textContent = leadingTeam ? `Leading: ${leadingTeam.name}` : 'Waiting for the opening bid';
  const increment = Number(auction.min_increment || 0.05);
  const nextBid = auction.current_team_id ? Number(auction.current_bid) + increment : Number(auction.current_bid);
  $('next-bid-value').textContent = money(nextBid);
  $('bid-increment-label').textContent = `BID INCREMENT · ${money(increment)}`;
  const mine = state.teams.find((team) => team.id === state.teamId);
  $('your-team-label').textContent = `YOUR TEAM · ${mine ? mine.name.toUpperCase() : '—'}`;
  const canBid = Boolean(mine && leadingTeam?.id !== mine.id && Number(mine.budget) - Number(mine.spent) >= nextBid && state.squads.filter((squad) => squad.team_id === mine.id).length < mine.max_players);
  $('place-bid-btn').disabled = !canBid;
  $('place-bid-btn').querySelector('.bid-button-label').textContent = !mine ? 'NO TEAM' : leadingTeam?.id === mine.id ? 'YOU ARE LEADING' : canBid ? 'PLACE BID' : 'BID UNAVAILABLE';
  if (!mine) $('place-bid-btn').querySelector('small').textContent = 'Join a team to participate';
  else if (leadingTeam?.id === mine.id) $('place-bid-btn').querySelector('small').textContent = 'Your team holds the highest bid';
  else if (!canBid) $('place-bid-btn').querySelector('small').textContent = 'Check your purse and squad limit';
  else $('place-bid-btn').querySelector('small').textContent = 'Click to raise your paddle';
  $('timer').classList.remove('urgent');
}

function renderFinishedLot(player, auction) {
  const sold = auction.lot_status === 'sold';
  const winner = state.teams.find((team) => team.id === auction.current_team_id);
  $('finished-title').textContent = sold ? 'Player sold!' : 'Player unsold';
  $('finished-description').textContent = sold ? `${player.name} joins ${winner?.name || 'the winning franchise'}.` : `${player.name} goes back into the unsold list.`;
  $('finished-price').textContent = sold ? money(auction.current_bid) : 'No winning bid';
  $('finished-team').textContent = sold ? `WINNING TEAM · ${winner?.name || '—'}` : `BASE PRICE · ${money(player.base_price)}`;
  const complete = state.room?.phase === 'complete';
  $('next-player-btn').classList.toggle('hidden', !state.isHost || complete);
  $('next-player-note').textContent = complete ? 'Auction complete — every player in the pool has been auctioned.' : state.isHost ? 'Bring the next available player to the auction floor.' : 'Waiting for the host to nominate the next player…';
  if (complete) {
    $('finished-title').textContent = 'Auction complete!';
    $('finished-description').textContent = 'Every player in the pool has been auctioned. Review your final squad and remaining purse.';
    $('finished-team').textContent = 'FINAL RESULTS';
  }
}

function renderTeams() {
  const currentLeader = state.auction?.current_team_id;
  $('team-list').innerHTML = state.teams.map((team) => {
    const spent = Number(team.spent || 0);
    const budget = Number(team.budget || 120);
    const remaining = Math.max(0, budget - spent);
    const percentage = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
    const rosterCount = state.squads.filter((squad) => squad.team_id === team.id).length;
    const mine = team.id === state.teamId;
    return `<div class="team-item ${mine ? 'is-mine' : ''} ${team.id === currentLeader ? 'is-leading' : ''}"><span class="team-crest">${escapeHtml(initials(team.name))}</span><div class="team-item-main"><strong>${escapeHtml(team.name)}</strong><small>${rosterCount} / ${team.max_players} players · Spent ${money(spent)}</small></div><div class="team-budget"><strong>${money(remaining)}</strong><small>remaining</small></div><div class="budget-track"><span style="width:${percentage}%"></span></div></div>`;
  }).join('') || '<div class="empty-list">No teams have joined yet.</div>';
}

function renderSquad() {
  const mine = state.squads.filter((squad) => squad.team_id === state.teamId);
  $('your-squad-count').textContent = `${mine.length} PLAYER${mine.length === 1 ? '' : 'S'}`;
  const playerById = new Map(state.players.map((player) => [player.id, player]));
  $('your-squad-list').classList.toggle('empty-list', mine.length === 0);
  $('your-squad-list').innerHTML = mine.length ? mine.map((squad) => {
    const player = playerById.get(squad.player_id);
    if (!player) return '';
    return `<div class="squad-row"><span class="mini-avatar">${escapeHtml(initials(player.name))}</span><div class="row-main"><strong>${escapeHtml(player.name)}</strong><small>${escapeHtml(player.role)} · ${escapeHtml(player.country)}</small></div><span class="row-price">${money(squad.price)}</span></div>`;
  }).join('') : 'Your players will appear here when you win a bid.';
}

function renderActivity() {
  const latest = state.bids.slice(0, 10);
  const teamsById = new Map(state.teams.map((team) => [team.id, team]));
  const playersById = new Map(state.players.map((player) => [player.id, player]));
  $('activity-list').innerHTML = latest.length ? latest.map((bid) => {
    const team = teamsById.get(bid.team_id);
    const player = playersById.get(bid.player_id);
    const time = new Date(bid.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `<div class="activity-row"><span class="mini-avatar">${escapeHtml(initials(team?.name || 'BID'))}</span><div class="row-main"><strong>${escapeHtml(team?.name || 'A team')} bid on ${escapeHtml(player?.name || 'a player')}</strong><small>${time}</small></div><span class="row-price">${money(bid.amount)}</span></div>`;
  }).join('') : '<div class="empty-list">Bids and player results will appear here.</div>';
}

function renderPlayerPool() {
  const statusByPlayer = new Map(state.playerStates.map((item) => [item.player_id, item.status]));
  const available = state.players.filter((player) => statusByPlayer.get(player.id) === 'available');
  const sorted = [...state.players].sort((a, b) => {
    const aStatus = statusByPlayer.get(a.id);
    const bStatus = statusByPlayer.get(b.id);
    const rank = { current: 0, available: 1, sold: 2, unsold: 3 };
    return (rank[aStatus] ?? 4) - (rank[bStatus] ?? 4) || a.name.localeCompare(b.name);
  });
  $('pool-count').textContent = `${available.length} LEFT`;
  $('pool-list').innerHTML = sorted.slice(0, 14).map((player) => {
    const status = statusByPlayer.get(player.id) || 'available';
    return `<div class="pool-row"><span class="mini-avatar">${escapeHtml(initials(player.name))}</span><div class="row-main"><strong>${escapeHtml(player.name)}</strong><small>${escapeHtml(player.role)} · ${money(player.base_price)}</small></div><span class="pool-status ${status}">${status.toUpperCase()}</span></div>`;
  }).join('') || '<div class="empty-list">No players in the pool.</div>';
}

async function startAuction() {
  if (!state.isHost) return;
  try {
    const { error } = await supabase.rpc('start_auction', { p_room_id: state.roomId });
    if (error) throw error;
    await refreshRoom();
    toast('The auction is live. Good luck!');
  } catch (error) { toast(error.message || 'Could not start the auction.'); }
}

async function nominateNextPlayer() {
  if (!state.isHost) return;
  try {
    const { error } = await supabase.rpc('nominate_next_player', { p_room_id: state.roomId });
    if (error) throw error;
    await refreshRoom();
  } catch (error) { toast(error.message || 'Could not nominate the next player.'); }
}

async function placeBid() {
  const button = $('place-bid-btn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { error } = await supabase.rpc('place_auction_bid', { p_room_id: state.roomId });
    if (error) throw error;
    await refreshRoom();
  } catch (error) {
    toast(error.message || 'Your bid could not be placed.');
    await refreshRoom();
  }
}

async function settleLot() {
  if (!state.isHost || state.settling || state.auction?.lot_status !== 'active') return;
  state.settling = true;
  try {
    const { error } = await supabase.rpc('settle_current_lot', { p_room_id: state.roomId });
    if (error) throw error;
    await refreshRoom();
  } catch (error) {
    toast(error.message || 'Could not close bidding.');
  } finally {
    state.settling = false;
  }
}

function startTimer() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => {
    const auction = state.auction;
    if (!auction || auction.lot_status !== 'active' || !auction.ends_at) return;
    const remaining = Math.max(0, Math.ceil((new Date(auction.ends_at).getTime() - Date.now()) / 1000));
    const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
    const seconds = String(remaining % 60).padStart(2, '0');
    $('timer').textContent = `${minutes}:${seconds}`;
    $('timer').classList.toggle('urgent', remaining <= 5);
    $('timer-bar').style.width = `${Math.min(100, (remaining / 20) * 100)}%`;
    if (remaining === 0 && state.isHost) settleLot();
  }, 400);
}

async function copyRoomCode() {
  const code = state.room?.code;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    toast('Invite code copied. Share it with your friends!');
  } catch {
    toast(`Room code: ${code}`);
  }
}

$('create-form').addEventListener('submit', handleCreate);
$('join-form').addEventListener('submit', handleJoin);
$('start-auction-btn').addEventListener('click', () => state.room?.phase === 'lobby' ? startAuction() : nominateNextPlayer());
$('next-player-btn').addEventListener('click', nominateNextPlayer);
$('place-bid-btn').addEventListener('click', placeBid);
$('copy-code-btn').addEventListener('click', copyRoomCode);
$('copy-code-inline').addEventListener('click', copyRoomCode);
$('leave-room-btn').addEventListener('click', showHome);
$('brand-home').addEventListener('click', (event) => { event.preventDefault(); showHome(); });

if (configured) {
  setConnection('Connecting…', false);
  ensureAuth().then(() => setConnection('Ready to play', true)).catch((error) => {
    setConnection('Connection issue', false);
    console.warn(error);
  });
  $('setup-hint').textContent = 'Online multiplayer is enabled. Create a room and share its six-character invite code.';
} else {
  setConnection('Setup required', false);
  $('setup-hint').innerHTML = 'Online multiplayer needs your Supabase project keys. Open <strong>README.md</strong> and follow the setup steps.';
}
