-- 选角阶段：优先选角 / 全员选角
CREATE TABLE IF NOT EXISTS room_role_selections (
    room_id VARCHAR(6) PRIMARY KEY COMMENT '房间ID',
    mode VARCHAR(16) NOT NULL COMMENT '选角模式：priority/all',
    status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT '状态：pending/starting',
    priority_open_id VARCHAR(64) NULL COMMENT '优先权玩家openId（仅priority模式）',
    picks JSON NOT NULL COMMENT '玩家选角记录 {openId: role}（服务端私有，不下发）',
    total_players INT NOT NULL DEFAULT 0 COMMENT '选角总人数',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='房间选角阶段表';
