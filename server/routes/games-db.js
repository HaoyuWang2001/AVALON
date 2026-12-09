// 游戏逻辑API路由（数据库版本）
const express = require('express');

// users.titles JSON 列 → 字符串数组（空值 → []）
function parseTitles(v) {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim());
  try {
    const arr = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : [];
  } catch (e) {
    return [];
  }
}
const { GameModel, RoomModel, ScoreModel, RoleSelectionModel } = require('../models');
const socket = require('../config/socket');

// mysql2 默认会把 JSON 列解析为 JS 对象，因此读取时需兼容 string 与 object
function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (e) {
      return value;
    }
  }
  return value;
}

function emitGame(roomId, gameId) {
  socket.emitToRoom(roomId, 'gameUpdated', { roomId, gameId });
}

// 从 gameId 解析 room_id 后广播 gameUpdated（客户端游戏操作请求只携带 gameId）
async function emitGameForGame(gameId) {
  try {
    const db = require('../config/db');
    const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
    if (gameRecord && gameRecord.room_id) {
      emitGame(gameRecord.room_id, gameId);
    }
  } catch (e) {
    console.error('emitGameForGame 失败:', e.message);
  }
}

function createRouter() {
  const router = express.Router();
  
  // 按用户查历史对局（个人战绩）——必须注册在 /:gameId 之前，避免被参数路由吞掉
  router.get('/history/user', async (req, res) => {
    try {
      const openId = req.query.subjectOpenId || req.query.openId;

      if (!openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const db = require('../config/db');
      // limit=0 表示全量（去掉 LIMIT）；其余保持 1-100 夹取，缺省 10
      const rawLimit = parseInt(req.query.limit, 10);
      const wantsAll = req.query.limit === '0' || rawLimit === 0;
      const limitClause = wantsAll ? '' : `LIMIT ${Math.min(Math.max(rawLimit || 10, 1), 100)}`;
      const history = await db.query(
        `SELECT g.id as gameId, g.room_id as roomId, g.game_result as gameResult,
                gp.role, gp.side,
                (SELECT COUNT(*) FROM game_players WHERE game_id = g.id) as playerCount,
                TIMESTAMPDIFF(SECOND, g.created_at, g.ended_at) as durationSeconds,
                g.created_at as createdAt
         FROM games g
         JOIN game_players gp ON gp.game_id = g.id AND gp.open_id = ?
         WHERE g.status = 'ended'
         ORDER BY g.created_at DESC
         ${limitClause}`,
        [openId]
      );

      const parsedHistory = history.map(record => ({
        ...record,
        gameResult: record.gameResult ? parseJson(record.gameResult) : null
      }));

      res.json({
        success: true,
        history: parsedHistory,
        count: parsedHistory.length
      });
    } catch (error) {
      console.error('获取用户历史对局API错误:', error);
      res.status(500).json({
        success: false,
        message: error.message || '获取用户历史对局失败'
      });
    }
  });

  // 个人胜率统计——必须注册在 /:gameId 之前
  router.get('/stats', async (req, res) => {
    try {
      const openId = req.query.subjectOpenId || req.query.openId;
      const viewerOpenId = req.query.viewerOpenId || null;

      if (!openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const db = require('../config/db');
      const rows = await db.query(
        `SELECT gp.role, gp.side,
                CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(g.game_result, '$.winner')) = gp.side THEN 1 ELSE 0 END as isWin
         FROM games g
         JOIN game_players gp ON gp.game_id = g.id AND gp.open_id = ?
         WHERE g.status = 'ended' AND COALESCE(g.room_number, g.room_id, '') <> '000000'`,
        [openId]
      );

      const stats = {
        totalGames: rows.length,
        totalWins: 0,
        goodGames: 0,
        goodWins: 0,
        evilGames: 0,
        evilWins: 0,
        roles: {}
      };
      const roleMap = {};
      for (const row of rows) {
        const isWin = Number(row.isWin) === 1;
        if (isWin) stats.totalWins++;
        if (row.side === 'good') { stats.goodGames++; if (isWin) stats.goodWins++; }
        if (row.side === 'evil') { stats.evilGames++; if (isWin) stats.evilWins++; }
        if (!roleMap[row.role]) roleMap[row.role] = { role: row.role, games: 0, wins: 0 };
        roleMap[row.role].games++;
        if (isWin) roleMap[row.role].wins++;
      }
      stats.totalWinRate = stats.totalGames > 0 ? Math.round(stats.totalWins / stats.totalGames * 1000) / 10 : 0;
      stats.goodWinRate = stats.goodGames > 0 ? Math.round(stats.goodWins / stats.goodGames * 1000) / 10 : 0;
      stats.evilWinRate = stats.evilGames > 0 ? Math.round(stats.evilWins / stats.evilGames * 1000) / 10 : 0;
      stats.roles = Object.values(roleMap).map(r => ({
        ...r,
        winRate: r.games > 0 ? Math.round(r.wins / r.games * 1000) / 10 : 0
      }));

      // 公开胜率 + 阈值门控（本人始终可见）
      const [urow] = await db.query('SELECT public_winrate, titles FROM users WHERE open_id = ?', [openId]);
      const publicWinrate = urow && urow.public_winrate === 0 ? 0 : 1;
      const threshold = await GameModel.getWinRateThreshold();
      const isSelf = !!viewerOpenId && viewerOpenId === openId;
      stats.publicWinrate = publicWinrate;
      stats.titles = parseTitles(urow && urow.titles); // 称谓公开（不受胜率可见性门控）
      stats.rateVisible = isSelf || (publicWinrate === 1 && stats.totalGames >= threshold);
      stats.threshold = threshold;
      // 总胜率排名（与 champions 同口径；不在榜 = null）
      stats.rank = await GameModel.getWinRateRank(openId);

      // 积分 + 求和明细（跟随胜率可见性，不可见时不下发）
      if (stats.rateVisible) {
        const [scoreRow] = await db.query(
          `SELECT COUNT(*) AS games,
                  SUM(CASE WHEN s.win_score > 0 THEN 1 ELSE 0 END) AS wins,
                  COALESCE(SUM(s.base), 0) AS baseSum,
                  COALESCE(SUM(s.win_score), 0) AS winSum,
                  COALESCE(SUM(s.role_score), 0) AS roleSum,
                  COALESCE(SUM(s.award_score), 0) AS awardSum,
                  COALESCE(SUM(s.block_score), 0) AS blockSum,
                  COALESCE(SUM(s.total), 0) AS total
           FROM game_player_scores s
           JOIN games gs ON gs.id = s.game_id
           WHERE s.open_id = ?
             AND gs.status = 'ended'
             AND COALESCE(gs.room_number, gs.room_id, '') <> '000000'
             AND COALESCE(gs.source, 'online') <> 'offline'`,
          [openId]
        );
        const r2 = n => Math.round(Number(n) * 100) / 100;
        const games = Number(scoreRow.games) || 0;
        const wins = Number(scoreRow.wins) || 0;
        const baseSum = r2(scoreRow.baseSum);
        const winSum = r2(scoreRow.winSum);
        const roleSum = r2(scoreRow.roleSum);
        const awardSum = r2(scoreRow.awardSum);
        const blockSum = r2(scoreRow.blockSum);
        const rawTotal = r2(baseSum + winSum + roleSum + awardSum + blockSum);
        // 累计保底：原始合计为负时，积分按 0 计（明细仍展示原始值）
        const total = Math.max(0, rawTotal);
        stats.score = total;
        stats.scoreDetail = {
          games,
          wins,
          losses: games - wins,
          baseSum,
          winSum,
          roleSum,
          awardSum,
          blockSum,
          rawTotal,
          total,
          floored: rawTotal < 0,
          avg: games > 0 ? r2(rawTotal / games) : 0
        };
      }

      // MVP/SVP 获得数（收到的票数累计；跟随胜率可见性，不可见时不下发）
      if (stats.rateVisible) {
        const avRows = await db.query(
          `SELECT v.award, COUNT(*) AS cnt
           FROM game_award_votes v
           JOIN games g ON g.id = v.game_id
           WHERE v.target_open_id = ? AND v.state = 'voted'
             AND g.status = 'ended' AND COALESCE(g.room_number, g.room_id, '') <> '000000'
           GROUP BY v.award`,
          [openId]
        );
        stats.mvpCount = 0;
        stats.svpCount = 0;
        for (const r of avRows) {
          if (r.award === 'mvp') stats.mvpCount = Number(r.cnt);
          if (r.award === 'svp') stats.svpCount = Number(r.cnt);
        }
      }

      // 是否已存在（viewer → subject）待处理的好友申请（供"申请好友"按钮禁用判断）
      stats.friendRequestPending = false;
      if (viewerOpenId && viewerOpenId !== openId) {
        const pending = await db.query(
          'SELECT 1 FROM friend_requests WHERE from_open_id = ? AND to_open_id = ? LIMIT 1',
          [viewerOpenId, openId]
        );
        stats.friendRequestPending = pending.length > 0;
      }

      res.json({ success: true, stats });
    } catch (error) {
      console.error('获取个人胜率API错误:', error);
      res.status(500).json({
        success: false,
        message: error.message || '获取个人胜率失败'
      });
    }
  });

  // 批量玩家胜率（观众席/好友列表等）：传入 openIds，返回按 胜率→场次 排序的必要信息
  router.get('/stats/batch', async (req, res) => {
    try {
      const raw = (req.query.openIds || '').toString();
      const viewerOpenId = req.query.viewerOpenId || null;
      const ids = raw.split(',').map(s => s.trim()).filter(Boolean);
      const players = await GameModel.getPlayersStatsBatch(ids, viewerOpenId);
      res.json({ success: true, players });
    } catch (error) {
      console.error('批量玩家胜率API错误:', error);
      res.status(500).json({ success: false, message: error.message || '获取批量玩家胜率失败' });
    }
  });

  // 排行榜：全部达标（局数>=阈值且公开胜率）玩家，按名次区间分页（固定 pageSize 行/页）
  router.get('/stats/leaderboard', async (req, res) => {
    try {
      const db = require('../config/db');
      const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 20, 1), 50);
      const viewerOpenId = req.query.viewerOpenId || null;
      const list = await GameModel.getWinRateLeaderboard();
      const total = list.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      let page = parseInt(req.query.page, 10) || 1;
      if (page < 1) page = 1;
      if (page > totalPages) page = totalPages;
      const start = (page - 1) * pageSize;
      const slice = list.slice(start, start + pageSize);

      // 本页好友标记（相对 viewer）；一次查询
      const friendSet = new Set();
      if (viewerOpenId && slice.length > 0) {
        const ids = slice.map(p => p.openId);
        const placeholders = ids.map(() => '?').join(',');
        const fr = await db.query(
          `SELECT friend_open_id as openId FROM friendships
           WHERE user_open_id = ? AND friend_open_id IN (${placeholders})`,
          [viewerOpenId, ...ids]
        );
        fr.forEach(r => friendSet.add(r.openId));
      }

      const players = slice.map(p => ({
        rank: p.rank,
        openId: p.openId,
        nickName: p.nickName,
        avatarUrl: p.avatarUrl,
        uniqueId: p.uniqueId,
        games: p.games,
        wins: p.wins,
        score: p.score || 0,
        winRate: p.winRate,
        mvpCount: p.mvpCount || 0,
        svpCount: p.svpCount || 0,
        titles: p.titles || [],
        isFriend: friendSet.has(p.openId),
        isSelf: !!viewerOpenId && viewerOpenId === p.openId
      }));

      res.json({ success: true, players, page, pageSize, total, totalPages });
    } catch (error) {
      console.error('排行榜API错误:', error);
      res.status(500).json({ success: false, message: error.message || '获取排行榜失败' });
    }
  });
  
  // 开始游戏（仅房主）
  router.post('/start', async (req, res) => {
    try {
      const { roomId, openId } = req.body;
      
      if (!roomId) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少房间ID' 
        });
      }
      if (!openId) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少必要参数' 
        });
      }

      const room = await RoomModel.getById(roomId);
      if (!room) {
        return res.status(404).json({ success: false, message: '房间不存在' });
      }
      if (room.ownerId !== openId) {
        return res.status(403).json({ success: false, message: '仅房主可开始游戏' });
      }

      const roleSelectMode = (room.roomConfig && room.roomConfig.roleSelectMode) || 'random';
      if (roleSelectMode !== 'random') {
        const roleSelection = await RoleSelectionModel.start(roomId, openId, room);
        socket.emitToRoom(roomId, 'roomUpdated', { roomId });
        return res.json({ success: true, roleSelection });
      }
      
      const game = await GameModel.start(roomId);
      
      // GameModel.start() now returns { gameId, ... }; fallback for old style
      const gameId = game.gameId || game.roomId;
      
      emitGame(roomId, gameId);

      res.json({
        success: true,
        gameId,
        game
      });
    } catch (error) {
      console.error('开始游戏API错误:', error);
      
      // 根据错误类型返回不同的状态码
      if (error.message.includes('房间不存在') || 
          error.message.includes('游戏已开始')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      if (error.message.includes('至少需要') || 
          error.message.includes('还有玩家未准备') ||
          error.message.includes('不一致')) {
        return res.status(400).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      res.status(500).json({ 
        success: false, 
        message: error.message || '开始游戏失败' 
      });
    }
  });
  
  // 获取游戏状态
  router.get('/:gameId', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.query;
      
      if (!gameId) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少游戏ID' 
        });
      }
      
      const result = await GameModel.getState(gameId, openId);
      
      res.json(result);
    } catch (error) {
      console.error('获取游戏状态API错误:', error);
      
      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      res.status(500).json({ 
        success: false, 
        message: error.message || '获取游戏状态失败' 
      });
    }
  });
  
  // 提交提名队伍
  router.post('/submitNomination', async (req, res) => {
    try {
      const { gameId, openId, nominatedTeam, forcedCar } = req.body;
      
      if (!gameId || !openId || !nominatedTeam || !Array.isArray(nominatedTeam)) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少必要参数' 
        });
      }
      
      const result = await GameModel.submitNomination(gameId, openId, nominatedTeam, forcedCar === true);
      
      await emitGameForGame(req.body.gameId);

      res.json(result);
    } catch (error) {
      console.error('提交提名API错误:', error);
      
      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      if (error.message.includes('当前不是发车阶段') ||
          error.message.includes('只有队长才能提名') ||
          error.message.includes('需要') ||
          error.message.includes('强制车')) {
        return res.status(400).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      res.status(500).json({ 
        success: false, 
        message: error.message || '提交提名失败' 
      });
    }
  });
  
  // 队伍投票
  router.post('/castVote', async (req, res) => {
    try {
      const { gameId, openId, vote } = req.body;
      
      if (!gameId || !openId || !vote) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少必要参数' 
        });
      }
      
      if (vote !== 'approve' && vote !== 'reject') {
        return res.status(400).json({ 
          success: false, 
          message: '投票值无效，必须是 approve 或 reject' 
        });
      }
      
      const result = await GameModel.castVote(gameId, openId, vote);
      
      await emitGameForGame(req.body.gameId);

      res.json(result);
    } catch (error) {
      console.error('队伍投票API错误:', error);
      
      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      if (error.message.includes('当前不是投票阶段') ||
          error.message.includes('已投票')) {
        return res.status(400).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      res.status(500).json({ 
        success: false, 
        message: error.message || '投票失败' 
      });
    }
  });
  
  // 任务投票
  router.post('/castMissionVote', async (req, res) => {
    try {
      const { gameId, openId, vote, playerRole } = req.body;
      
      if (!gameId || !openId || !vote || !playerRole) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少必要参数' 
        });
      }
      
      if (vote !== 'success' && vote !== 'fail') {
        return res.status(400).json({ 
          success: false, 
          message: '投票值无效，必须是 success 或 fail' 
        });
      }
      
      const result = await GameModel.castMissionVote(gameId, openId, vote, playerRole);
      
      await emitGameForGame(req.body.gameId);

      res.json(result);
    } catch (error) {
      console.error('任务投票API错误:', error);
      
      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      if (error.message.includes('当前不是任务投票阶段') ||
          error.message.includes('只有红方才能破坏任务') ||
          error.message.includes('只有任务队成员才能投票') ||
          error.message.includes('已投票')) {
        return res.status(400).json({ 
          success: false, 
          message: error.message 
        });
      }
      
      res.status(500).json({ 
        success: false, 
        message: error.message || '任务投票失败' 
      });
    }
  });
  
  // 推进游戏阶段
  // 确认角色揭示（全员确认后自动进入 preNominate）
  router.post('/:gameId/confirmReveal', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.confirmReveal(gameId, openId);

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      res.json(result);
    } catch (error) {
      console.error('确认角色揭示API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('当前不是角色揭示阶段') ||
          error.message.includes('你不在本局游戏中')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '确认角色揭示失败' });
    }
  });

  // 车主提交预选车型（preNominate → speakingOrder）
  router.post('/preNominate', async (req, res) => {
    try {
      const { gameId, openId, preNominatedTeam } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.submitPreNomination(gameId, openId, preNominatedTeam);

      await emitGameForGame(req.body.gameId);

      res.json(result);
    } catch (error) {
      console.error('提交预选API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('当前不是车主预选车型阶段') ||
          error.message.includes('只有队长才能提交预选') ||
          error.message.includes('预提名队伍')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '提交预选失败' });
    }
  });

  // 结束讨论（discussion → teamNomination，车长选车提交阶段）
  router.post('/endDiscussion', async (req, res) => {
    try {
      const { gameId, openId } = req.body;
      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }
      const result = await GameModel.endDiscussion(gameId, openId);
      await emitGameForGame(req.body.gameId);
      res.json(result);
    } catch (error) {
      console.error('结束讨论API错误:', error);
      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }
      if (error.message.includes('当前不是讨论阶段') ||
          error.message.includes('只有队长才能结束讨论')) {
        return res.status(400).json({ success: false, message: error.message });
      }
      res.status(500).json({ success: false, message: error.message || '结束讨论失败' });
    }
  });

  // 设置/清除身份标记（仅本人可见）：body { gameId, openId, targetOpenId, side?, role?, clear?: boolean }
  router.post('/identityMark', async (req, res) => {
    try {
      const { gameId, openId, targetOpenId, side, role, clear } = req.body;
      if (!gameId || !openId || !targetOpenId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }
      let result;
      if (clear) {
        result = await GameModel.clearIdentityMark(gameId, openId, targetOpenId, clear);
      } else {
        const mark = {};
        if (side !== undefined) mark.side = side;
        if (role !== undefined) mark.role = role;
        result = await GameModel.setIdentityMark(gameId, openId, targetOpenId, mark);
      }
      await emitGameForGame(req.body.gameId);
      res.json(result);
    } catch (error) {
      console.error('身份标记API错误:', error);
      if (error.message.includes('游戏不存在') || error.message.includes('不在本局游戏中')) {
        return res.status(400).json({ success: false, message: error.message });
      }
      res.status(500).json({ success: false, message: error.message || '身份标记失败' });
    }
  });

  // 放弃游戏（仅房主，无胜负结果）
  router.post('/:gameId/abandon', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      await GameModel.abandon(gameId, openId);

      res.json({ success: true, message: '游戏已放弃' });
    } catch (error) {
      console.error('放弃游戏API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('仅房主可放弃游戏') ||
          error.message.includes('游戏已结束')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '放弃游戏失败' });
    }
  });

  // 刺客刺杀梅林
  // 开始刺杀（进入刺杀阶段，任意阶段可由刺客/莫甘娜发起；幂等）
  router.post('/:gameId/startAssassination', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { killerOpenId } = req.body;

      if (!gameId || !killerOpenId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.startAssassination(gameId, killerOpenId);

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      res.json(result);
    } catch (error) {
      console.error('开始刺杀API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('游戏已结束') ||
          error.message.includes('本局无刺杀者角色') ||
          error.message.includes('只有刺杀者才能发起刺杀')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '开始刺杀失败' });
    }
  });

  router.post('/:gameId/assassinate', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { killerOpenId, targetOpenId } = req.body;

      if (!gameId || !killerOpenId || !targetOpenId) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少必要参数' 
        });
      }

      const result = await GameModel.assassinate(gameId, killerOpenId, targetOpenId);

      await emitGameForGame(gameId);

      res.json(result);
    } catch (error) {
      console.error('刺杀API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ 
          success: false, 
          message: error.message 
        });
      }

      if (error.message.includes('游戏已结束') ||
          error.message.includes('当前不是刺杀阶段') ||
          error.message.includes('本局无刺杀者角色') ||
          error.message.includes('只有刺杀者才能发起刺杀') ||
          error.message.includes('目标不在此游戏中')) {
        return res.status(400).json({ 
          success: false, 
          message: error.message 
        });
      }

      res.status(500).json({ 
        success: false, 
        message: error.message || '刺杀失败' 
      });
    }
  });

  // 梅林翻牌（梅林主动亮牌 → 红方获胜，游戏立即结束）
  router.post('/:gameId/merlinFlip', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.merlinFlip(gameId, openId);

      await emitGameForGame(gameId);

      res.json(result);
    } catch (error) {
      console.error('梅林翻牌API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('游戏已结束') ||
          error.message.includes('当前阶段不可翻牌') ||
          error.message.includes('本局无梅林角色') ||
          error.message.includes('只有梅林才能翻牌')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '梅林翻牌失败' });
    }
  });

  // MVP/SVP 选择（胜方最佳/败方最佳；declined=NoNoNo 不可重选；跳过不写记录）
  router.post('/:gameId/awardVote', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId, award, action, targetOpenId } = req.body;
      if (!gameId || !openId || !award || !action) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }
      const result = await GameModel.submitAwardVote(gameId, openId, award, action, targetOpenId);
      // 票型变化会影响计分（每票 0.01），重算本局
      try { await ScoreModel.computeAndSave(gameId); } catch (e) { console.error('计分失败:', e.message); }
      // 广播刷新：结束页玩家标签的本局 MVP/SVP 票数实时更新
      emitGameForGame(gameId);
      res.json({ success: true, awards: result.awards });
    } catch (error) {
      console.error('MVP/SVP选择API错误:', error.message);
      if (error.message.includes('游戏不存在') || error.message.includes('目标不在此游戏中')) {
        return res.status(404).json({ success: false, message: error.message });
      }
      if (error.message.includes('奖项无效') || error.message.includes('操作无效')
          || error.message.includes('对局尚未结束') || error.message.includes('该对局不可进行')
          || error.message.includes('只有本局玩家') || error.message.includes('该奖项已完成选择')
          || error.message.includes('不能选择自己') || error.message.includes('只能选择')) {
        return res.status(400).json({ success: false, message: error.message });
      }
      res.status(500).json({ success: false, message: error.message || '选择失败' });
    }
  });

  // 湖仙验人（lake → 下一阶段）
  router.post('/:gameId/lakeInspect', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId, targetOpenId } = req.body;

      if (!gameId || !openId || !targetOpenId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.lakeInspect(gameId, openId, targetOpenId);

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      res.json(result);
    } catch (error) {
      console.error('湖仙验人API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('当前不是湖仙验人阶段') ||
          error.message.includes('只有湖仙持有者才能验人') ||
          error.message.includes('不在本局') ||
          error.message.includes('不可重复查验')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '湖仙验人失败' });
    }
  });

  // 确认兰斯抽卡（lancelot → preNominate，全员确认后自动进入下一轮）
  router.post('/:gameId/confirmLancelot', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.confirmLancelot(gameId, openId);

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      res.json(result);
    } catch (error) {
      console.error('确认兰斯抽卡API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('当前不是兰斯抽卡阶段') ||
          error.message.includes('你不在本局游戏中')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '确认兰斯抽卡失败' });
    }
  });

  // 确认湖仙查验（lakeConfirm → lancelot/preNominate，全员确认后自动进入下一阶段）
  router.post('/:gameId/confirmLake', async (req, res) => {
    try {
      const { gameId } = req.params;
      const { openId } = req.body;

      if (!gameId || !openId) {
        return res.status(400).json({ success: false, message: '缺少必要参数' });
      }

      const result = await GameModel.confirmLake(gameId, openId);

      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord && gameRecord.room_id) {
        emitGame(gameRecord.room_id, gameId);
      }

      res.json(result);
    } catch (error) {
      console.error('确认湖仙查验API错误:', error);

      if (error.message.includes('游戏不存在')) {
        return res.status(404).json({ success: false, message: error.message });
      }

      if (error.message.includes('当前不是湖仙确认阶段') ||
          error.message.includes('你不在本局游戏中')) {
        return res.status(400).json({ success: false, message: error.message });
      }

      res.status(500).json({ success: false, message: error.message || '确认湖仙查验失败' });
    }
  });

  // 结束游戏
  router.post('/end', async (req, res) => {
    try {
      const { gameId } = req.body;
      
      if (!gameId) {
        return res.status(400).json({ 
          success: false, 
          message: '缺少游戏ID' 
        });
      }
      
      const db = require('../config/db');
      const [gameRecord] = await db.query('SELECT room_id FROM games WHERE id = ?', [gameId]);
      if (gameRecord) {
        emitGame(gameRecord.room_id, gameId);
      }
      
      const success = await GameModel.end(gameId);
      
      res.json({ 
        success: true,
        message: '游戏已结束'
      });
    } catch (error) {
      console.error('结束游戏API错误:', error);
      res.status(500).json({ 
        success: false, 
        message: error.message || '结束游戏失败' 
      });
    }
  });
  
  // 获取游戏统计信息（管理接口）
  router.get('/stats/summary', async (req, res) => {
    try {
      const stats = await GameModel.getStats();
      
      res.json({ 
        success: true, 
        stats,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error('获取游戏统计API错误:', error);
      res.status(500).json({ 
        success: false, 
        message: error.message || '获取游戏统计失败' 
      });
    }
  });

  // 全局统计（基础+阵营+角色+全量已结束对局）
  router.get('/stats/global', async (req, res) => {
    try {
      const result = await GameModel.getGlobalStats();
      res.json({ success: true, ...result });
    } catch (error) {
      console.error('获取全局统计API错误:', error);
      res.status(500).json({ success: false, message: error.message || '获取全局统计失败' });
    }
  });

  // 含有指定角色的全部已结束对局
  const VALID_ROLES = ['merlin', 'percival', 'loyal', 'mordred', 'morgana', 'assassin', 'minion', 'oberon', 'lancelotBlue', 'lancelotRed'];
  router.get('/stats/role-games', async (req, res) => {
    try {
      const { role } = req.query;
      if (!role || !VALID_ROLES.includes(role)) {
        return res.status(400).json({ success: false, message: '角色参数无效' });
      }
      const games = await GameModel.getRoleGames(role);
      res.json({ success: true, role, games });
    } catch (error) {
      console.error('获取角色对局API错误:', error);
      res.status(500).json({ success: false, message: error.message || '获取角色对局失败' });
    }
  });

  // 胜率冠军（全局按总胜率排名，最少场次门槛）
  router.get('/stats/champions', async (req, res) => {
    try {
      const db = require('../config/db');
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 3, 1), 20);
      const threshold = await GameModel.getWinRateThreshold();
      const minGamesRaw = req.query.minGames !== undefined ? Math.max(parseInt(req.query.minGames, 10) || 1, 1) : null;
      const minGames = minGamesRaw != null ? minGamesRaw : threshold;
      const viewerOpenId = req.query.openId || null;

      const rows = await db.query(
        `SELECT t.openId, t.score, t.games, t.wins,
                u.custom_nick_name as customNickName, u.wx_nick_name as wxNickName,
                u.avatar_url as avatarUrl, u.unique_id as uniqueId, u.titles
         FROM (
           SELECT s.open_id as openId,
                  GREATEST(COALESCE(SUM(s.total), 0), 0) as score,
                  COUNT(*) as games,
                  SUM(CASE WHEN s.win_score > 0 THEN 1 ELSE 0 END) as wins
           FROM game_player_scores s
           JOIN games gs ON gs.id = s.game_id
           WHERE gs.status = 'ended'
             AND COALESCE(gs.room_number, gs.room_id, '') <> '000000'
             AND COALESCE(gs.source, 'online') <> 'offline'
           GROUP BY s.open_id
           HAVING games >= ?
         ) t
         JOIN users u ON u.open_id = t.openId
         WHERE u.public_winrate <> 0
         ORDER BY t.score DESC, t.games DESC, (t.wins / t.games) DESC
         LIMIT ${limit}`,
        [minGames]
      );

      const champions = [];
      for (const r of rows) {
        const games = parseInt(r.games, 10) || 0;
        const wins = parseInt(r.wins, 10) || 0;
        let isFriend = false;
        if (viewerOpenId && viewerOpenId !== r.openId) {
          const fr = await db.query(
            'SELECT 1 FROM friendships WHERE user_open_id = ? AND friend_open_id = ? LIMIT 1',
            [viewerOpenId, r.openId]
          );
          isFriend = fr.length > 0;
        }
        champions.push({
          openId: r.openId,
          nickName: r.customNickName || r.wxNickName || '玩家',
          avatarUrl: r.avatarUrl || '',
          uniqueId: r.uniqueId || '',
          score: Math.round(Number(r.score) * 100) / 100,
          games,
          wins,
          winRate: games > 0 ? Math.round(wins / games * 1000) / 10 : 0,
          titles: parseTitles(r.titles),
          isFriend
        });
      }

      // 最勤劳的小蜜蜂：全局已完成局数最多的玩家（不按公开胜率过滤）
      let hardworking = null;
      const beeRows = await db.query(
        `SELECT t.openId, t.games,
                u.custom_nick_name as customNickName, u.wx_nick_name as wxNickName,
                u.avatar_url as avatarUrl, u.unique_id as uniqueId, u.titles
         FROM (
           SELECT gp.open_id as openId, COUNT(DISTINCT g.id) as games
           FROM game_players gp
           JOIN games g ON g.id = gp.game_id
           WHERE g.status = 'ended' AND COALESCE(g.room_number, g.room_id, '') <> '000000'
           GROUP BY gp.open_id
         ) t
         JOIN users u ON u.open_id = t.openId
         ORDER BY t.games DESC
         LIMIT 1`
      );
      if (beeRows.length > 0) {
        const b = beeRows[0];
        let beeIsFriend = false;
        if (viewerOpenId && viewerOpenId !== b.openId) {
          const fr = await db.query(
            'SELECT 1 FROM friendships WHERE user_open_id = ? AND friend_open_id = ? LIMIT 1',
            [viewerOpenId, b.openId]
          );
          beeIsFriend = fr.length > 0;
        }
        hardworking = {
          openId: b.openId,
          nickName: b.customNickName || b.wxNickName || '玩家',
          avatarUrl: b.avatarUrl || '',
          uniqueId: b.uniqueId || '',
          games: parseInt(b.games, 10) || 0,
          titles: parseTitles(b.titles),
          isFriend: beeIsFriend
        };
      }

      res.json({ success: true, champions, hardworking });
    } catch (error) {
      console.error('获取胜率冠军API错误:', error);
      res.status(500).json({ success: false, message: error.message || '获取胜率冠军失败' });
    }
  });
  
  // 获取游戏历史记录（管理接口）
  router.get('/history/:roomId', async (req, res) => {
    try {
      const { roomId } = req.params;
      const { limit = 10 } = req.query;

      const db = require('../config/db');
      const history = await db.query(
        `SELECT g.id, g.room_id as roomId, g.current_phase as currentPhase, g.game_result as gameResult,
                (SELECT COUNT(*) FROM game_players WHERE game_id = g.id) as playerCount,
                g.created_at as createdAt, g.ended_at as endedAt,
                TIMESTAMPDIFF(SECOND, g.created_at, g.ended_at) as durationSeconds
         FROM games g
         WHERE g.room_id = ? AND g.status = 'ended'
         ORDER BY g.created_at DESC
         LIMIT ?`,
        [roomId, parseInt(limit)]
      );

      const parsedHistory = history.map(record => ({
        ...record,
        gameResult: record.gameResult ? parseJson(record.gameResult) : null
      }));

      res.json({ 
        success: true, 
        history: parsedHistory,
        count: parsedHistory.length
      });
    } catch (error) {
      console.error('获取游戏历史API错误:', error);
      res.status(500).json({ 
        success: false, 
        message: error.message || '获取游戏历史失败' 
      });
    }
  });
  
  // 获取最近游戏（管理接口）
  router.get('/recent/games', async (req, res) => {
    try {
      const { limit = 20 } = req.query;

      const db = require('../config/db');
      const recentGames = await db.query(
        `SELECT g.id, g.room_id as roomId, g.game_result as gameResult,
                (SELECT COUNT(*) FROM game_players WHERE game_id = g.id) as playerCount,
                TIMESTAMPDIFF(SECOND, g.created_at, g.ended_at) as durationSeconds,
                g.created_at as createdAt, g.ended_at as endedAt,
                r.owner_id as hostOpenId
         FROM games g
         LEFT JOIN rooms r ON g.room_id = r.id
         WHERE g.status = 'ended'
         ORDER BY g.created_at DESC
         LIMIT ?`,
        [parseInt(limit)]
      );

      const parsed = recentGames.map(g => ({
        ...g,
        gameResult: g.gameResult ? parseJson(g.gameResult) : null
      }));

      res.json({ 
        success: true, 
        games: parsed,
        count: parsed.length
      });
    } catch (error) {
      console.error('获取最近游戏API错误:', error);
      res.status(500).json({ 
        success: false, 
        message: error.message || '获取最近游戏失败' 
      });
    }
  });
  
  return router;
}

module.exports = createRouter;
