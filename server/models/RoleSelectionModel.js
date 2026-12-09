// 角色选角阶段（优先选角 / 全员选角）
const db = require('../config/db');
const { randomInt } = require('node:crypto');
const GameModel = require('./GameModel');

const ROLE_SELECTION_MODES = ['random', 'priority', 'all'];

function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch (e) { return null; }
  }
  return value;
}

class RoleSelectionModel {
  static get MODES() { return ROLE_SELECTION_MODES; }

  static _rolePool(roomConfig) {
    if (!roomConfig || !roomConfig.roles) return [];
    return [...(roomConfig.roles.good || []), ...(roomConfig.roles.evil || [])];
  }

  static _seatedPlayers(connection, roomId) {
    return connection.execute(
      `SELECT open_id as openId, nick_name as nickName, avatar_url as avatarUrl, seat_number as seatNumber
       FROM room_players WHERE room_id = ? AND seat_number >= 1 ORDER BY seat_number`,
      [roomId]
    ).then(([rows]) => rows);
  }

  static async _statsByOpenId(openIds) {
    if (!openIds || openIds.length === 0) return new Map();
    const players = await GameModel.getPlayersStatsBatch(openIds, null);
    return new Map(players.map(p => [p.openId, p]));
  }

  static _wrNormMap(players, statsByOpenId) {
    const values = players.map(p => {
      const stat = statsByOpenId.get(p.openId);
      return stat && typeof stat.totalWinRate === 'number' ? stat.totalWinRate : 0;
    });
    const min = Math.min(...values);
    const max = Math.max(...values);
    const map = new Map();
    players.forEach((p, i) => {
      map.set(p.openId, max > min ? (values[i] - min) / (max - min) : 0);
    });
    return map;
  }

  static _weightedPick(candidates, wrNormMap) {
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    const weights = candidates.map(p => Math.exp(-2 * (wrNormMap.get(p.openId) || 0)));
    const total = weights.reduce((a, b) => a + b, 0);
    const r = (randomInt(0, 1000000000) / 1000000000) * total;
    let acc = 0;
    for (let i = 0; i < candidates.length; i++) {
      acc += weights[i];
      if (r <= acc) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  static _weightedShuffle(candidates, wrNormMap) {
    const pool = [...candidates];
    const result = [];
    while (pool.length > 0) {
      const chosen = this._weightedPick(pool, wrNormMap);
      result.push(chosen);
      pool.splice(pool.indexOf(chosen), 1);
    }
    return result;
  }

  static _buildPriorityAssignment(players, rolePool, picks, priorityOpenId, wrNormMap) {
    if (rolePool.length !== players.length) {
      throw new Error(`角色配置人数（${rolePool.length}）与上座人数（${players.length}）不一致，请调整角色配置或座位`);
    }

    const assignment = {};
    const priorityRole = picks[priorityOpenId];
    if (!priorityRole) throw new Error('优先权玩家未选择角色');

    const pool = [...rolePool];
    const idx = pool.indexOf(priorityRole);
    if (idx < 0) throw new Error('优先权玩家选择了非法角色');
    pool.splice(idx, 1);

    assignment[priorityOpenId] = priorityRole;
    const others = players.filter(p => p.openId !== priorityOpenId);
    const shuffledOthers = this._weightedShuffle(others, wrNormMap);
    shuffledOthers.forEach((p, i) => { assignment[p.openId] = pool[i]; });
    return assignment;
  }

  static _buildAllAssignment(players, rolePool, picks, wrNormMap) {
    if (rolePool.length !== players.length) {
      throw new Error(`角色配置人数（${rolePool.length}）与上座人数（${players.length}）不一致，请调整角色配置或座位`);
    }

    const assignment = {};
    const capacity = {};
    rolePool.forEach(role => { capacity[role] = (capacity[role] || 0) + 1; });

    const unassigned = new Set(players.map(p => p.openId));
    const distinctRoles = Array.from(new Set(rolePool));

    // 1. 先满足各自的第一志愿；冲突时按胜率加权随机截断
    for (const role of distinctRoles) {
      const cap = capacity[role] || 0;
      if (cap <= 0) continue;
      const claimants = players.filter(p => picks[p.openId] === role);
      if (claimants.length === 0) continue;
      let chosen = claimants;
      if (claimants.length > cap) {
        chosen = [];
        const pool = [...claimants];
        for (let i = 0; i < cap && pool.length > 0; i++) {
          const picked = this._weightedPick(pool, wrNormMap);
          chosen.push(picked);
          pool.splice(pool.indexOf(picked), 1);
        }
      }
      chosen.forEach(p => {
        assignment[p.openId] = role;
        unassigned.delete(p.openId);
        capacity[role]--;
      });
    }

    // 2. 剩余玩家按胜率加权随机排序，依次领取剩余角色
    //    注意：按去重后的角色遍历，capacity 已是数量；若直接遍历 rolePool 会把重复角色（如 loyal）重复计数
    const remaining = [];
    for (const role of distinctRoles) {
      for (let i = 0; i < (capacity[role] || 0); i++) remaining.push(role);
    }
    const ordered = this._weightedShuffle(players.filter(p => unassigned.has(p.openId)), wrNormMap);
    ordered.forEach((p, i) => { assignment[p.openId] = remaining[i]; });

    return assignment;
  }

  static _toAssignedRoles(players, assignment) {
    return players.map(p => assignment[p.openId]);
  }

  static async start(roomId, hostOpenId, room) {
    if (!room || !room.roomConfig) throw new Error('房间配置缺失');
    const mode = room.roomConfig.roleSelectMode || 'random';
    if (mode === 'random') throw new Error('随机模式不需要选角');

    const existing = await db.query('SELECT * FROM room_role_selections WHERE room_id = ?', [roomId]);
    if (existing.length > 0) {
      const row = existing[0];
      if (row.status === 'pending' || row.status === 'starting') {
        return this._sanitize(row, hostOpenId);
      }
      await db.query('DELETE FROM room_role_selections WHERE room_id = ?', [roomId]);
    }

    const players = await db.query(
      `SELECT open_id as openId, nick_name as nickName, avatar_url as avatarUrl, seat_number as seatNumber
       FROM room_players WHERE room_id = ? AND seat_number >= 1 ORDER BY seat_number`,
      [roomId]
    );
    if (players.length < 5) throw new Error('至少需要5人才能开始游戏');
    const rolePool = this._rolePool(room.roomConfig);
    if (rolePool.length !== players.length) {
      throw new Error(`角色配置人数（${rolePool.length}）与上座人数（${players.length}）不一致，请调整角色配置或座位`);
    }
    const readyRows = await db.query(
      `SELECT open_id as openId FROM room_players WHERE room_id = ? AND seat_number >= 1 AND (is_ready = TRUE OR open_id = ?)`,
      [roomId, room.ownerId]
    );
    if (readyRows.length < players.length) throw new Error('还有玩家未准备');

    let priorityOpenId = null;
    if (mode === 'priority') {
      const statsByOpenId = await this._statsByOpenId(players.map(p => p.openId));
      const wrNormMap = this._wrNormMap(players, statsByOpenId);
      priorityOpenId = this._weightedPick(players, wrNormMap).openId;
    }

    const totalPlayers = mode === 'priority' ? 1 : players.length;
    await db.query(
      `INSERT INTO room_role_selections (room_id, mode, status, priority_open_id, picks, total_players)
       VALUES (?, ?, 'pending', ?, '{}', ?)`,
      [roomId, mode, priorityOpenId, totalPlayers]
    );

    const row = (await db.query('SELECT * FROM room_role_selections WHERE room_id = ?', [roomId]))[0];
    return this._sanitize(row, hostOpenId);
  }

  static async get(roomId, viewerOpenId) {
    const rows = await db.query('SELECT * FROM room_role_selections WHERE room_id = ?', [roomId]);
    if (rows.length === 0) return null;
    return this._sanitize(rows[0], viewerOpenId);
  }

  static _sanitize(row, viewerOpenId) {
    if (!row) return null;
    const picks = parseJson(row.picks) || {};
    return {
      mode: row.mode,
      status: row.status,
      prioritySelf: !!viewerOpenId && !!row.priority_open_id && row.priority_open_id === viewerOpenId,
      myPick: viewerOpenId ? (picks[viewerOpenId] || null) : null,
      pickedCount: Object.keys(picks).length,
      totalPlayers: Number(row.total_players) || 0
    };
  }

  static async submitPick(roomId, openId, role) {
    if (!openId || !role) throw new Error('缺少必要参数');

    return db.transaction(async connection => {
      const [rows] = await connection.execute(
        'SELECT * FROM room_role_selections WHERE room_id = ? FOR UPDATE',
        [roomId]
      );
      if (rows.length === 0) throw new Error('选角阶段不存在');
      const row = rows[0];
      if (row.status !== 'pending') throw new Error('选角阶段状态已变更');

      const players = await this._seatedPlayers(connection, roomId);
      const player = players.find(p => p.openId === openId);
      if (!player) throw new Error('仅上座玩家可选角');
      if (row.mode === 'priority' && row.priority_open_id !== openId) {
        throw new Error('你不是优先权玩家');
      }

      const [roomRows] = await connection.execute('SELECT room_config FROM rooms WHERE id = ?', [roomId]);
      if (roomRows.length === 0) throw new Error('房间不存在');
      const roomConfig = parseJson(roomRows[0].room_config);
      const rolePool = this._rolePool(roomConfig);
      if (!rolePool.includes(role)) throw new Error('非法角色');

      const picks = parseJson(row.picks) || {};
      picks[openId] = role;
      const pickedCount = Object.keys(picks).length;
      const totalPlayers = Number(row.total_players) || players.length;
      const complete = pickedCount >= totalPlayers;

      let assignedRoles = null;
      if (complete) {
        const statsByOpenId = await this._statsByOpenId(players.map(p => p.openId));
        const wrNormMap = this._wrNormMap(players, statsByOpenId);
        let assignment;
        if (row.mode === 'priority') {
          assignment = this._buildPriorityAssignment(players, rolePool, picks, row.priority_open_id, wrNormMap);
        } else {
          assignment = this._buildAllAssignment(players, rolePool, picks, wrNormMap);
        }
        assignedRoles = this._toAssignedRoles(players, assignment);
        await connection.execute(
          `UPDATE room_role_selections SET picks = ?, status = 'starting' WHERE room_id = ?`,
          [JSON.stringify(picks), roomId]
        );
      } else {
        await connection.execute(
          'UPDATE room_role_selections SET picks = ? WHERE room_id = ?',
          [JSON.stringify(picks), roomId]
        );
      }

      const updated = (await connection.execute('SELECT * FROM room_role_selections WHERE room_id = ?', [roomId]))[0];
      return {
        shouldStart: complete,
        assignedRoles,
        selection: this._sanitize(updated, openId)
      };
    });
  }

  static async complete(roomId) {
    await db.query('DELETE FROM room_role_selections WHERE room_id = ?', [roomId]);
  }

  static async rollbackToPending(roomId) {
    await db.query("UPDATE room_role_selections SET status = 'pending' WHERE room_id = ?", [roomId]);
  }

  static async cancel(roomId) {
    await db.query('DELETE FROM room_role_selections WHERE room_id = ?', [roomId]);
  }
}

module.exports = RoleSelectionModel;
