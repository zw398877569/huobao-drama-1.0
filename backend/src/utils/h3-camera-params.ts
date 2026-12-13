/**
 * ★ msg-20261213-008 —— H3 摄影参数的【统一取值域】(纯数据 · 零 import)
 *
 * 【为什么单独抽一份】(msg-20261213-008)
 *   现状: 五维映射表 (H3_SHOT_TYPE_MAP / H3_MOVEMENT_MAP / H3_ANGLE_MAP / H3_FOCAL_BY_SHOT /
 *   H3_DEPTH_BY_SHOT) 写死在 backend/src/agents/tools/storyboard-tools.ts 里, 只有 agent 路径用得到;
 *   planner/H3 路径 (整集拆解, 实际产出 ep41 32 镜的那条) 拿不到 ⇒ 无法【机械校验】运镜与字段是否一致。
 *   ★ 另有一处取值域缺口: 既有映射表覆盖不到生产库里的真实值 ——
 *     ep41 实测 movement 有『推』『跟』『缓慢推镜』:
 *       · 『跟』    → 既有表【没有】⇒ 静默退化成 static (运镜直接丢了)
 *       · 『缓慢推镜』→ 既有表【没有】(只有『推镜』) ⇒ 同样退化成 static
 *     ⇒ AC2 的机械校验若照抄既有表, 会把『退化成 static』当成合法值, 校验形同虚设。
 *
 * 【口径 (DEV 复核后定, PM 单未写根因与修法)]
 *   · 取值域 = step1/step2 模板的枚举 (固定/推/拉/摇/跟) ∪ 生产库实际值 ∪ 既有映射表的英文键;
 *   · ★ 【带前缀的写法】(『缓慢推镜』『缓慢推进』) 先按前缀归族 (缓慢/快速/轻微…), 再归到运镜族;
 *   · 归不到 ⇒ 落 static (与既有行为一致, 不猜)。
 */

/** 运镜的【速度前缀】(step1 factor-4: 快速 ×0.7 / 固定 ×1.0 / 缓慢 ×1.3) */
export const H3_MOVEMENT_SPEED_PREFIXES = ['缓慢', '快速', '轻微', '缓慢地', '轻微地'] as const

/** 景别 → 英文缩写 */
export const H3_SHOT_TYPE_MAP: Record<string, string> = {
  远景: 'WS', 全景: 'WS', WS: 'WS',
  中全景: 'MLS', MLS: 'MLS',
  中景: 'MS', MS: 'MS',
  近景: 'CU', CU: 'CU',
  特写: 'ECU', ECU: 'ECU', 大特写: 'ECU',
}

/**
 * 运镜 → 英文写法。
 * ★ 『跟』(tracking) 是 step1 枚举里的合法值, 既有表漏了 ⇒ 补上 (H3 官方写法: 'tracks' 系列)。
 */
export const H3_MOVEMENT_MAP: Record<string, string> = {
  固定: 'static', static: 'static', 静止: 'static', 定机: 'static',
  推镜: 'slow dolly in', 推: 'slow dolly in', 'dolly in': 'slow dolly in', 推进: 'slow dolly in',
  拉镜: 'dolly out', 拉: 'dolly out', 'dolly out': 'dolly out', 后拉: 'dolly out',
  左移: 'pan left', 'pan left': 'pan left', 左摇: 'pan left',
  右移: 'pan right', 'pan right': 'pan right', 右摇: 'pan right',
  手持: 'handheld', handheld: 'handheld',
  仰拍: 'tilt up', 'tilt up': 'tilt up', 上摇: 'tilt up',
  俯拍: 'tilt down', 'tilt down': 'tilt down', 下摇: 'tilt down',
  // ★ msg-20261213-008 补: step1 枚举里的『跟』(tracking) —— 既有表漏了 ⇒ 退化成 static
  跟: 'tracks', 跟拍: 'tracks', 跟随: 'tracks', tracking: 'tracks', tracks: 'tracks',
}

/** 视角 → 英文 */
export const H3_ANGLE_MAP: Record<string, string> = {
  平视: 'eye-level', 'eye-level': 'eye-level', 水平: 'eye-level',
  仰视: 'low angle', 'low angle': 'low angle',
  俯视: 'high angle', 'high angle': 'high angle',
  荷兰角: 'dutch tilt', 'dutch tilt': 'dutch tilt',
  过肩: 'over-shoulder', 'over-shoulder': 'over-shoulder',
  主观: 'POV', POV: 'POV',
}

/** 焦距 (按景别给常用默认值 —— H3 P4) */
export const H3_FOCAL_BY_SHOT: Record<string, string> = {
  WS: '24mm(广角)', MLS: '35mm(标准)',
  MS: '50mm(中焦)', CU: '85mm(肖像)', ECU: '85mm(肖像)',
}

/** 景深 (按景别给常用默认值) */
export const H3_DEPTH_BY_SHOT: Record<string, string> = {
  WS: 'deep f/8', MLS: 'standard f/4', MS: 'standard f/4',
  CU: 'shallow f/1.8', ECU: 'shallow f/1.8',
}

/**
 * 归一化 movement 取值 ⇒ 英文运镜写法。
 * ★ 处理带速度前缀的写法 (『缓慢推镜』/『快速推进』/『轻微左摇』):
 *   先剥前缀, 再查表 ⇒ 『缓慢推镜』= slow dolly in, 『缓慢跟』= tracks。
 * ★ 查不到 ⇒ 'static' (与既有行为一致: 归不到就不猜)。
 */
export function resolveMovementEn(movement: string | null | undefined): string {
  const raw = String(movement || '').trim()
  if (!raw) return 'static'
  const direct = H3_MOVEMENT_MAP[raw]
  if (direct) return direct
  for (const prefix of H3_MOVEMENT_SPEED_PREFIXES) {
    if (raw.startsWith(prefix)) {
      const rest = raw.slice(prefix.length).trim()
      const hit = H3_MOVEMENT_MAP[rest]
      if (hit) return hit
    }
  }
  return 'static'
}
