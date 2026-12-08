const db = require('../config/db');
const {
  makeUserId, createRoomWithPlayers, startGame, getGameState,
  apiPost, apiGet, buildStandardRoomConfig
} = require('./helpers/testHelper');

const TS = Date.now();

function priorityConfig() {
  const config = buildStandardRoomConfig(5);
  config.roleSelectMode = 'priority';
  return config;
}

function allConfig() {
  const config = buildStandardRoomConfig(5);
  config.roleSelectMode = 'all';
  return config;
}

describe('19 — 角色选角模式', () => {
  beforeAll(async () => {
    await db.initPool();
  });

  afterAll(async () => {
    await db.closePool();
  });

  it('19-1 priority：进入选角阶段，优先权玩家提交后自动开局', async () => {
    const { roomId, hostId, players } = await createRoomWithPlayers(5, priorityConfig());
    const start = await startGame(roomId, hostId);

    expect(start.success).toBe(true);
    expect(start.roleSelection).toBeTruthy();
    expect(start.roleSelection.mode).toBe('priority');
    expect(start.roleSelection.status).toBe('pending');

    const rows = await db.query(
      'SELECT priority_open_id as priorityOpenId FROM room_role_selections WHERE room_id = ?',
      [roomId]
    );
    expect(rows.length).toBe(1);
    const priorityOpenId = rows[0].priorityOpenId;
    expect(players.some(p => p.openId === priorityOpenId)).toBe(true);

    const pick = await apiPost(`/api/rooms/${roomId}/role-select/pick`, {
      openId: priorityOpenId,
      role: 'merlin'
    });
    expect(pick.status).toBe(200);
    expect(pick.body.success).toBe(true);
    expect(pick.body.gameId).toBeTruthy();

    const state = await getGameState(pick.body.gameId);
    expect(state.success).toBe(true);
    const me = state.players.find(p => p.openId === priorityOpenId);
    expect(me.role).toBe('merlin');
  });

  it('19-2 all：全员提交后自动开局，且不泄露他人选择', async () => {
    const { roomId, hostId, players } = await createRoomWithPlayers(5, allConfig());
    const start = await startGame(roomId, hostId);

    expect(start.success).toBe(true);
    expect(start.roleSelection.mode).toBe('all');

    let last = null;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const res = await apiPost(`/api/rooms/${roomId}/role-select/pick`, {
        openId: p.openId,
        role: 'merlin'
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      last = res.body;
    }

    expect(last.gameId).toBeTruthy();

    const state = await getGameState(last.gameId);
    expect(state.success).toBe(true);
    expect(state.players.length).toBe(5);
    const merlinCount = state.players.filter(p => p.role === 'merlin').length;
    expect(merlinCount).toBe(1);

    const roomRes = await apiGet(`/api/rooms/${roomId}?openId=${players[0].openId}`);
    const roleSelection = roomRes.body.room && roomRes.body.room.roleSelection;
    expect(roleSelection).toBeFalsy();
  });

  it('19-3 all：选角阶段响应不包含 picks / priorityOpenId', async () => {
    const { roomId, hostId, players } = await createRoomWithPlayers(5, allConfig());
    const start = await startGame(roomId, hostId);
    expect(start.roleSelection).toBeTruthy();

    const roomRes = await apiGet(`/api/rooms/${roomId}?openId=${players[0].openId}`);
    const roleSelection = roomRes.body.room.roleSelection;
    expect(roleSelection).toBeTruthy();
    expect(roleSelection.picks).toBeUndefined();
    expect(roleSelection.priorityOpenId).toBeUndefined();
    expect(roleSelection.myPick).toBeNull();
  });

  it('19-4 priority：非优先权玩家提交被拒', async () => {
    const { roomId, hostId, players } = await createRoomWithPlayers(5, priorityConfig());
    const start = await startGame(roomId, hostId);
    expect(start.roleSelection).toBeTruthy();

    const rows = await db.query(
      'SELECT priority_open_id as priorityOpenId FROM room_role_selections WHERE room_id = ?',
      [roomId]
    );
    const priorityOpenId = rows[0].priorityOpenId;
    const other = players.find(p => p.openId !== priorityOpenId);
    const res = await apiPost(`/api/rooms/${roomId}/role-select/pick`, {
      openId: other.openId,
      role: 'merlin'
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/优先权/);
  });

  it('19-5 host cancel：房主可取消选角阶段', async () => {
    const { roomId, hostId } = await createRoomWithPlayers(5, allConfig());
    const start = await startGame(roomId, hostId);
    expect(start.roleSelection).toBeTruthy();

    const cancel = await apiPost(`/api/rooms/${roomId}/role-select/cancel`, { openId: hostId });
    expect(cancel.status).toBe(200);
    expect(cancel.body.success).toBe(true);

    const rows = await db.query('SELECT * FROM room_role_selections WHERE room_id = ?', [roomId]);
    expect(rows.length).toBe(0);
  });

  it('19-7 roleSelectMode 非法值 → 400', async () => {
    const config = buildStandardRoomConfig(5);
    config.roleSelectMode = 'unknown';
    const hostId = makeUserId();
    const res = await apiPost('/api/rooms/create', {
      hostOpenId: hostId,
      hostNickName: 'T',
      hostAvatarUrl: '',
      roomConfig: config
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/roleSelectMode/);
  });

  it('19-6 start again：取消后可重新进入选角阶段', async () => {
    const { roomId, hostId } = await createRoomWithPlayers(5, allConfig());
    const first = await startGame(roomId, hostId);
    expect(first.roleSelection).toBeTruthy();

    await apiPost(`/api/rooms/${roomId}/role-select/cancel`, { openId: hostId });
    const second = await startGame(roomId, hostId);
    expect(second.success).toBe(true);
    expect(second.roleSelection).toBeTruthy();
    expect(second.roleSelection.status).toBe('pending');
  });
});
