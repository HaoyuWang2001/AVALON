// pages/game/game.js
const app = getApp();
const api = require('../../services/api.js');
const { getThemeClass, getThemeBg } = require('../../utils/theme.js');
const { buildConfigSummary } = require('../../utils/configSummary.js');

// 睁眼狼（刺杀阶段向所有玩家暴露身份）
const EVIL_OPEN_EYES = ['morgana', 'assassin', 'minion', 'mordred'];

// 标记面板按阵营的角色全集（兰斯洛特固定归属：蓝兰→蓝方、红兰→红方）
const MARK_ROLES_BY_SIDE = {
  good: ['merlin', 'percival', 'loyal', 'lancelotBlue'],
  evil: ['morgana', 'assassin', 'minion', 'mordred', 'oberon', 'lancelotRed']
};

// 角色中文名（模块级，供富化函数使用）
const ROLE_NAMES_LOCAL = {
  merlin: '梅林', percival: '派西维尔', loyal: '忠臣', mordred: '莫德雷德',
  morgana: '莫甘娜', assassin: '刺客', minion: '爪牙', oberon: '奥伯伦',
  lancelotBlue: '蓝兰', lancelotRed: '红兰'
};

// 生成只读配置缩略数据（分组 + 按角色条件性显示）——共享模块 utils/configSummary.js

function getRoleNameLocal(role) {
  return ROLE_NAMES_LOCAL[role] || '未知';
}

// 标准标签配色：浅紫底深紫字 / 浅蓝底蓝字 / 浅粉底粉字 / 浅金底金字 / 浅橙底橙字
const TAG_STYLES = {
  purple: 'ptag-purple',
  blue: 'ptag-blue',
  pink: 'ptag-pink',
  gold: 'ptag-gold',
  orange: 'ptag-orange',
  red: 'ptag-red',
  pinkDeep: 'ptag-pink-deep'
};

// 为玩家卡片富化字段（checked/cardState/disabled/isLeader/tags[]）
function enrichTablePlayer(p, ctx) {
  const {
    leaderOpenId, myOpenId, hostOpenId, lakeHolderOpenId, oldLakeOpenIds,
    preNominatedTeam, nominatedTeam, localSelected, teamVotes, teamVoteStatus, currentPhase,
    requiredTeamSize, evilOpenEyes, identityMarks, crownHolderOpenId
  } = ctx;

  // 复选框勾选：本地临时选中（preNominate/discussion 车主选车）
  const checked = !!(localSelected || []).includes(p.openId);
  // 已选满 requiredTeamSize 后，未选玩家复选框禁用（已选的可取消）；preNominate 允许 0~车人数
  const atLimit = (localSelected || []).length >= (requiredTeamSize || 0);
  const disabled = atLimit && !checked;

  // 刺杀阶段：睁眼狼淡红背景 + 角色名标签
  const isEvilEyes = currentPhase === 'assassination'
    && !!(evilOpenEyes || []).some(e => e.openId === p.openId);

  // 车队/投票渐变状态：
  //  teamVote：车队=右半金渐变，已投=左半紫渐变，可叠加
  //  missionVote：左半绿=赞成/红=反对（队伍投票结果），车队右半金渐变保留
  let cardState = '';
  if (isEvilEyes) {
    cardState = 'state-evil';
  } else if (currentPhase === 'teamVote' || currentPhase === 'missionVote') {
    const inTeam = !!(nominatedTeam || []).includes(p.openId);
    if (currentPhase === 'teamVote') {
      const voted = (teamVoteStatus || {})[p.openId] === 'voted';
      if (inTeam && voted) cardState = 'state-team-voted';
      else if (inTeam) cardState = 'state-team';
      else if (voted) cardState = 'state-voted';
    } else if (currentPhase === 'missionVote') {
      // 队伍投票结果公开：左半绿=赞成 / 红=反对；车队右半金色保留
      const vote = (teamVotes || {})[p.openId];
      if (inTeam && vote === 'approve') cardState = 'state-team-approved';
      else if (inTeam && vote === 'reject') cardState = 'state-team-rejected';
      else if (vote === 'approve') cardState = 'state-approved';
      else if (vote === 'reject') cardState = 'state-rejected';
      else if (inTeam) cardState = 'state-team';
    }
  } else if (currentPhase === 'teamVoteReveal') {
    // 票型展示：绿=同意 / 红=反对 / 金=车队（与 missionVote 同款）
    const inTeam = !!(nominatedTeam || []).includes(p.openId);
    const vote = (teamVotes || {})[p.openId];
    if (inTeam && vote === 'approve') cardState = 'state-team-approved';
    else if (inTeam && vote === 'reject') cardState = 'state-team-rejected';
    else if (vote === 'approve') cardState = 'state-approved';
    else if (vote === 'reject') cardState = 'state-rejected';
    else if (inTeam) cardState = 'state-team';
  } else if (currentPhase === 'lakeConfirm' || currentPhase === 'lancelot') {
    // 确认阶段：已确认的玩家卡片左半紫色渐变（与投票阶段"已投"同款）
    const confirmed = currentPhase === 'lakeConfirm'
      ? (p.lakeConfirmed === 1 || p.lakeConfirmed === true)
      : (p.lancelotConfirmed === 1 || p.lancelotConfirmed === true);
    if (confirmed) cardState = 'state-confirmed';
  } else if (currentPhase === 'gameEnd') {
    // 游戏结束：按阵营着色（仅判断 side）
    cardState = p.side === 'evil' ? 'state-gameend-evil' : 'state-gameend-good';
  }

  // 游戏结束：全员身份名（右侧徽标）
  const roleName = currentPhase === 'gameEnd' ? getRoleNameLocal(p.role) : '';

  // 标签数组：我(紫) / 房主(蓝) / 车主(金) / 湖仙(粉) / 老湖仙(灰) / 预选(橙) / 身份标记(猜)，可叠加
  const tags = [];
  if (p.openId === myOpenId) tags.push({ text: '我', cls: TAG_STYLES.purple });
  if (p.openId === hostOpenId) tags.push({ text: '房主', cls: TAG_STYLES.purple });
  if (p.openId === leaderOpenId) tags.push({ text: '车主', cls: TAG_STYLES.gold });
  if (p.openId === lakeHolderOpenId) tags.push({ text: '湖仙', cls: TAG_STYLES.pink });
  // 老湖仙：已被查验过（曾持有湖仙令牌）的玩家，非当前持有者；整局持续，且不可再被查验
  const isOldLake = !!(oldLakeOpenIds && oldLakeOpenIds.has(p.openId));
  if (isOldLake && p.openId !== lakeHolderOpenId) {
    tags.push({ text: '老湖仙', cls: TAG_STYLES.pinkDeep });
  }
  // 车主预选后（discussion 阶段）展示预选队伍成员
  if (currentPhase === 'discussion'
      && (preNominatedTeam || []).includes(p.openId)) {
    tags.push({ text: '预选', cls: TAG_STYLES.orange });
  }
  // 身份标记（仅本人可见，带"猜"标识，合并为单个标签）：有角色→"猜·角色名"，无角色→"猜"；底色按阵营(好蓝/坏红/未猜灰)
  const im = (identityMarks || {})[p.openId];
  if (im && (im.side || im.role)) {
    const text = im.role ? '猜·' + (ROLE_NAMES_LOCAL[im.role] || im.role) : '猜';
    const cls = im.side === 'good' ? TAG_STYLES.blue
      : im.side === 'evil' ? TAG_STYLES.red
      : 'ptag-grey';
    tags.push({ text, cls });
  }
  // 游戏结束：本局 MVP/SVP 获得票数标签（MVP·N / SVP·N；0 票不显示）
  if (currentPhase === 'gameEnd') {
    if (p.mvpVotes > 0) tags.push({ text: 'MVP·' + p.mvpVotes, cls: TAG_STYLES.gold });
    if (p.svpVotes > 0) tags.push({ text: 'SVP·' + p.svpVotes, cls: TAG_STYLES.purple });
  }

  return {
    ...p,
    checked,
    cardState,
    disabled,
    isLeader: p.openId === leaderOpenId,
    isOldLake,
    roleName,
    isPreTeam: !!(preNominatedTeam || []).includes(p.openId),
    isCrownHolder: p.openId === crownHolderOpenId,
    identityMark: (() => {
      const m = (identityMarks || {})[p.openId];
      if (!m) return null;
      return { ...m, roleName: m.role ? ROLE_NAMES_LOCAL[m.role] || m.role : '' };
    })(),
    tags
  };
}
// 队伍人数表（按玩家数与轮次）
const TEAM_SIZES = {
  5: [2, 3, 2, 3, 3],
  6: [2, 3, 4, 3, 4],
  7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5],
  9: [3, 4, 4, 5, 5],
  10: [3, 4, 4, 5, 5],
  11: [3, 4, 5, 6, 6],
  12: [3, 4, 5, 6, 6],
};
function getTeamSizeByRound(playerCount, round) {
  return (TEAM_SIZES[playerCount] || TEAM_SIZES[5])[round - 1] || 3;
}

Page({
  data: {
    themeClass: getThemeClass(),
    roomId: '',
    gameId: '',
    isHistory: false,
    gameState: null,
    compactGame: false,
    compactLeft: [],
    compactRight: [],
    carSeatsText: '',
    showSpectatorPopup: false,
    specList: [],
    specLoading: false,
    playerRole: null,
    spectators: [],
    playerSide: null,
    roleName: '',
    roleEmoji: '',
    roleDesc: '',
    revealConfirmed: false,
    revealConfirmedCount: 0,
    revealTotalCount: 0,
    currentPhase: '',
    currentRound: 1,
    teamLeaderOpenId: '',
    allPlayers: [],
    tablePlayers: [],
    centerPhase: '',
    phaseText: '',
    lastMissionResult: false,
    isTeamLeader: false,
    requiredTeamSize: 0,
    voteCount: 0,
    playerTotal: 0,
    isMissionTeamMember: false,
    hasMissionVoted: false,
    hasTeamVoted: false,
    canAssassinateVar: false,
    gameWinner: '',
    evilOpenEyes: [],
    nominatedTeam: [],
    teamVotes: {},
    approveSeats: '',
    rejectSeats: '',
    missionVotes: {},
    teamVoteStatus: null,
    missionVoteStatus: null,
    missionResults: [],
    forcedSend: false,
    vision: null,
    gameResult: null,
    playerId: '',
    isHost: false,
    lancelotResult: null,
    lancelotConfirmedCount: 0,
    lancelotTotalCount: 0,
    showRoleModal: false,
    showRolePage: false,
    showRoleMask: false,
    roleWaiting: false,
    roleMaskViewed: false,
    showInfoModal: false,
    showVoteModal: false,
    showMissionModal: false,
    userInfo: null,

    failedNominations: 0,
    maxFailedNominations: 3,
    carIndex: 1,
    lakeHolderOpenId: '',
    preNominatedTeam: [],
    localSelected: [],
    preTeamSeats: '',
    timerSeconds: 0,
    timerRunning: false,
    timerEndAt: 0,
    hasSpeechTimeout: false,
    roomConfigVal: null,
    carsHistory: [],
    lakeHistory: [],
    lancelotSwaps: [],
    roundList: [],
    flowCars: [],
    visionList: [],
    nominateMode: 'final',
    bottomBarHeight: 0,
    lakeTargetOpenId: '',
    assassinTargetOpenId: '',
    isLakeHolder: false,
    showLakeResult: false,
    lakeResult: '',
    showLakeInfo: false,
    lakeInfoText: '',
    isLakeInspector: false,
    isInGame: false,
    playerLakeConfirmed: false,
    playerLancelotConfirmed: false,
    oldLakeOpenIds: [],
    socketReconnecting: false,
    isEvilEyesUser: false,
    gameAssassination: null,
    showAssassinationAnim: false,
    knifeProgress: 0,
    showMerlinFlipAnim: false,
    merlinFlipPhase: '',
    myAwards: null,
    awardCandidates: [],
    awardChips: { mvp: { state: 'none', avatarUrl: '' }, svp: { state: 'none', avatarUrl: '' } },
    awardView: null,
    awardModal: { show: false, step: 'mvp', sel: '', viewMode: false },
    flipProgress: 0,
    crownHolderOpenId: '',
    identityMarks: {},
    showMarkPanel: false,
    markTargetOpenId: '',
    markTargetName: '',
    markSeat: 0,
    markSideSel: '',
    markRoleSel: '',
    markRoleOptions: [],
    showConfigView: false,
    configSummary: null,
    guideSortedPlayers: [],
    showPreteamPicker: false,
    preNominateDecided: false,
    assassinationSuccess: false,
    assassinationPhase: '',
    missionVoteReady: false,
    teamVoteResult: { approveSeats: '', rejectSeats: '' },
    isForcedCar: false,
    voteRevealEndAt: 0,
    voteRevealRemaining: 0,
    gameLoading: true,
    isRoomSpectator: false,
    showMissionAnim: false,
    missionAnimSuccess: false,
    bottomBarRawHeight: 0,
  },

  onLoad(options) {
    const { roomId, gameId, fromHistory } = options;
    if (!gameId) {
      // 无有效 gameId（如游戏已结束/房间重置后误入），回退到房间页
      wx.showToast({ title: '游戏不存在或已结束', icon: 'none' });
      setTimeout(() => {
        if (roomId) {
          wx.redirectTo({ url: `/pages/room/room?roomId=${roomId}` });
        } else {
          wx.navigateBack();
        }
      }, 800);
      return;
    }
    const tc = getThemeClass();
    this._gameLoadingStartAt = Date.now();
    this._gameLoadingDone = false;
    clearTimeout(this._gameLoadingTimer);
    wx.setBackgroundColor({ backgroundColor: getThemeBg(tc) });
    this.setData({
      themeClass: tc,
      roomId: roomId || '',
      gameId: gameId || '',
      isHistory: fromHistory === '1' || fromHistory === 'true',
      compactGame: !!wx.getStorageSync('avalon_compact_game'),
      playerId: app.globalData.openId || '',
      userInfo: app.globalData.userInfo,
    });

    api.onSocketMessage('gameUpdated', () => { this.fetchGameState(); });
    api.onSocketMessage('gameState', () => { this.fetchGameState(); });
    api.onSocketMessage('timerUpdate', (msg) => { this.applyTimerUpdate(!!msg.running, msg.endAt || 0, msg.remaining); });
    api.onSocketStatus(status => { this.onSocketStatusChange(status); });
    this._loadFriendSet();
    // 开启原生分享：发送给朋友 + 分享到朋友圈（结束页可直接分享结果）
    wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
  },

  // 缓存好友 openId 集合（玩家信息底部框判断是否好友用）
  _loadFriendSet() {
    const openId = app.globalData.openId;
    if (!openId) { this._friendSet = new Set(); return; }
    api.getFriends(openId).then(res => {
      this._friendSet = new Set((res && res.friends || []).map(f => f.openId));
    }).catch(() => { this._friendSet = new Set(); });
  },

  onShareAppMessage() {
    const { gameId, roomId, currentPhase } = this.data;
    if (currentPhase === 'gameEnd') {
      // 已结束：分享游戏，任何人可直接查看结果（不加房间）
      return { title: '鉴赏坏坏们的操作', path: `/pages/game/game?gameId=${gameId}&fromHistory=1` };
    }
    // 进行中：分享房间+游戏，访问者自动加入观战并进入对局
    return { title: '欣赏会议中的牛马', path: `/pages/index/index?roomId=${roomId}&gameId=${gameId}` };
  },

  // 分享到朋友圈（path 固定为当前页 /pages/game/game，仅可自定义 query）
  onShareTimeline() {
    const { gameId, roomId, currentPhase } = this.data;
    if (currentPhase === 'gameEnd') {
      // 结束页：直接分享对局结果，任何人可看
      return { title: '鉴赏坏坏们的操作', query: `gameId=${gameId}&fromHistory=1` };
    }
    return { title: '欣赏会议中的牛马', query: `roomId=${roomId}&gameId=${gameId}` };
  },

  onShow() {
    this.setData({ compactGame: !!wx.getStorageSync('avalon_compact_game') });
    this.fetchGameState();
    // 轮询兜底：仅当 socket 未连接（closed/connecting/idle）时启动，避免与实时推送重复
    this.syncGamePolling();
    wx.setBackgroundColor({ backgroundColor: getThemeBg(this.data.themeClass) });
  },

  // 轮询开关：socket open 时停止（靠实时推送），非 open 时启动（每 5s HTTP 兜底）
  syncGamePolling() {
    const status = api.getSocketStatus();
    if (status === 'open') {
      if (this._gamePollingTimer) { clearInterval(this._gamePollingTimer); this._gamePollingTimer = null; }
    } else if (!this._gamePollingTimer) {
      this._gamePollingTimer = setInterval(() => { this.fetchGameState(); }, 5000);
    }
  },

  onHide() {
    if (this._gamePollingTimer) { clearInterval(this._gamePollingTimer); this._gamePollingTimer = null; }
    this.onKnifeTouchEnd();
  },

  onUnload() {
    this._stopTimer();
    clearTimeout(this._gameLoadingTimer);
    if (this._gamePollingTimer) { clearInterval(this._gamePollingTimer); this._gamePollingTimer = null; }
    if (this._teamVoteRevealTimer) clearInterval(this._teamVoteRevealTimer);
    if (this._assnAnimTimer) clearTimeout(this._assnAnimTimer);
    if (this._assnAnimTimer2) clearTimeout(this._assnAnimTimer2);
    if (this._flipAnimTimer) clearTimeout(this._flipAnimTimer);
    if (this._flipAnimTimer2) clearTimeout(this._flipAnimTimer2);
    if (this._missionAnimTimer) clearTimeout(this._missionAnimTimer);
    this.onKnifeTouchEnd();
    this.onFlipTouchEnd();
    api.disconnectSocket();
  },

  // 下拉刷新：强制 HTTP fetch 恢复（活跃对局服务端不可达/断链时手动恢复）
  onPullDownRefresh() {
    this.fetchGameState().finally(() => wx.stopPullDownRefresh());
  },

  // socket 连接状态变化：断链→显示重连 loading + 启动轮询兜底；恢复→隐藏并同步一次状态 + 停轮询
  onSocketStatusChange(status) {
    if (status === 'open') {
      this.setData({ socketReconnecting: false });
      this.fetchGameState();
      this.syncGamePolling();
    } else if (status === 'closed') {
      this.setData({ socketReconnecting: true });
      this.syncGamePolling();
    }
    // 'connecting' 不改变状态，避免初始加载与重连中途闪烁
  },

  _finishGameLoading() {
    if (this._gameLoadingDone) return;
    this._gameLoadingDone = true;
    const wait = Math.max(0, 500 - (Date.now() - (this._gameLoadingStartAt || Date.now())));
    if (wait > 0) {
      this._gameLoadingTimer = setTimeout(() => this.setData({ gameLoading: false }), wait);
    } else {
      this.setData({ gameLoading: false });
    }
  },

  fetchGameState() {
    const { gameId } = this.data;
    return api.getGameState(gameId).then(res => {
      if (res.success && res.current) {
        const phase = res.current.phase || 'roleReveal';
        const round = res.current.round || 1;
        const myOpenId = app.globalData.openId || '';
        const ownerId = (res.basic && res.basic.ownerId) || '';
        const isHost = !!ownerId && ownerId === myOpenId;
        const isLeader = !!res.current.teamLeaderOpenId && res.current.teamLeaderOpenId === myOpenId;
        // MVP/SVP 选择状态（仅正常结束局的本局玩家返回；setData 前预捕获供 gameEnd 分支使用）
        const myAwards = (res.player && res.player.awards) ? res.player.awards : null;
        // round 或 index(failedNominations) 更新时清空本地选中
        const failed = res.current.failedNominations || 0;
        const shouldResetLocal = this.data.currentRound !== round || this.data.failedNominations !== failed;
        const effectiveLocal = shouldResetLocal ? [] : (this.data.localSelected || []);

        const missions = res.history ? res.history.missions || [] : [];
        // 捕获进入本次拉取前的阶段（setData 之前）与本人确认状态（供过渡检测/弹窗使用，需在引用前声明）
        const prevPhaseForTransitions = this.data.currentPhase;
        const playerLakeConfirmed = !!(res.player && res.player.lakeConfirmed);
        const playerLancelotConfirmed = !!(res.player && res.player.lancelotConfirmed);
        const isInGame = !!(res.player && res.player.role);

        // 任务结果动画：本会话内新结算 → 播放；首次拉取时若本机参与过本局且最新结果未确认 → 补弹一次
        // （未参与过则补弹；已确认的 key 不重复弹；历史/已结束不弹；只补最新一轮）
        const _mKey = m => `${m.round}:${m.success ? '1' : '0'}`;
        if (!this._missionKeyInit) {
          this._missionKeyInit = true;
          if (missions.length > 0) {
            const lastM = missions[missions.length - 1];
            const mKey = _mKey(lastM);
            this._lastMissionKey = mKey;
            let acked = '';
            let hasPending = false;
            try {
              acked = wx.getStorageSync('avalon_mission_ack_' + this.data.gameId) || '';
              hasPending = !!wx.getStorageSync('avalon_mission_pending_' + this.data.gameId);
            } catch (e) {}
            if (hasPending && mKey !== acked && !this.data.isHistory
                && res.basic && res.basic.status !== 'ended'
                && res.current && res.current.phase !== 'gameEnd') {
              this.playMissionAnim(!!lastM.success, mKey);
            }
          }
        } else if (missions.length > 0) {
          const lastM = missions[missions.length - 1];
          const mKey = _mKey(lastM);
          if (this._lastMissionKey !== mKey) {
            this._lastMissionKey = mKey;
            this.playMissionAnim(!!lastM.success, mKey);
          }
        }
        const roundList = [];
        for (let i = 1; i <= 5; i++) {
          const m = missions.find(x => x.round === i);
          let status = 'todo';
          if (m) status = m.success ? 'succ' : 'fail';
          roundList.push({
            round: i,
            status,
            isCurrent: i === round,
            size: getTeamSizeByRound((res.players || []).length, i)
          });
        }

        const maxFailed = (res.basic && res.basic.roomConfig && res.basic.roomConfig.rules && res.basic.roomConfig.rules.maxFailedNominations) || 3;
        const missionFailDetail = (res.basic && res.basic.roomConfig && res.basic.roomConfig.rules && res.basic.roomConfig.rules.missionFailDetail) || 'count';
        const showFailDetail = missionFailDetail === 'count';
        const lastMission = missions.length ? missions[missions.length - 1] : null;
        const lastMissionFailCount = (lastMission && lastMission.missionFailCount != null && lastMission.missionFailCount >= 0) ? lastMission.missionFailCount : 0;
        const total = maxFailed + 1;
        const forcedSend = !!res.current.forcedSend;
        const flowCars = [];
        for (let i = 1; i <= total; i++) {
          let state = 'pending';
          if (i <= failed) state = 'failed';
          else if (i === failed + 1) state = 'current';
          flowCars.push({ index: i, state, isLast: i === total });
        }
        if (forcedSend) {
          flowCars[total - 1].state = 'current';
          flowCars[total - 1].isForced = true;
        }

        const vp = res.player && res.player.vision ? res.player.vision.players || [] : [];
        const visionList = vp.map(v => {
          const np = (res.players || []).find(x => x.openId === v.openId);
          return {
            openId: v.openId,
            seat: np && np.seatNumber != null ? np.seatNumber : null,
            name: np ? np.nickName : '?',
            avatar: np && np.avatarUrl ? np.avatarUrl : '/images/default-avatar.png',
            role: v.role || null,
            side: v.side || null,
            roleText: v.role ? this.getRoleName(v.role) : '',
            campText: v.side ? (v.side === 'evil' ? '红方' : '蓝方') : '未知',
            campClass: v.side ? (v.side === 'evil' ? 'tag-evil' : 'tag-good') : 'tag-unknown'
          };
        });

        const myRole = res.player ? res.player.role : null;
        // 预选车成员座位号（底部框信息行，按座位号正序，空格分隔）
        const preTeamSeats = (res.current.preNominatedTeam || [])
          .map(id => {
            const p = (res.players || []).find(x => x.openId === id);
            return { seat: p ? p.seatNumber : null, id };
          })
          .sort((a, b) => (Number(a.seat) || 999) - (Number(b.seat) || 999))
          .map(x => x.seat != null ? String(x.seat) : '?')
          .join(' ');
        // 队伍投票结果（missionVote 及之后公开）：赞成/反对座位号（按座位号正序）
        const tv = res.current.teamVotes || {};
        const seatOf = id => {
          const p = (res.players || []).find(x => x.openId === id);
          return p ? String(p.seatNumber) : '?';
        };
        const seatNumOf = id => {
          const p = (res.players || []).find(x => x.openId === id);
          return p ? (p.seatNumber || 999) : 999;
        };
        const approveSeats = Object.keys(tv)
          .filter(id => tv[id] === 'approve')
          .sort((a, b) => seatNumOf(a) - seatNumOf(b))
          .map(seatOf).join(' ');
        const rejectSeats = Object.keys(tv)
          .filter(id => tv[id] === 'reject')
          .sort((a, b) => seatNumOf(a) - seatNumOf(b))
          .map(seatOf).join(' ');
        // 当前轮队伍人数（用本轮 round 局部变量，避免 setData 异步读旧 currentRound）
        const teamSize = getTeamSizeByRound((res.players || []).length, round);
        // 老湖仙集合：持有过湖仙令牌的玩家（验人者 inspector ∪ 被查验者 target），
        // 首位持有者作为验人者也在集合内；与后端 exhausted 逻辑一致
        const oldLakeOpenIds = new Set();
        (res.history ? res.history.lake || [] : []).forEach(e => {
          oldLakeOpenIds.add(e.inspectorOpenId);
          oldLakeOpenIds.add(e.targetOpenId);
        });
        // 长桌玩家富化（预计算 checked/cardState/标签，避免 wxml 函数调用）
        const hostOpenId = (res.players || []).find(p => p.isHost) ? (res.players || []).find(p => p.isHost).openId : '';
        const tablePlayers = (res.players || []).map(p => enrichTablePlayer(p, {
          leaderOpenId: res.current.teamLeaderOpenId || '',
          myOpenId: myOpenId,
          hostOpenId,
          lakeHolderOpenId: res.current.lakeHolderOpenId || '',
          oldLakeOpenIds,
          preNominatedTeam: res.current.preNominatedTeam || [],
          nominatedTeam: res.current.nominatedTeam || [],
          localSelected: effectiveLocal,
          teamVotes: res.current.teamVotes || {},
          teamVoteStatus: res.current.teamVoteStatus || null,
          requiredTeamSize: teamSize,
          evilOpenEyes: res.current.evilOpenEyes || [],
          identityMarks: res.player && res.player.identityMarks ? res.player.identityMarks : {},
          crownHolderOpenId: res.current.crownHolderOpenId || '',
          currentPhase: phase
        }));

        // 松弛压缩版：左右两列（围绕牌桌：左 1..⌈n/2⌉ 自上而下，右 n..⌈n/2⌉+1）+ 车型文字
        const colSorted = tablePlayers.slice().sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0));
        const colHalf = Math.ceil(colSorted.length / 2);
        const compactLeft = colSorted.slice(0, colHalf);
        const compactRight = colSorted.slice(colHalf).reverse();
        const carSeatsText = (res.current.nominatedTeam || [])
          .map(oid => { const pl = (res.players || []).find(x => x.openId === oid); return pl ? pl.seatNumber : null; })
          .filter(n => n != null).sort((a, b) => a - b).join(' ');

        // 历史记录预计算（全部用座位号，避免 wxml 函数调用）
        const nameSeat = id => {
          const p = (res.players || []).find(x => x.openId === id);
          return p ? String(p.seatNumber) : '?';
        };
        // 座位信息：{seat, isMe}，供游戏记录中高亮自己的座位号
        const meSeatNum = (() => {
          const me = (res.players || []).find(x => x.openId === myOpenId);
          return me ? me.seatNumber : null;
        })();
        const seatInfo = id => {
          const p = (res.players || []).find(x => x.openId === id);
          const seat = p ? p.seatNumber : '?';
          return { seat, isMe: typeof seat === 'number' && meSeatNum != null && seat === meSeatNum };
        };
        const buildCar = (car) => {
          const tv = car.teamVotes || {};
          const bySeat = (a, b) => (Number(a.seat) || 999) - (Number(b.seat) || 999);
          let outcomeLabel = '未进行任务';
          let outcomeClass = '';
          if (car.outcome === 'reject') {
            outcomeLabel = '流车';
          } else if (car.missionSuccess === true) {
            outcomeLabel = '任务成功'; outcomeClass = 'oc-good';
          } else if (car.missionSuccess === false) {
            outcomeLabel = '任务失败'; outcomeClass = 'oc-evil';
          }
          let failText = '';
          if (car.outcome === 'send' && car.missionSuccess != null && showFailDetail) {
            const failN = car.missionVotes ? Object.values(car.missionVotes).filter(v => v === 'fail').length : 0;
            if (failN > 0) failText = failN + '票失败';
          }
          return {
            ...car,
            forced: car.index === maxFailed + 1,
            leaderSeat: seatInfo(car.teamLeaderOpenId),
            sendSeats: (car.nominatedTeam || []).map(seatInfo).sort(bySeat),
            approveSeats: Object.keys(tv).filter(id => tv[id] === 'approve').map(seatInfo).sort(bySeat),
            rejectSeats: Object.keys(tv).filter(id => tv[id] === 'reject').map(seatInfo).sort(bySeat),
            outcomeLabel,
            outcomeClass,
            failText
          };
        };
        const carsHistory = (res.history ? res.history.cars || [] : []).map(r => ({ ...r, details: (r.details || []).map(buildCar) }));
        const lakeHistory = (res.history ? res.history.lake || [] : []).map(e => ({
          ...e,
          inspectorSeat: seatInfo(e.inspectorOpenId),
          targetSeat: seatInfo(e.targetOpenId)
        }));

        // 湖仙确认阶段（lakeConfirm）：所有玩家确认。验人者仅看结果图弹窗（结果保密），
        // 非验人者看「湖仙X号验Y号身份（结果保密）」确认弹窗；均由后端 lakeConfirmed 驱动（重连恢复）。
        if (phase === 'lakeConfirm') {
          const rawLakeConfirm = res.history ? res.history.lake || [] : [];
          const lastLakeConfirm = rawLakeConfirm.length ? rawLakeConfirm[rawLakeConfirm.length - 1] : null;
          const lpConfirm = (res.players || []).find(x => x.openId === (lastLakeConfirm ? lastLakeConfirm.targetOpenId : ''));
          const ipConfirm = (res.players || []).find(x => x.openId === (lastLakeConfirm ? lastLakeConfirm.inspectorOpenId : ''));
          const lSeatConfirm = lpConfirm ? lpConfirm.seatNumber : '?';
          const iSeatConfirm = ipConfirm ? ipConfirm.seatNumber : '?';
          const isLakeInspector = !!(lastLakeConfirm && lastLakeConfirm.inspectorOpenId === myOpenId);
          const lakeConfirmed = !!playerLakeConfirmed;
          this.setData({
            isLakeInspector,
            lakeInfoText: `湖仙${iSeatConfirm}号验${lSeatConfirm}号身份（结果保密）`,
            showLakeResult: isInGame && isLakeInspector && !lakeConfirmed && !!(lastLakeConfirm && lastLakeConfirm.result),
            lakeResult: (lastLakeConfirm && lastLakeConfirm.result) || '',
            showLakeInfo: isInGame && !isLakeInspector && !lakeConfirmed
          });
        } else if (phase !== 'lake') {
          this.setData({ isLakeInspector: false, showLakeResult: false, showLakeInfo: false });
        }

        // 刺杀链路：仅刺杀结算时有 assassination 记录
        const asn = res.basic && res.basic.result && res.basic.result.assassination;
        let gameAssassination = null;
        if (asn) {
          const tp = (res.players || []).find(x => x.openId === asn.target);
          gameAssassination = {
            targetSeat: tp ? tp.seatNumber : '?',
            correct: !!asn.correct
          };
        }

        // 游戏记录合并时间线：发车轮次(紫)连续发车+任务信息，湖仙/兰斯洛特按其轮次插入打断，刺客开刀(红)末尾
        const lancelotRaw = res.history ? res.history.lancelotSwaps || [] : [];
        const lakeByRound = {};
        lakeHistory.forEach(e => { lakeByRound[e.round] = e; });
        const lancelotByRound = {};
        lancelotRaw.forEach(e => { lancelotByRound[e.round] = e; });
        const recordTimeline = [];
        let carGroup = null;
        const flushCarGroup = () => {
          if (carGroup && carGroup.details.length) recordTimeline.push(carGroup);
          carGroup = null;
        };
        for (let r = 1; r <= 5; r++) {
          if (lakeByRound[r]) {
            flushCarGroup();
            const e = lakeByRound[r];
            recordTimeline.push({
              type: 'lake', title: '湖仙验人', cls: 'rec-purple', round: r,
              inspectorSeat: e.inspectorSeat, targetSeat: e.targetSeat, result: e.result
            });
          }
          if (lancelotByRound[r]) {
            flushCarGroup();
            recordTimeline.push({
              type: 'lancelot', title: '兰斯洛特转换判定', cls: 'rec-purple', round: r,
              switched: !!lancelotByRound[r].switched
            });
          }
          const cars = carsHistory.find(c => c.round === r);
          if (cars && cars.details.length) {
            if (!carGroup) carGroup = { type: 'car', title: '发车轮次', cls: 'rec-purple', details: [] };
            cars.details.forEach(d => carGroup.details.push({ ...d, round: r }));
          }
        }
        flushCarGroup();
        if (gameAssassination) {
          recordTimeline.push({
            type: 'assassination', title: '刺客开刀', cls: 'rec-red',
            targetSeat: gameAssassination.targetSeat, correct: gameAssassination.correct
          });
        }

        this.setData({
          gameState: res.current,
          spectators: res.spectators || [],
          isInGame,
          playerLakeConfirmed,
          playerLancelotConfirmed,
          playerRole: myRole,
          isSpectator: !myRole,
          isRoomSpectator: !!((res.spectators || []).some(s => s.openId === myOpenId)),
          playerSide: res.player ? res.player.side : null,
          roleName: this.getRoleName(myRole),
          roleEmoji: this.getRoleEmoji(myRole),
          roleDesc: this.getRoleDesc(myRole),
          currentPhase: phase,
          currentRound: round,
          teamLeaderOpenId: res.current.teamLeaderOpenId || '',
          nominatedTeam: res.current.nominatedTeam || [],
          preNominatedTeam: res.current.preNominatedTeam || [],
          localSelected: effectiveLocal,
          preTeamSeats: preTeamSeats,
          approveSeats: approveSeats,
          rejectSeats: rejectSeats,
          teamVoteResult: res.current.teamVoteResult || { approveSeats: '', rejectSeats: '' },
          isForcedCar: !!res.current.isForcedCar,
          voteRevealEndAt: res.current.voteRevealEndAt || 0,
          teamVotes: res.current.teamVotes || {},
          missionVotes: res.current.missionVotes || {},
          missionResults: missions,
          forcedSend: forcedSend,
          failedNominations: failed,
          maxFailedNominations: maxFailed,
          carIndex: res.current.index || 1,
          lakeHolderOpenId: res.current.lakeHolderOpenId || '',
          isLakeHolder: !!res.current.lakeHolderOpenId && res.current.lakeHolderOpenId === myOpenId,
          lakeTargetOpenId: phase === 'lake' ? this.data.lakeTargetOpenId : '',
          assassinTargetOpenId: phase === 'assassination' ? this.data.assassinTargetOpenId : '',
          oldLakeOpenIds: [...oldLakeOpenIds],
          revealConfirmed: res.player ? !!res.player.revealConfirmed : false,
          myAwards,
          revealConfirmedCount: res.current.revealConfirmedCount || 0,
          revealTotalCount: res.current.revealTotalCount || 0,
          vision: res.player ? res.player.vision || null : null,
          identityMarks: res.player && res.player.identityMarks ? res.player.identityMarks : {},
          crownHolderOpenId: res.current.crownHolderOpenId || '',
          visionList: visionList,
          allPlayers: res.players || [],
          tablePlayers: tablePlayers,
          awardChips: this._buildAwardChips(myAwards, tablePlayers),
          compactLeft: compactLeft,
          compactRight: compactRight,
          carSeatsText: carSeatsText,
          guideSortedPlayers: tablePlayers.slice().sort((a, b) => a.seatNumber - b.seatNumber),
          teamVoteStatus: res.current.teamVoteStatus || null,
          missionVoteStatus: res.current.missionVoteStatus || null,
          roomConfigVal: res.basic && res.basic.roomConfig ? res.basic.roomConfig : null,
          gameResult: res.basic && res.basic.result ? res.basic.result : null,
          isHost: isHost,
          carsHistory: carsHistory,
          lakeHistory: lakeHistory,
          lancelotSwaps: res.history ? res.history.lancelotSwaps || [] : [],
          recordTimeline: recordTimeline,
          showFailDetail: showFailDetail,
          lastMissionFailCount: lastMissionFailCount,
          lancelotResult: res.current.lancelotResult || null,
          lancelotConfirmedCount: res.current.lancelotConfirmedCount || 0,
          lancelotTotalCount: res.current.lancelotTotalCount || 0,
          roundList: roundList,
          flowCars: flowCars,
          centerPhase: this.centerPhaseText(),
          phaseText: this.getPhaseText(phase),
          lastMissionResult: !!(missions.length > 0 && missions[missions.length - 1].success),
          isTeamLeader: !!res.current.teamLeaderOpenId && res.current.teamLeaderOpenId === myOpenId,
          preNominateDecided: !!res.current.preNominateDecided,
          showPreteamPicker: (phase === 'discussion' && !res.current.preNominateDecided) ? this.data.showPreteamPicker : false,
          requiredTeamSize: teamSize,
          voteCount: Object.keys(res.current.teamVotes || {}).length,
          playerTotal: (res.players || []).length,
          isMissionTeamMember: !!((res.current.nominatedTeam || []).includes(myOpenId)),
          hasMissionVoted: !!(res.current.missionVotes && res.current.missionVotes[myOpenId]),
          hasTeamVoted: !!(res.current.teamVoteStatus && res.current.teamVoteStatus[myOpenId] === 'voted'),
          canAssassinateVar: myRole === 'assassin' || (myRole === 'morgana' && !(res.basic && res.basic.roomConfig && res.basic.roomConfig.roles && res.basic.roomConfig.roles.evil ? res.basic.roomConfig.roles.evil.includes('assassin') : true)),
          evilOpenEyes: res.current.evilOpenEyes || [],
          isEvilEyesUser: (res.current.evilOpenEyes || []).some(e => e.openId === myOpenId),
          gameWinner: (res.basic && res.basic.result && res.basic.result.winner) || null,
          gameAssassination: gameAssassination,
          hasSpeechTimeout: this._getSpeechTimeout() > 0,
        });

        // 底部栏高度随阶段动态变化：渲染后重新测量，校准玩家列表底部留白
        wx.nextTick(() => {
          this.measureBottomBar();
          // 观众席弹窗：无观众或对局结束则关闭
          if (this.data.showSpectatorPopup && ((this.data.spectators || []).length === 0 || phase === 'gameEnd')) {
            this.setData({ showSpectatorPopup: false });
          }
        });

        // socket 生命周期：游戏结束停止重连但保留健康 socket（可收后续事件）；
        // 活跃阶段首次获取状态后惰性建链
        if (phase === 'gameEnd') {
          api.stopReconnect();
          this.setData({ socketReconnecting: false });
          // 刺杀结算动画（全员）：从活跃阶段首次进入 gameEnd 且有刺杀记录时播放
          if (gameAssassination && prevPhaseForTransitions && prevPhaseForTransitions !== 'gameEnd') {
            this.playAssassinationAnim(gameAssassination.correct);
          }
          // 梅林翻牌动画（全员）：从活跃阶段首次进入 gameEnd 且有翻牌记录时播放
          const merlinFlip = res.basic && res.basic.result && res.basic.result.merlinFlip;
          if (merlinFlip && prevPhaseForTransitions && prevPhaseForTransitions !== 'gameEnd' && !this._merlinFlipShown) {
            this._merlinFlipShown = true;
            this.playMerlinFlipAnim();
          }
          // MVP/SVP 选择窗：本局玩家在正常结束局且任一奖项未处理（未选/曾跳过）→ 每次进入结束页自动弹一次
          if (myAwards && !this._awardPrompted && (myAwards.mvp.state === 'none' || myAwards.svp.state === 'none')) {
            this._awardPrompted = true;
            this._openAwardModal();
          }
        } else if (!api._socketTask && this.data.roomId) {
          api.connectSocket(this.data.roomId, app.globalData.openId);
        }

        // teamVoteReveal：后端驱动的票型展示阶段——本地按 voteRevealEndAt 倒计时，到 0 停止等待后端推进广播
        if (phase === 'teamVoteReveal' && res.current.voteRevealEndAt) {
          const endAt = res.current.voteRevealEndAt;
          this.setData({ voteRevealEndAt: endAt });
          this._tickTeamVoteReveal(endAt);
          if (!this._teamVoteRevealTimer) {
            this._teamVoteRevealTimer = setInterval(() => this._tickTeamVoteReveal(this.data.voteRevealEndAt), 1000);
          }
        } else {
          this._stopTeamVoteReveal();
        }
        // 任务投票：票型展示阶段已过，进入 missionVote 直接可投
        if (phase === 'missionVote') {
          this.setData({ missionVoteReady: true });
        }

        // gameEnd 结果由底部框展示（wxml currentPhase === 'gameEnd' 渲染）

        // 离开 roleReveal（进入 preNominate 或后续阶段）：关闭身份确认页/蒙版/等待态
        if (phase !== 'roleReveal') {
          this.setData({ showRolePage: false, showRoleMask: false, roleWaiting: false });
        }
        // 计时器仅在 discussion 阶段运行；join/重连快照附带后端缓存的 timer 状态用于校准
        if (phase === 'discussion') {
          if (res.timer && (res.timer.running || typeof res.timer.remaining === 'number')) {
            this.applyTimerUpdate(!!res.timer.running, res.timer.endAt || 0, res.timer.remaining);
          } else {
            this._ensureTimerInit();
          }
        } else {
          this._stopTimer();
        }
        if (phase === 'roleReveal' && res.player && res.player.role) {
          // 身份页显示在蒙版下方；等待态（span/按钮）只由后端 revealConfirmed 派生
          const confirmed = !!this.data.revealConfirmed;
          const viewed = this.data.roleMaskViewed;
          this.setData({ showRolePage: true, roleWaiting: confirmed });
          if (!confirmed) {
            // 未确认：仅当用户尚未查看过身份时弹盖板（已查看则保持消失，不被拉取覆盖）
            this.setData({ showRoleMask: !viewed });
            // 禁用返回手势：roleReveal 未确认时必须点按钮才能继续
            if (wx.enableAlertBeforeUnload) {
              wx.enableAlertBeforeUnload({ message: '是否暂时挂起游戏回到首页？' });
            }
          } else {
            // 已确认：无蒙版，显示「等待其他玩家确认身份」span
            this.setData({ showRoleMask: false });
          }
        } else {
          this.setData({ showRoleMask: false });
          if (wx.disableAlertBeforeUnload) {
            wx.disableAlertBeforeUnload();
          }
        }
        this._finishGameLoading();
      }
    }).catch(err => {
      this._finishGameLoading();
      console.error('获取游戏状态失败:', err);
    });
  },

  exitGameSpectator() {
    if (!this.data.isRoomSpectator || !this.data.roomId) return;
    wx.showModal({
      title: '退出观战',
      content: '退出观战后将离开该房间。',
      confirmText: '退出',
      cancelText: '取消',
      success: r => {
        if (!r.confirm) return;
        wx.showLoading({ title: '处理中...', mask: true });
        api.leaveRoom(this.data.roomId).then(() => {
          this.setData({ isRoomSpectator: false });
          wx.reLaunch({ url: '/pages/index/index' });
        }).catch(err => {
          wx.hideLoading();
          wx.showModal({ title: '操作失败', content: (err && err.message) || '操作失败', showCancel: false, confirmText: '知道了' });
        }).finally(() => wx.hideLoading());
      }
    });
  },

  // ── MVP/SVP 选择（MVP=胜利方最佳，SVP=失败方最佳）──
  _computeAwardCandidates(step) {
    const winner = this.data.gameWinner;
    if (!winner) return [];
    const loser = winner === 'good' ? 'evil' : 'good';
    const side = step === 'mvp' ? winner : loser;
    const me = app.globalData.openId || '';
    return (this.data.tablePlayers || [])
      .filter(p => p.openId !== me && p.side === side)
      .map(p => ({ openId: p.openId, seatNumber: p.seatNumber, nickName: p.nickName, avatarUrl: p.avatarUrl, roleName: p.roleName, titles: Array.isArray(p.titles) ? p.titles : [] }));
  },
  // 状态 chip 展示：已选 → 显示所选玩家头像；否则展示待选/已放弃
  _buildAwardChips(aw, players) {
    const byId = {};
    (players || []).forEach(p => { byId[p.openId] = p; });
    const mk = kind => {
      const a = (aw && aw[kind]) || { state: 'none', target: null };
      const tp = a.state === 'voted' && a.target ? byId[a.target] : null;
      return {
        state: a.state,
        avatarUrl: tp ? (tp.avatarUrl || '/images/default-avatar.png') : ''
      };
    };
    return { mvp: mk('mvp'), svp: mk('svp') };
  },
  // 已完成选择时用于回看自己投出的 MVP/SVP
  _buildAwardSummary(aw, players) {
    const byId = {};
    (players || []).forEach(p => { byId[p.openId] = p; });
    const mk = (kind, label) => {
      const a = (aw && aw[kind]) || { state: 'none', target: null };
      if (a.state === 'voted') {
        const tp = a.target ? byId[a.target] : null;
        return {
          label,
          state: 'voted',
          text: tp ? `${tp.seatNumber}号 ${tp.nickName}` : '已选择',
          avatarUrl: tp ? (tp.avatarUrl || '/images/default-avatar.png') : ''
        };
      }
      if (a.state === 'declined') return { label, state: 'declined', text: '已放弃', avatarUrl: '' };
      return { label, state: 'none', text: '待选择', avatarUrl: '' };
    };
    return { mvp: mk('mvp', 'MVP'), svp: mk('svp', 'SVP') };
  },
  _openAwardModal() {
    const aw = this.data.myAwards;
    if (!aw) return;
    // 只弹第一个未处理的奖项；两项都已处理（voted/declined）则不再弹窗
    const step = aw.mvp.state === 'none' ? 'mvp' : (aw.svp.state === 'none' ? 'svp' : '');
    if (!step) return;
    this.setData({
      awardCandidates: this._computeAwardCandidates(step),
      awardModal: { show: true, step, sel: '', viewMode: false }
    });
  },
  openAwardModal() {
    const aw = this.data.myAwards;
    if (!aw) return;
    if (aw.mvp.state === 'none' || aw.svp.state === 'none') {
      this._openAwardModal();
      return;
    }
    // 两项都已处理：以只读方式回看自己的选择
    this.setData({
      awardView: this._buildAwardSummary(aw, this.data.tablePlayers),
      awardCandidates: [],
      awardModal: { show: true, step: 'mvp', sel: '', viewMode: true }
    });
  },
  onAwardPick(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ 'awardModal.sel': this.data.awardModal.sel === id ? '' : id });
  },
  // 单按钮双态：已选中→就他了（投票）；未选中→都不配（永久放弃）
  onAwardAction() {
    if (this.data.awardModal.sel) this.confirmAwardVote();
    else this.declineAward();
  },
  _advanceAward(awards) {
    const aw = awards || this.data.myAwards;
    if (!aw) { this.closeAwardModal(); return; }
    const awardChips = this._buildAwardChips(aw, this.data.tablePlayers);
    if (aw.mvp.state === 'none') {
      this.setData({ myAwards: aw, awardChips, awardCandidates: this._computeAwardCandidates('mvp'), awardModal: { show: true, step: 'mvp', sel: '', viewMode: false } });
    } else if (aw.svp.state === 'none') {
      this.setData({ myAwards: aw, awardChips, awardCandidates: this._computeAwardCandidates('svp'), awardModal: { show: true, step: 'svp', sel: '', viewMode: false } });
    } else {
      this.setData({ myAwards: aw, awardChips, awardCandidates: [], awardModal: { show: false, step: 'mvp', sel: '', viewMode: false } });
    }
  },
  confirmAwardVote() {
    const { step, sel } = this.data.awardModal;
    if (!sel) { wx.showToast({ title: '请先选择玩家', icon: 'none' }); return; }
    wx.showLoading({ title: '提交中...', mask: true });
    api.submitAwardVote(this.data.gameId, step, 'vote', sel).then(res => {
      wx.hideLoading();
      wx.showToast({ title: step === 'mvp' ? 'MVP 已选出' : 'SVP 已选出', icon: 'success' });
      this._advanceAward(res.awards);
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '提交失败', icon: 'none' });
    });
  },
  declineAward() {
    const { step } = this.data.awardModal;
    wx.showModal({
      title: '都不配',
      content: '选择后将不能再选择本奖项，确定吗？',
      confirmColor: '#DC2626',
      success: m => {
        if (!m.confirm) return;
        api.submitAwardVote(this.data.gameId, step, 'decline').then(res => {
          this._advanceAward(res.awards);
        }).catch(err => {
          wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' });
        });
      }
    });
  },
  closeAwardModal() {
    // 点框外/关闭 = 暂时跳过：不落库，下次进入结束页或手动入口重新弹出
    this.setData({ awardModal: { show: false, step: 'mvp', sel: '', viewMode: false }, awardCandidates: [], awardView: null });
  },

  noop() {},

  // 观众席弹窗：打开时拉取批量胜率（服务端已按 胜率→场次 排序）
  toggleSpectatorPopup() {
    const next = !this.data.showSpectatorPopup;
    this.setData({ showSpectatorPopup: next });
    if (next) this._loadSpectatorStats();
  },

  _loadSpectatorStats() {
    const spectators = this.data.spectators || [];
    if (spectators.length === 0) {
      this.setData({ specList: [], specLoading: false });
      return;
    }
    const me = app.globalData.openId || '';
    this.setData({ specLoading: true });
    api.getPlayersStatsBatch(spectators.map(s => s.openId), me).then(res => {
      const arr = (res && res.success && res.players) || [];
      const seen = new Set();
      const merged = arr.map(p => {
        seen.add(p.openId);
        const s = spectators.find(x => x.openId === p.openId) || {};
        return {
          openId: p.openId,
          nickName: s.nickName || '玩家',
          avatarUrl: s.avatarUrl || '',
          totalGames: p.totalGames,
          totalWinRate: p.totalWinRate,
          rank: p.rank,
          rateVisible: !!p.rateVisible,
          titles: Array.isArray(p.titles) ? p.titles : []
        };
      });
      // 兜底：接口未返回的观众（理论不会）追加在后
      for (const s of spectators) {
        if (!seen.has(s.openId)) {
          merged.push({ openId: s.openId, nickName: s.nickName || '玩家', avatarUrl: s.avatarUrl || '', totalGames: 0, totalWinRate: 0, rank: null, rateVisible: false, titles: Array.isArray(s.titles) ? s.titles : [] });
        }
      }
      this.setData({ specLoading: false, specList: merged });
    }).catch(() => {
      this.setData({
        specLoading: false,
        specList: spectators.map(s => ({ openId: s.openId, nickName: s.nickName || '玩家', avatarUrl: s.avatarUrl || '', totalGames: 0, totalWinRate: 0, rank: null, rateVisible: false, titles: Array.isArray(s.titles) ? s.titles : [] }))
      });
    });
  },

  // 松弛压缩版：点击玩家 → 与标准版分发逻辑一致（选人者只做选择，其余人弹底部胜率框）
  onCompactPlayerTap(e) {
    this.onTablePlayerTap(e);
  },

  // 选人高亮（压缩版/标准版共用）：把本地选中渲染为右半渐变
  //  车主选车=金 state-team / 湖仙验人=粉 state-lake / 刺客选目标=红 state-assassin-target
  // 复位只清掉本函数写入的类，保留服务器下发的状态（如刺杀睁眼狼 state-evil）
  _applyLocalSelectionCards() {
    const { currentPhase, localSelected, lakeTargetOpenId, assassinTargetOpenId } = this.data;
    const isLake = currentPhase === 'lake';
    const isKnife = currentPhase === 'assassination';
    const sel = localSelected || [];
    const cls = isKnife ? 'state-assassin-target' : (isLake ? 'state-lake' : 'state-team');
    const mark = (arr) => arr.map(p => {
      const on = isKnife
        ? (!!assassinTargetOpenId && p.openId === assassinTargetOpenId)
        : (isLake ? (!!lakeTargetOpenId && p.openId === lakeTargetOpenId) : sel.includes(p.openId));
      return { ...p, cardState: on ? cls : (p.cardState === cls ? '' : p.cardState) };
    });
    this.setData({
      tablePlayers: mark(this.data.tablePlayers),
      compactLeft: mark(this.data.compactLeft),
      compactRight: mark(this.data.compactRight)
    });
  },

  measureBottomBar() {
    // 开发者工具/部分基础库下系统信息可能取不到（null），getSystemInfoSync 会抛
    // "Cannot read properties of null (reading 'screenHeight')"；统一 try/catch 兜底
    let windowWidth = 375;
    try {
      if (typeof wx.getWindowInfo === 'function') {
        const info = wx.getWindowInfo();
        if (info && info.windowWidth) windowWidth = info.windowWidth;
      } else {
        const info = wx.getSystemInfoSync();
        if (info && info.windowWidth) windowWidth = info.windowWidth;
      }
    } catch (e) {
      windowWidth = 375;
    }
    const rpxToPx = windowWidth / 750;
    wx.createSelectorQuery().select('.bottom-bar').boundingClientRect(rect => {
      if (rect && rect.height) {
        // bottomBarHeight = 底部栏实际高度 + 固定 16rpx 间距（用于玩家区/压缩版留白）
        // bottomBarRawHeight = 实际高度（弹窗/动画贴底用，避免露缝）
        this.setData({ bottomBarHeight: rect.height + 16 * rpxToPx, bottomBarRawHeight: rect.height });
      }
    }).exec();
  },

  confirmRoleReveal() {
    const { gameId } = this.data;
    api.confirmReveal(gameId).then(res => {
      // 确认成功：进入等待状态——保持身份页，隐藏按钮，显示紫色加载
      this.setData({ roleWaiting: true, showRoleMask: false });
      this.fetchGameState();
      // 全员确认后后端进入 preNominate，fetchGameState 的 phase!=='roleReveal' 分支自动关闭身份页
    }).catch(err => {
      wx.showToast({ title: (err && err.message) || '确认失败', icon: 'none' });
    });
  },

  // 蒙版"查看身份" → 打开全屏 confirmReveal 页（roleReveal 阶段）；本地变量记住已查看，拉取不再覆盖
  dismissRoleMask() {
    this.setData({ showRoleMask: false, roleMaskViewed: true });
    this.openRolePage();
  },

  // 全屏 confirmReveal 页（roleReveal 阶段确认身份用）
  openRolePage() {
    if (!this.data.playerRole) return;
    this.setData({ showRolePage: true, showRoleModal: false });
  },

  // 查看身份：roleReveal 用全屏确认页，其他阶段用标准弹窗
  openRoleModal() {
    if (!this.data.playerRole) return;
    if (this.data.currentPhase === 'roleReveal') {
      this.setData({ showRolePage: true, showRoleModal: false });
    } else {
      this.setData({ showRoleModal: true, showRolePage: false });
    }
  },

  // 标准弹窗"隐藏身份"：仅关闭，不触发确认，不自动消失
  closeRoleModal() {
    this.setData({ showRoleModal: false });
  },

  // 全屏页"隐藏身份"（若 roleReveal 未确认则触发确认）
  closeRolePage() {
    if (this.data.currentPhase === 'roleReveal') {
      // roleReveal：未确认则确认；已确认（等待他人）不可关闭身份页
      if (!this.data.revealConfirmed) {
        this.confirmRoleReveal();
      }
      return;
    }
    this.setData({ showRolePage: false });
  },

  backToHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  openInfoModal() {
    this.setData({ showInfoModal: true });
  },

  closeInfoModal() {
    this.setData({ showInfoModal: false });
  },

  // 非房主：离开房间（退出房间 + 回首页）
  leaveRoom() {
    const { roomId } = this.data;
    wx.showLoading({ title: '离开中...', mask: true });
    api.leaveRoom(roomId).then(() => {
      wx.hideLoading();
      wx.reLaunch({ url: '/pages/index/index' });
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '离开失败', icon: 'none' });
    });
  },

  goHome() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },

  // 结束页（非历史）：回到本局所在房间
  goRoom() {
    const { roomId } = this.data;
    if (roomId) {
      wx.redirectTo({ url: `/pages/room/room?roomId=${roomId}` });
    } else {
      this.goHome();
    }
  },

  nominatePlayer(e) {
    if (!this.checkIfTeamLeader()) return;
    const phase = this.data.currentPhase;
    if (phase !== 'teamNomination' && !(phase === 'discussion' && this.data.showPreteamPicker)) return;
    const playerId = e.currentTarget.dataset.id;
    // 已满员时，未选中的禁用玩家不可再选（已选的可取消）
    const target = this.data.tablePlayers.find(p => p.openId === playerId);
    if (target && target.disabled && !target.checked) return;
    // 本地临时选中：点选/取消
    const sel = this.data.localSelected.slice();
    const i = sel.indexOf(playerId);
    if (i === -1) sel.push(playerId); else sel.splice(i, 1);
    // 重算所有玩家的 checked/disabled（基于新 localSelected，保证达到上限后立即禁用；预选允许 0~车人数）
    const requiredSize = this.data.requiredTeamSize || 0;
    const atLimit = sel.length >= requiredSize;
    const tablePlayers = this.data.tablePlayers.map(p => {
      const checked = sel.includes(p.openId);
      const disabled = atLimit && !checked;
      return { ...p, checked, disabled };
    });
    this.setData({
      localSelected: sel,
      tablePlayers,
      guideSortedPlayers: tablePlayers.slice().sort((a, b) => a.seatNumber - b.seatNumber)
    });
    this._applyLocalSelectionCards();
  },

  // discussion 阶段：打开预选车面板（仅车主；预选后可关，FAB 消失前不可再开）
  openPreteamPicker() {
    if (!this.checkIfTeamLeader()) return;
    if (this.data.currentPhase !== 'discussion' || this.data.preNominateDecided) return;
    this.setData({ showPreteamPicker: true });
  },

  // 暂时跳过：仅关闭面板（不提交，FAB 保留，可再次打开）
  closePreteamPicker() {
    this.setData({ showPreteamPicker: false });
  },

  // 确认预选：提交 localSelected（可空=确认空预选）→ 关闭面板 + 刷新（preNominateDecided=true → FAB 消失）
  confirmPreNomination() {
    if (!this.checkIfTeamLeader()) return;
    if (this.data.currentPhase !== 'discussion') return;
    const { gameId, localSelected } = this.data;
    wx.showLoading({ title: '提交中...', mask: true });
    api.submitPreNomination(gameId, localSelected).then(() => {
      wx.hideLoading();
      this.setData({ showPreteamPicker: false, localSelected: [] });
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '提交失败', icon: 'none' });
    });
  },

  getRequiredTeamSize() {
    const playerCount = this.data.allPlayers?.length || 5;
    return getTeamSizeByRound(playerCount, this.data.currentRound);
  },

  // teamNomination 阶段：车主提交车型（localSelected → teamVote）；强制车 forcedSend 直接进 missionVote
  confirmNomination() {
    const { gameId, localSelected, forcedSend, currentPhase } = this.data;
    if (currentPhase !== 'teamNomination') {
      wx.showToast({ title: '当前不是提交车型阶段', icon: 'none' });
      return;
    }
    const requiredSize = this.getRequiredTeamSize();
    if (localSelected.length !== requiredSize) {
      wx.showToast({ title: `需要 ${requiredSize} 人（当前${localSelected.length}）`, icon: 'none' });
      return;
    }
    wx.showLoading({ title: '提交中...', mask: true });
    api.submitNomination(gameId, localSelected, forcedSend ? true : undefined).then(res => {
      wx.hideLoading();
      if (res && res.success === false) {
        wx.showToast({ title: res.message || '提交失败', icon: 'none' });
      } else {
        this.fetchGameState();
      }
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '提交失败', icon: 'none' });
    });
  },

  // discussion 阶段：车主结束讨论（进入 teamNomination 选车提交阶段）
  endDiscussion() {
    if (!this.checkIfTeamLeader()) return;
    const { gameId } = this.data;
    wx.showLoading({ title: '提交中...', mask: true });
    api.endDiscussion(gameId).then(() => {
      wx.hideLoading();
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '结束讨论失败', icon: 'none' });
    });
  },

  checkIfTeamLeader() {
    const { teamLeaderOpenId } = this.data;
    return !!teamLeaderOpenId && teamLeaderOpenId === app.globalData.openId;
  },

  // 长桌玩家点击（按阶段分发）
  onTablePlayerTap(e) {
    // 对局已结束（含历史回顾）：点击玩家弹出玩家胜率弹窗
    if (this.data.currentPhase === 'gameEnd') {
      const id = e.currentTarget.dataset.id;
      if (id) this.openPlayerStats(id);
      return;
    }
    // 观战者：点击玩家弹出玩家胜率弹窗（不参与提名/刺杀等操作）
    if (this.data.isSpectator) {
      const id = e.currentTarget.dataset.id;
      if (id) this.openPlayerStats(id);
      return;
    }
    const { currentPhase } = this.data;
    const id = e.currentTarget.dataset.id;
    // 选人者 = 车主（选车）/ 湖仙持有者（验人）/ 刺客·莫甘娜（开刀）：只做选择，无效目标静默
    const isTeamSelect = currentPhase === 'teamNomination' || (currentPhase === 'discussion' && this.data.showPreteamPicker);
    const isSelector = isTeamSelect
      || (currentPhase === 'lake' && this.data.isLakeHolder)
      || (currentPhase === 'assassination' && this.data.canAssassinateVar);
    if (isSelector) {
      if (isTeamSelect) this.nominatePlayer(e);
      else if (currentPhase === 'lake') {
        if (id && id !== this.data.playerId && !this.data.oldLakeOpenIds.includes(id)) {
          this.setData({ lakeTargetOpenId: id }, () => this._applyLocalSelectionCards());
        }
      } else if (this.isValidAssassinTarget(id)) {
        this.setData({ assassinTargetOpenId: id }, () => this._applyLocalSelectionCards());
      }
      return;
    }
    // 其余人：默认动作 = 打开玩家胜率底部弹窗
    if (id) this.openPlayerStats(id);
  },

  // 观众席点击玩家 → 玩家胜率弹窗
  onSpectatorTap(e) {
    const { id } = e.currentTarget.dataset;
    if (id) this.openPlayerStats(id);
  },

  // 打开玩家胜率弹窗（公共组件）
  openPlayerStats(openId) {
    const comp = this.selectComponent('#playerStats');
    if (!comp || !openId) return;
    const p = (this.data.allPlayers || []).find(x => x.openId === openId) || {};
    comp.open({
      openId,
      nickName: p.nickName || p.wxNickName || '玩家',
      avatarUrl: p.avatarUrl || '',
      isFriend: !!(this._friendSet && this._friendSet.has(openId)),
      isSelf: openId === this.data.playerId
    });
  },

  // 长按卡片：进行中→身份标记面板；已结束(gameEnd)→不响应（点击玩家已改为弹玩家弹窗）
  onPlayerLongPress(e) {
    if (!this.data.gameId && !this.data.roomId) return;
    const targetOpenId = e.currentTarget.dataset.id;
    if (!targetOpenId) return;
    if (this.data.currentPhase === 'gameEnd') return;
    const target = (this.data.allPlayers || []).find(p => p.openId === targetOpenId);
    const cur = (this.data.identityMarks || {})[targetOpenId] || {};
    // 打开面板时按当前标记预填阵营/角色，并生成对应阵营的角色选项
    const sideSel = cur.side || '';
    this.setData({
      showMarkPanel: true,
      markTargetOpenId: targetOpenId,
      markTargetName: target ? target.nickName : '',
      markSeat: target ? target.seatNumber : 0,
      markSideSel: sideSel,
      markRoleSel: cur.role || '',
      markRoleOptions: this.buildMarkRoleOptions(sideSel)
    });
  },

  closeMarkPanel() {
    this.setData({ showMarkPanel: false, markTargetOpenId: '' });
  },

  // 按所选阵营生成角色选项（本局配置存在的角色；未知阵营无角色）
  buildMarkRoleOptions(side) {
    if (!side) return [];
    const rc = this.data.roomConfigVal;
    const inGame = new Set([...(rc && rc.roles ? rc.roles.good || [] : []), ...(rc && rc.roles ? rc.roles.evil || [] : [])]);
    return (MARK_ROLES_BY_SIDE[side] || []).filter(r => inGame.has(r)).map(r => ({ key: r, name: ROLE_NAMES_LOCAL[r] || r }));
  },

  // 选阵营（未知/蓝方/红方）：更新角色列表，切换阵营清空角色选择
  markPickSide(e) {
    const side = e.currentTarget.dataset.side || '';
    this.setData({
      markSideSel: side,
      markRoleSel: '',
      markRoleOptions: this.buildMarkRoleOptions(side)
    });
  },

  // 选角色（复选切换）
  markPickRole(e) {
    const role = e.currentTarget.dataset.role;
    this.setData({ markRoleSel: this.data.markRoleSel === role ? '' : role });
  },

  // 确定：按选择提交（side+role / 仅 side / 未知=清除全部）后关闭
  markConfirm() {
    const { gameId, markTargetOpenId, markSideSel, markRoleSel } = this.data;
    if (!markTargetOpenId) return;
    const doClose = () => this.setData({ showMarkPanel: false, markTargetOpenId: '' });
    const fail = (title) => wx.showToast({ title, icon: 'none' });
    const call = (p) => api.setIdentityMark(gameId, markTargetOpenId, p)
      .then(res => { if (res && res.success === false) fail(res.message || '标记失败'); else { doClose(); this.fetchGameState(); } })
      .catch(err => fail((err && err.message) || '标记失败'));
    if (!markSideSel) {
      // 未知阵营：清除全部标记
      api.clearIdentityMark(gameId, markTargetOpenId, { side: true, role: true })
        .then(res => { if (res && res.success === false) fail(res.message || '清除失败'); else { doClose(); this.fetchGameState(); } })
        .catch(err => fail((err && err.message) || '清除失败'));
      return;
    }
    if (markRoleSel) call({ side: markSideSel, role: markRoleSel });
    else call({ side: markSideSel });
  },


  noop() {},

  // 只读配置缩略（右上角"配置"按钮）
  openConfigView() {
    const rc = this.data.roomConfigVal;
    if (!rc) {
      wx.showModal({ title: '暂无版型配置', content: '该对局为旧记录或房间已删除，未保存版型配置。', showCancel: false });
      return;
    }
    this.setData({
      showConfigView: true,
      configSummary: buildConfigSummary(rc)
    });
  },

  closeConfigView() {
    this.setData({ showConfigView: false });
  },

  // lake 阶段：底部"确认查验"按钮（需先选中目标）；结果图弹窗由 lakeConfirm 阶段驱动
  confirmLakeInspect() {
    const { gameId, lakeTargetOpenId } = this.data;
    if (!lakeTargetOpenId) {
      wx.showToast({ title: '请先选择查验目标', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '验人中...', mask: true });
    api.lakeInspect(gameId, lakeTargetOpenId).then(() => {
      wx.hideLoading();
      this.setData({ lakeTargetOpenId: '' });
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '验人失败', icon: 'none' });
    });
  },

  // lakeConfirm 阶段：确认湖仙查验（全员确认后进入下一阶段）；验人者结果图弹窗的"知道了"也走此提交
  confirmLake() {
    const { gameId } = this.data;
    wx.showLoading({ title: '确认中...', mask: true });
    api.confirmLake(gameId).then(() => {
      wx.hideLoading();
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '确认失败', icon: 'none' });
    });
  },

  // 刺杀结算全屏动画：阶段1 刀落下 → 阶段2 成功/失败，全员播放；总时长约 5s
  playAssassinationAnim(correct) {
    this.setData({ showAssassinationAnim: true, assassinationSuccess: !!correct, assassinationPhase: 'knife' });
    if (this._assnAnimTimer) clearTimeout(this._assnAnimTimer);
    if (this._assnAnimTimer2) clearTimeout(this._assnAnimTimer2);
    this._assnAnimTimer = setTimeout(() => {
      this.setData({ assassinationPhase: 'result' });
      this._assnAnimTimer2 = setTimeout(() => {
        this.setData({ showAssassinationAnim: false, assassinationPhase: '' });
      }, 3800);
    }, 1200);
  },

  // teamVoteReveal 票型展示倒计时：按后端 voteRevealEndAt（毫秒）本地计算剩余
  _tickTeamVoteReveal(endAt) {
    if (!endAt) { this.setData({ voteRevealRemaining: 0 }); return; }
    const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    this.setData({ voteRevealRemaining: remaining });
    if (remaining <= 0) this._stopTeamVoteReveal();
  },
  _stopTeamVoteReveal() {
    if (this._teamVoteRevealTimer) {
      clearInterval(this._teamVoteRevealTimer);
      this._teamVoteRevealTimer = null;
    }
    this.setData({ voteRevealRemaining: 0 });
  },

  // 任务结果全屏动画（全员）：停留至玩家点击「已感知」确认（仅 UI，不影响主流程）
  // key = "轮次:成败"：写 pending 标记（本机参与过本局）；确认时写 ack 去重
  playMissionAnim(success, key) {
    this._animMissionKey = key || '';
    try {
      if (this.data.gameId) wx.setStorageSync('avalon_mission_pending_' + this.data.gameId, 1);
    } catch (e) {}
    this.setData({ showMissionAnim: true, missionAnimSuccess: !!success });
  },

  closeMissionAnim() {
    try {
      const gid = this.data.gameId;
      if (gid && this._animMissionKey) wx.setStorageSync('avalon_mission_ack_' + gid, this._animMissionKey);
    } catch (e) {}
    this.setData({ showMissionAnim: false });
  },

  // lancelot 阶段：确认抽卡结果（全员确认后进入下一轮）
  confirmLancelot() {
    const { gameId } = this.data;
    wx.showLoading({ title: '确认中...', mask: true });
    api.confirmLancelot(gameId).then(() => {
      wx.hideLoading();
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '确认失败', icon: 'none' });
    });
  },

  // 中间区阶段名文字
  centerPhaseText() {
    const map = {
      roleReveal: '身份',
      teamNomination: '选车',
      discussion: '发言',
      teamVote: '投票',
      missionVote: '任务',
      lake: '湖仙',
      lancelot: '抽卡',
      assassination: '刺杀',
      missionResult: '结果',
      gameEnd: '结束'
    };
    return map[this.data.currentPhase] || this.data.currentPhase;
  },

  // 是否处于投票进行中（用于控制票型显示）
  isVotingPhase() {
    const { currentPhase } = this.data;
    return currentPhase === 'teamVote' || currentPhase === 'missionVote';
  },

  // ─────── 发言计时器（房主操控，仅 discussion） ───────
  _getSpeechTimeout() {
    const rc = (this.data.gameState && this.data.gameState.roomConfig) || this.data.roomConfigVal;
    const limits = (rc && rc.limits) || {};
    return parseInt(limits.speechTimeout, 10) || 0;
  },
  // 进入 discussion 时初始化本地显示时长（若尚无任何状态）
  _ensureTimerInit() {
    if (this.timerInterval) return;
    const sec = this._getSpeechTimeout();
    if (this.data.timerEndAt === 0 && this.data.timerSeconds === 0 && sec > 0) {
      this.setData({ timerSeconds: sec, timerRunning: false });
    }
  },
  _stopTimer() {
    this._stopTimerTicking();
    if (this.data.timerRunning) this.setData({ timerRunning: false });
  },
  // 收到房主广播（或 join 快照/本地操作）：统一应用计时状态并驱动本地倒计时
  // running=true 时按 endAt 本地递减；否则用 remaining 显示当前剩余（暂停/重置）
  applyTimerUpdate(running, endAt, remaining) {
    this.setData({ timerRunning: running, timerEndAt: endAt || 0 });
    if (running && endAt > 0) {
      this._tickTimer(endAt);
      if (!this.timerInterval) {
        this.timerInterval = setInterval(() => this._tickTimer(this.data.timerEndAt), 1000);
      }
    } else {
      this._stopTimerTicking();
      if (typeof remaining === 'number') {
        this.setData({ timerSeconds: Math.max(0, Math.ceil(remaining)) });
      }
    }
  },
  _tickTimer(endAt) {
    if (!endAt) { this.setData({ timerSeconds: 0 }); return; }
    const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    this.setData({ timerSeconds: remaining });
    if (remaining <= 0) {
      this._stopTimerTicking();
      if (this.data.timerRunning) this.setData({ timerRunning: false });
      wx.showToast({ title: '发言时间到', icon: 'none' });
    }
  },
  _stopTimerTicking() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  },
  // 房主操作：仅房主可发起，经 socket 广播 endAt/状态，各端本地倒计时
  _timerHostGuard() {
    if (!this.data.isHost) {
      wx.showToast({ title: '仅房主可操作计时器', icon: 'none' });
      return false;
    }
    return true;
  },
  startTimer() {
    if (!this._timerHostGuard()) return;
    if (this.data.timerRunning) return;
    // 继续计时：以当前剩余为准（暂停后=暂停剩余；首次/重置后=speechTimeout；归零后=speechTimeout）
    let remain = this.data.timerSeconds;
    if (!remain || remain <= 0) {
      const sec = this._getSpeechTimeout();
      if (!sec) { wx.showToast({ title: '未设置发言时限', icon: 'none' }); return; }
      remain = sec;
    }
    const endAt = Date.now() + remain * 1000;
    api.sendSocket('timerUpdate', { gameId: this.data.gameId, running: true, endAt, remaining: remain });
    this.applyTimerUpdate(true, endAt, remain);
  },
  pauseTimer() {
    if (!this._timerHostGuard()) return;
    // 广播当前剩余秒数（暂停），各端统一显示该剩余
    const remaining = this.data.timerEndAt > 0 ? Math.max(0, Math.ceil((this.data.timerEndAt - Date.now()) / 1000)) : (this.data.timerSeconds || 0);
    api.sendSocket('timerUpdate', { gameId: this.data.gameId, running: false, endAt: null, remaining });
    this.applyTimerUpdate(false, 0, remaining);
  },
  resetTimer() {
    if (!this._timerHostGuard()) return;
    const sec = this._getSpeechTimeout() || 0;
    // 恢复满时长并暂停（running:false, remaining=时长），待再次启动
    api.sendSocket('timerUpdate', { gameId: this.data.gameId, running: false, endAt: null, remaining: sec });
    this.applyTimerUpdate(false, 0, sec);
  },

  castVote(e) {
    const vote = e.currentTarget.dataset.vote;
    const { gameId } = this.data;

    wx.showLoading({ title: '提交中...', mask: true });
    api.castVote(gameId, vote).then(() => {
      wx.hideLoading();
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '投票失败', icon: 'none' });
    });
  },

  // 任务投票弹窗：点击左(蓝=成功)直接提交；右(红=失败)弹二次确认后提交
  confirmMissionVote(e) {
    const vote = e.currentTarget.dataset.vote;
    if (!vote) return;
    if (vote === 'success') {
      this._submitMissionVote('success');
      return;
    }
    // 失败：先校验红方（以当前阵营为准，兰斯洛特转换可能改变 side；后端为最终裁决），再二次确认
    const { playerRole, playerSide } = this.data;
    const isEvil = playerSide === 'evil' || ['mordred', 'morgana', 'assassin', 'minion', 'oberon', 'lancelotRed'].includes(playerRole);
    if (!isEvil) {
      wx.showToast({ title: '只有红方才能破坏任务', icon: 'error' });
      return;
    }
    wx.showModal({
      title: '破坏任务',
      content: '确认任务失败？',
      confirmText: '确认',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) this._submitMissionVote('fail');
      }
    });
  },

  _submitMissionVote(vote) {
    const { gameId, playerRole } = this.data;
    wx.showLoading({ title: '提交中...', mask: true });
    api.castMissionVote(gameId, vote, playerRole).then(() => {
      wx.hideLoading();
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '任务投票失败', icon: 'none' });
    });
  },

  getLeaderName(openId) {
    const p = (this.data.allPlayers || []).find(x => x.openId === openId);
    return p ? p.nickName : '未知';
  },

  getLakeHolderName() {
    return this.getLeaderName(this.data.lakeHolderOpenId);
  },

  getNamesByIds(ids) {
    return (ids || []).map(id => this.getLeaderName(id)).join('、');
  },

  getApproveCount(votes) {
    return Object.values(votes || {}).filter(v => v === 'approve').length;
  },

  getRejectCount(votes) {
    return Object.values(votes || {}).filter(v => v === 'reject').length;
  },

  getCarOutcome(car) {
    if (!car) return '';
    if (car.outcome === 'reject') return '流车';
    if (car.outcome === 'send') return car.missionSuccess ? '发车成功' : '发车失败';
    return '进行中';
  },

  canAssassinate() {
    // 与后端一致：assassin 或（无 assassin 时）morgana 可发起刺杀
    return ['assassin', 'morgana'].includes(this.data.playerRole);
  },

  // 任意阶段：刺客/莫甘娜开始刺杀（进入刺杀阶段）——长按2s读条激活后弹确认框（无内容文字）
  startAssassination() {
    const { gameId } = this.data;
    wx.showModal({
      title: '确定开刀',
      content: '',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '进入刺杀...', mask: true });
          api.startAssassination(gameId).then(() => {
            wx.hideLoading();
            this.setData({ showRoleModal: false });
            this.fetchGameState();
          }).catch(err => {
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '开始刺杀失败', icon: 'none' });
          });
        }
      }
    });
  },

  // 长按开刀：按下开始读条（1s 从0→100），每次长按均从0开始
  onKnifeTouchStart() {
    if (this._knifeTimer) return;
    let p = 0;
    this._knifeTimer = setInterval(() => {
      p += 2;
      if (p >= 100) {
        clearInterval(this._knifeTimer);
        this._knifeTimer = null;
        this.setData({ knifeProgress: 0 });
        this.startAssassination();
      } else {
        this.setData({ knifeProgress: p });
      }
    }, 20);
  },

  // 松手/取消：未满2s则取消，进度归零（下次长按从0开始）
  onKnifeTouchEnd() {
    if (this._knifeTimer) { clearInterval(this._knifeTimer); this._knifeTimer = null; }
    this.setData({ knifeProgress: 0 });
  },

  onKnifeTouchCancel() {
    this.onKnifeTouchEnd();
  },

  // 长按翻牌：按下开始读条（1s 从0→100），每次长按均从0开始；满则弹二次确认
  onFlipTouchStart() {
    if (this._flipTimer) return;
    let p = 0;
    this._flipTimer = setInterval(() => {
      p += 2;
      if (p >= 100) {
        clearInterval(this._flipTimer);
        this._flipTimer = null;
        this.setData({ flipProgress: 0 });
        this.confirmMerlinFlip();
      } else {
        this.setData({ flipProgress: p });
      }
    }, 20);
  },

  // 松手/取消：未读满则取消，进度归零（下次长按从0开始）
  onFlipTouchEnd() {
    if (this._flipTimer) { clearInterval(this._flipTimer); this._flipTimer = null; }
    this.setData({ flipProgress: 0 });
  },

  onFlipTouchCancel() {
    this.onFlipTouchEnd();
  },

  // 梅林翻牌二次确认：确认后调用后端（红方获胜、游戏立即结束）
  confirmMerlinFlip() {
    const { gameId } = this.data;
    wx.showModal({
      title: '确定翻牌',
      content: '翻牌后红方获胜，游戏立即结束',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '翻牌中...', mask: true });
          api.merlinFlip(gameId).then(() => {
            wx.hideLoading();
            this.setData({ showRoleModal: false });
            this.fetchGameState();
          }).catch(err => {
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '翻牌失败', icon: 'none' });
          });
        }
      }
    });
  },

  // 梅林翻牌全屏动画（全员）：阶段1 牌翻开 → 阶段2 文字浮现，总时长约 5s 后露出结束页
  playMerlinFlipAnim() {
    this.setData({ showMerlinFlipAnim: true, merlinFlipPhase: 'flip' });
    if (this._flipAnimTimer) clearTimeout(this._flipAnimTimer);
    if (this._flipAnimTimer2) clearTimeout(this._flipAnimTimer2);
    this._flipAnimTimer = setTimeout(() => {
      this.setData({ merlinFlipPhase: 'result' });
      this._flipAnimTimer2 = setTimeout(() => {
        this.setData({ showMerlinFlipAnim: false, merlinFlipPhase: '' });
      }, 3800);
    }, 1200);
  },

  // 刺客可选目标：非自己，且不是自己已知的盟友（visionList 含红兰；oberon 互隐不在内，可点）
  isValidAssassinTarget(openId) {
    if (!openId || openId === this.data.playerId) return false;
    const isAlly = (this.data.visionList || []).some(v => v.openId === openId)
      || (this.data.evilOpenEyes || []).some(e => e.openId === openId);
    return !isAlly;
  },

  // 底部「确认刺杀」：直接对已选目标开刀（无确认框）
  confirmAssassinate() {
    const { gameId, assassinTargetOpenId } = this.data;
    if (!assassinTargetOpenId) return;
    wx.showLoading({ title: '刺杀中...', mask: true });
    api.assassinate(gameId, assassinTargetOpenId).then(() => {
      wx.hideLoading();
      this.setData({ assassinTargetOpenId: '' });
      this.fetchGameState();
    }).catch(err => {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '刺杀失败', icon: 'none' });
    });
  },

  abandonGame() {
    const { gameId } = this.data;
    wx.showModal({
      title: '炸车',
      content: '房主桑，你敢炸车？',
      confirmText: '真敢炸！',
      confirmColor: '#EF4444',
      cancelText: '怂了',
      success: (res) => {
        if (res.confirm) {
          api.abandonGame(gameId).then(() => {
            // 放弃后留在游戏页刷新，与其他玩家看到相同的「游戏已放弃」gameEnd 页，不跳转
            this.fetchGameState();
          }).catch(err => {
            wx.showToast({ title: (err && err.message) || '放弃失败', icon: 'none' });
          });
        }
      }
    });
  },

  endGame() {
    wx.showModal({
      title: '结束游戏',
      content: '确定要结束游戏吗？',
      success: (res) => {
        if (res.confirm) {
          api.endGame(this.data.gameId).then(() => {
            // room 页用 redirectTo 进入 game 页，页面栈无 room，需显式跳转
            if (this.data.roomId) {
              wx.redirectTo({ url: `/pages/room/room?roomId=${this.data.roomId}` });
            } else {
              wx.navigateBack();
            }
          }).catch(err => {
            console.error('结束游戏失败:', err);
          });
        }
      }
    });
  },

  getPhaseText(phase) {
    const phaseMap = {
      'roleReveal': '角色揭示',
      'discussion': '讨论阶段',
      'teamNomination': '提交车型',
      'teamVote': '队伍投票',
      'missionVote': '任务投票',
      'missionResult': '任务结果',
      'lake': '湖仙验人',
      'lakeConfirm': '湖仙确认',
      'teamVoteReveal': '票型展示',
      'lancelot': '兰斯抽卡',
      'assassination': '刺杀阶段',
      'gameEnd': '游戏结束'
    };
    return phaseMap[phase] || phase;
  },

  getMissionProgress() {
    const successful = this.countSuccessfulMissions();
    return Math.floor((successful / 3) * 100);
  },

  countSuccessfulMissions() {
    return (this.data.missionResults || []).filter(r => r.success).length;
  },

  getTeamLeaderName() {
    const { allPlayers, teamLeaderOpenId } = this.data;
    if (!allPlayers || !teamLeaderOpenId) return '未知';
    const leader = allPlayers.find(p => p.openId === teamLeaderOpenId);
    return leader ? leader.nickName : '未知';
  },

  getNominatedPlayers() {
    const { allPlayers, nominatedTeam } = this.data;
    if (!allPlayers || !nominatedTeam) return [];

    return allPlayers.filter(player =>
      nominatedTeam.includes(player.openId)
    );
  },

  // 当前玩家是否在任务队上（决定是否显示任务投票按钮）
  isOnMissionTeam() {
    const { nominatedTeam, playerId } = this.data;
    return !!(nominatedTeam || []).includes(playerId);
  },

  // 当前玩家是否已提交任务投票
  hasMissionVoted() {
    const { missionVotes, playerId } = this.data;
    return !!(missionVotes && missionVotes[playerId]);
  },

  getVoteCount() {
    return Object.keys(this.data.teamVotes || {}).length;
  },

  getLastMissionResult() {
    const { missionResults } = this.data;
    if (!missionResults || missionResults.length === 0) return null;
    return missionResults[missionResults.length - 1].success;
  },

  getGameWinner() {
    const r = this.data.gameResult;
    if (r && r.winner) return r.winner;
    const successful = this.countSuccessfulMissions();
    if (successful >= 3) return 'good';
    return 'evil';
  },

  getPlayerSide(role) {
    const goodRoles = ['merlin', 'percival', 'loyal', 'lancelotBlue', 'ladyOfTheLake'];
    return goodRoles.includes(role) ? 'good' : 'evil';
  },

  getRoleName(role) {
    const roleNames = {
      'merlin': '梅林',
      'percival': '派西维尔',
      'loyal': '忠臣',
      'mordred': '莫德雷德',
      'morgana': '莫甘娜',
      'assassin': '刺客',
      'minion': '爪牙',
      'oberon': '奥伯伦',
      'lancelotBlue': '蓝兰',
      'lancelotRed': '红兰'
    };
    return roleNames[role] || '未知';
  },

  getRoleEmoji(role) {
    const emojis = {
      'merlin': '🔮',
      'percival': '🛡️',
      'loyal': '🧑‍🌾',
      'mordred': '🌑',
      'morgana': '🌙',
      'assassin': '🗡️',
      'minion': '🐺',
      'oberon': '👤',
      'lancelotBlue': '🎭',
      'lancelotRed': '🎭'
    };
    return emojis[role] || '🎴';
  },

  getRoleDesc(role) {
    const roleDesc = {
      'merlin': '知道所有红方（除莫德雷德），需要隐藏身份',
      'percival': '知道梅林和莫甘娜，需要保护梅林',
      'loyal': '蓝方阵营，不知道其他角色身份',
      'mordred': '红方，梅林看不到他',
      'morgana': '红方，假扮梅林迷惑派西维尔',
      'assassin': '红方，游戏结束时可以刺杀梅林',
      'minion': '红方，帮助破坏任务',
      'oberon': '红方，不知道其他红方身份，红方看不到他',
      'lancelotBlue': '蓝兰，蓝方阵营兰斯洛特，可能被换阵营',
      'lancelotRed': '红兰，红方阵营兰斯洛特，可能被换阵营'
    };
    return roleDesc[role] || '角色信息错误';
  },
});
