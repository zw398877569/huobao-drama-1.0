/**
 * ★ msg-20261213-009 —— 【静镜判据 (AC2) + 尾帧构图 (AC3/AC4)】的唯一口径
 *   (纯函数 · 零 import · 零 I/O · 零 DB · 零网络 · 零 token ⇒ 可离线机械断言)
 *
 * 【为什么需要它】(PM 单 msg-20261213-009; 用户实机)
 *   ① 首帧与尾帧用的是【同一段画面描述 + 同一套参考图】, 只差一句通用提示
 *      ⇒ 对『无人物无动作』的静镜, 两张图必然几乎一样; 这种镜再走首尾帧驱动
 *      = 把两张一样的图丢给模型让它编动作 (实机: 镜2 的视频里出现画笔在画画,
 *        而镜2 的首帧里根本没有笔接触人皮)。
 *   ② 有运镜的镜, 尾帧提示里既没有本镜 result, 也没有运镜终点
 *      ⇒ 尾帧不承载『镜头走到哪儿了』⇒ 构图与首帧雷同。
 *
 * 【本文件提供三件东西】
 *   ① decideStaticShot()          —— AC2 静镜判据 (三条同时满足才算静镜)
 *   ② buildTailFrameComposition() —— AC3/AC4 尾帧提示 (结果状态 + 运镜终点 + 差异句 + 缺失可查)
 *   ③ resolveCameraFamily() / CAMERA_ENDPOINT_ZH —— 运镜族与运镜终点 (中文)
 *
 * 【AC2 判据 (PM 原文: 三条【同时】满足才算静镜)】
 *   ① 无可见运动   = 本镜运镜属于『固定』类 ∧ 画面里没有【可见的变化】(文本动作线索)
 *   ② 无对白       = dialogue 为空
 *   ③ 无出镜角色 或 本镜运镜属于『固定』类
 *   ★ 不许只看『有无角色』: 镜5 (跟镜 + 有角色 + 有对白) 必须判成【非静镜】。
 *   ★ 口径落点 (PM 现象① 的原文『无人物无动作』): ① 的『可见运动』= 【画面里没有东西在动】,
 *     镜头自己的推/拉/摇不算『画面里的动作』⇒ ep41 镜2 (缓慢推镜/无人物/无动作) 判【静镜】
 *     ⇒ 它的首尾帧必然几乎一样 ⇒ 改成只给首帧 (AC1 的机制: 别给模型两张一样的图让它编动作)。
 *     而 ep41 镜21 (固定机位但笔尖在动) / 镜9 (门在开合) 靠【文本动作线索】判成非静镜 ⇒ 仍走首尾帧。
 *   ★ 字段缺了 ⇒ 判不了 ⇒ 一律按【非静镜】处理 (保守: 判不出来就不改现有行为)。
 *   ★ PM 2026-12-14 追加口径 (qa-20261214-002): movement 为 undefined / null / 空串 /
 *     【无法识别的运镜】(如 '摇') ⇒ 一律按【判不了 ⇒ 非静镜】处理, 并在 missing[] 里记 movement;
 *     认不出的运镜【不得按『固定类』参与静镜判定】(否则 movement=NULL 的镜会被误判成静镜 ⇒ 只给首帧)。
 *   ★ msg-20261214-001 (AC1~AC3): 【尾帧提示的运镜终点】与静镜判据【同源】——
 *     只有 movement 明确属于固定类才写『镜头固定不动』; 判不了 ⇒ 不写运镜终点、改写中性句
 *     (CAMERA_UNKNOWN_FALLBACK_ZH), 绝不谎称『固定机位』。
 *
 * 【与前端的关系】
 *   ⚠️ frontend/app/utils/static-shot-policy.ts 是同语义的前端副本 (前端不能 import 后端),
 *      两个文件的【正文必须逐字一致】——
 *      scripts/assert/assert-shot-frame-keyframe-composition-20261213-009.ts 会比对两边的判定结果, 防漂移。
 */

/** 运镜族 (与 backend/src/utils/video-camera-timeline.ts 的 CameraMovementFamily 同名同义) */
export type CameraFamily =
  | 'static' | 'push' | 'pull' | 'pan_left' | 'pan_right'
  | 'tilt_up' | 'tilt_down' | 'handheld' | 'tracking'

/**
 * 运镜字段 → 运镜族。
 * ★ 值域与 backend/src/utils/h3-camera-params.ts 的 H3_MOVEMENT_MAP 一致 (zh 写法逐字对齐),
 *   差别只在这里直接给【族】(本文件不关心英文写法)。
 */
const MOVEMENT_FAMILY_MAP: Record<string, CameraFamily> = {
  固定: 'static', 静止: 'static', 定机: 'static', static: 'static',
  推镜: 'push', 推: 'push', 推进: 'push', 'dolly in': 'push',
  拉镜: 'pull', 拉: 'pull', 后拉: 'pull', 'dolly out': 'pull',
  左移: 'pan_left', 左摇: 'pan_left', 'pan left': 'pan_left',
  右移: 'pan_right', 右摇: 'pan_right', 'pan right': 'pan_right',
  手持: 'handheld', handheld: 'handheld',
  仰拍: 'tilt_up', 上摇: 'tilt_up', 'tilt up': 'tilt_up',
  俯拍: 'tilt_down', 下摇: 'tilt_down', 'tilt down': 'tilt_down',
  跟: 'tracking', 跟拍: 'tracking', 跟随: 'tracking', tracking: 'tracking', tracks: 'tracking',
}

/** 运镜的【速度前缀】(同 h3-camera-params.ts: 缓慢/快速/轻微) */
const MOVEMENT_SPEED_PREFIXES = ['缓慢地', '缓慢', '快速', '轻微地', '轻微']

/**
 * ★ PM 2026-12-14 追加口径 (qa-20261214-002): 运镜字段【能不能被识别】。
 *   - undefined / null / 空串 / 纯空白      ⇒ 判不了 (known=false)
 *   - 查不到族 (不在 MOVEMENT_FAMILY_MAP 里; 带速度前缀的剥完仍查不到) ⇒ 判不了 (known=false)
 *   - 认得出来的                          ⇒ known=true, family=对应族
 *
 * ★ 为什么: resolveCameraFamily 对认不出的运镜回落 'static' (固定类) ⇒ 静镜判定里
 *   『运镜属于固定类』这一条会凭空成立 ⇒ 一个 movement 为 NULL 的镜可能被判成静镜 (只给首帧)。
 *   ⇒ 认不出来的一律按【判不了 ⇒ 非静镜】处理 (保守方向, 与『字段没给 ⇒ 判不了』一致)。
 *
 * ★ MOVEMENT_FAMILY_MAP 的词表内容不在本单范围 (扩表 = 口径变更, 交 PM 拍板):
 *   ep41 现存 '摇' 这种值查不到 ⇒ 按判不了处理 (那两镜本来就因有角色/有对白判非静镜, 结论不变)。
 */
export function resolveMovementKnown(movement: string | null | undefined): { known: boolean; family: CameraFamily } {
  const raw = String(movement ?? '').trim()
  if (!raw) return { known: false, family: 'static' }
  const direct = MOVEMENT_FAMILY_MAP[raw]
  if (direct) return { known: true, family: direct }
  for (const prefix of MOVEMENT_SPEED_PREFIXES) {
    if (raw.startsWith(prefix)) {
      const hit = MOVEMENT_FAMILY_MAP[raw.slice(prefix.length).trim()]
      if (hit) return { known: true, family: hit }
    }
  }
  return { known: false, family: 'static' }
}

/**
 * 运镜字段 → 运镜族。
 * ★ 查不到 ⇒ 'static' (与既有 resolveMovementEn 同口径: 归不到就不猜)。
 *   ★ 静镜判定请改用 resolveMovementKnown (认不出 ⇒ 判不了, 别当固定类)。
 */
export function resolveCameraFamily(movement: string | null | undefined): CameraFamily {
  return resolveMovementKnown(movement).family
}

/** 运镜族 → 运镜终点 (中文) —— AC3: 尾帧提示必须交代『镜头走到哪儿了』 */
export const CAMERA_ENDPOINT_ZH: Record<CameraFamily, string> = {
  static: '镜头固定不动, 全程保持同一机位与同一构图',
  push: '推镜在末尾停住, 停在离主体最近的那一版构图上',
  pull: '拉镜在末尾停住, 停在视野最宽的那一版构图上',
  pan_left: '镜头向左摇到行程尽头后停住, 停在左侧那一版构图上',
  pan_right: '镜头向右摇到行程尽头后停住, 停在右侧那一版构图上',
  tilt_up: '镜头上摇抬到最高角度后停住',
  tilt_down: '镜头下摇压到最低角度后停住',
  handheld: '手持的轻微晃动在末尾收住, 机位稳定下来',
  tracking: '跟镜在末尾减速停住, 与主体保持同一位置关系',
}

/**
 * ★ msg-20261214-001 (AC1): movement【判不了】时的中性兜底句 ——
 *   既不写『固定不动 / 固定机位』这类【谎称固定】的措辞, 也不冒充【运镜终点】
 *   (PM 2026-12-14 拍板: 判不了 ⇒ 不写运镜终点, 不谎称固定)。
 */
export const CAMERA_UNKNOWN_FALLBACK_ZH =
  '本镜未指定运镜（movement 为空或未登记, 判不了）—— 尾帧按本镜的结束状态来画, 与首帧保持同一空间与人物连续, 不要臆造新的机位或动作'

/**
 * ★ AC3/AC4: 尾帧与首帧的【差异句】—— 必须逐字出现在尾帧提示里 (可机械判定)。
 *   ★ 永远存在 (兜底): 即使 result/movement 缺了, 这一句也照发 (AC4: 差异句缺失不得静默通过)。
 */
export const FRAME_DIFFERENCE_SENTENCE =
  '构图必须与首帧有可见差异: 主体位置/景别/机位高度/光线方向至少有一项明显不同 —— 不许把首帧原样再画一遍'

/**
 * 画面里【看得见的动作】线索 (中英)。
 * ★ 保守口径: 命中任意一个 ⇒ 判成【有可见运动】⇒ 不是静镜 (宁可保留首尾帧, 也不要把会动的镜砍成单图)。
 * ★ 刻意【不含】的词: remain/still/wait/hang/approach/enter/arrive/appear/complete/lit/brush/画/写/闪
 *   —— 它们描述的是【静止状态】、名词(画笔/画皮女/画面)、或【别的镜/下一镜】的事
 *   (ep41 镜7『remains still as the next character approaches』、镜22『The broken brushes …』),
 *   命中它们会把真空镜误判成会动的镜。
 */
const MOTION_SIGNAL_EN_RE = new RegExp(
  '\\b(' + [
    'walk', 'walks', 'walked', 'walking',
    'run', 'runs', 'running',
    'step', 'steps', 'stepped', 'stepping',
    'move', 'moves', 'moved', 'moving',
    'turn', 'turns', 'turned', 'turning',
    'raise', 'raises', 'raised', 'raising',
    'lower', 'lowers', 'lowered', 'lowering',
    'lift', 'lifts', 'lifted',
    'drop', 'drops', 'dropped', 'dropping',
    'reach', 'reaches', 'reached',
    'swing', 'swings', 'swung', 'swinging',
    'wave', 'waves', 'waved', 'waving',
    'open', 'opens', 'opened', 'opening',
    'close', 'closes', 'closed', 'closing',
    'shut', 'shutting',
    'push', 'pushes', 'pushed', 'pushing',
    'pull', 'pulls', 'pulled', 'pulling',
    'cross', 'crosses', 'crossed', 'crossing',
    'grab', 'grabs', 'grabbed',
    'seize', 'seizes', 'seized',
    'throw', 'throws', 'threw', 'thrown',
    'catch', 'catches',
    'draw', 'draws', 'drew', 'drawn',
    'paint', 'paints', 'painted', 'painting',
    'write', 'writes', 'wrote', 'writing',
    'wipe', 'wipes', 'wiped',
    'pour', 'pours', 'poured',
    'snap', 'snaps', 'snapped',
    'seal', 'seals', 'sealed',
    'split', 'splits',
    'spread', 'spreads', 'spread',
    'extend', 'extends', 'extended', 'extending',
    'collapse', 'collapses', 'collapsed',
    'fall', 'falls', 'fell', 'falling',
    'rise', 'rises', 'rose', 'rising',
    'sink', 'sinks', 'sank', 'sinking',
    'settle', 'settles', 'settled', 'settling',
    'emerge', 'emerges', 'emerged',
    'vanish', 'vanishes', 'vanished',
    'fade', 'fades', 'faded',
    'grow', 'grows', 'grew',
    'shrink', 'shrinks', 'shrank',
 // ★ [piweb] msg-20261222-008（单3）: 打斗词 —— 实测 ep47 #6 result "slumps … stumbling backward" 一个都命不中 ⇒ 被误判静镜
 'strike', 'strikes', 'struck', 'striking', 'slam', 'slams', 'slammed', 'slamming', 'slump', 'slumps', 'slumped', 'slumping', 'stumble', 'stumbles', 'stumbled', 'stumbling', 'clash', 'clashes', 'clashed', 'clashing', 'lunge', 'lunges', 'lunged', 'lunging', 'crash', 'crashes', 'crashed', 'crashing', 'collide', 'collides', 'collided', 'colliding', 'punch', 'punches', 'punched', 'punching', 'kick', 'kicks', 'kicked', 'kicking', 'thrust', 'thrusts', 'thrusting', 'parry', 'parries', 'parried', 'dodge', 'dodges', 'dodged', 'swipe', 'swipes', 'swiped',
  ].join('|') + ')\\b',
  'gi',
)

/** 中文动作线索 (同上面的保守口径) */
const MOTION_SIGNAL_ZH = [
  '走', '跑', '站起', '起身', '坐下', '抬手', '举起', '放下', '挥', '转身', '回头', '伸手',
  '关上', '打开', '合拢', '张开', '迈步', '走近', '远离', '擦', '涂', '倒下', '落下', '落在',
  '坠', '升起', '塌', '裂开', '伸长', '缩回', '熄灭', '点燃', '抓住', '递出', '接住', '抛',
  '掷', '扑', '跪', '蹲', '弯腰', '点头', '摇头', '挪动', '按住', '提起', '抖展', '拉出',
  // ★ [piweb] msg-20261222-002: 打斗/武侠 动作词 —— 实测 drama40/ep47 镜#9「两刀猛烈撞击、火星迸闪」
  //   被判成静镜(线索为空) ⇒ 只给首帧单图参考 ⇒ 打斗动作做不出来、镜头之间接不上。
  '劈', '砍', '斩', '刺', '戳', '抡', '挥刀', '出刀', '收刀', '拔刀', '横刀', '架刀', '挡', '格挡',
  '冲上', '猛冲', '冲刺', '扑上', '撞', '撞击', '撞上', '踢', '踹', '跃', '跳', '翻', '滚',
  // ★ 不加『晃/摇晃/抖/震』这类【环境氛围】词 —— 实测会把「灯光轻微摇晃」的空镜判成动作镜
  '脱手', '弹跳', '迸', '交错', '交锋', '交手', '相撞',
  '逼近', '后退', '连退', '袭', '攻', '守', '逼近',
  // ★ [piweb] msg-20261222-012: 施力/位移类（实测 ep48 #6「顺着刀背往外推 + 连退 + 撞上土墙」只命中 1 个线索 ⇒ 多 beat 兜底漏报）
 '推开', '推出', '推得', '推着', '逼退', '后退', '连退', '踉跄', '甩开', '劈开', '抡起', '撞开', '撞退',
]

/**
 * 文本里的【可见动作线索】(纯字符串匹配, 零 token)。
 * @param texts 参与判定的文本 (一般给 result / action / description)
 * @returns 命中的线索词 (去重) —— 空数组 = 没看出画面里有东西在动
 */
export function detectMotionSignals(texts: Array<string | null | undefined>): string[] {
  const hits: string[] = []
  for (const t of texts) {
    const s = String(t || '')
    if (!s) continue
    const en = s.match(MOTION_SIGNAL_EN_RE)
    if (en) {
      // ★ qa-20261214-002: 带 g 标志的 String.match 返回的是【命中字符串数组】(不是 match 对象)
      //   ⇒ 元素本身就是完整命中词; 按 match 对象取 m[0] 会只剩首字母 ('reaches' → 'r')。
      //   ★ 只修【回显】: 命中与否、命中集合、判定口径一律不变 (命中集合本来就在, 只是没回显全)。
      for (const w of en) {
        if (!hits.includes(w)) hits.push(w)
      }
    }
    for (const zh of MOTION_SIGNAL_ZH) {
      if (s.includes(zh) && !hits.includes(zh)) hits.push(zh)
    }
  }
  return hits
}

/** 判静镜要用的字段 (全部现成: storyboards 的 movement/dialogue/result/action/description + 角色关联表) */
export interface StaticShotInput {
  /** 本镜运镜 (movement 字段) —— undefined = 字段没给 ⇒ 判不了 */
  movement?: string | null
  /**
   * ★ [piweb] msg-20261222-003 (P4): 戏剧功能 (storyboards.dramatic_function) ——
   *   『高潮 / 揭露』是动作/爆点镜, 即使运镜固定、台词为空, 也【禁止判静镜】
   *   （静镜会被降级成"只给首帧", 模型只能自由发挥动作 ⇒ 与分镜内容不符、与尾帧不符）
   */
  dramaticFunction?: string | null
  /** 本镜台词 (dialogue 字段) —— undefined = 字段没给 ⇒ 判不了 */
  dialogue?: string | null
  /** 本镜出镜角色 id (storyboard_characters 关联表) */
  characterIds?: number[] | null
  /** 本镜末尾结果状态 (result 字段) */
  result?: string | null
  /** 本镜动作 (action 字段) */
  action?: string | null
  /** 本镜画面描述 (description 字段) */
  description?: string | null
}

/** 静镜判定的结果 (每一条都可查 —— AC4 的『可机械判定』靠它) */
export interface StaticShotDecision {
  /** 最终结论: true = 静镜 (⇒ 不许走首尾帧驱动) */
  isStatic: boolean
  /** 本镜运镜族 */
  cameraFamily: CameraFamily
  /** 运镜是不是『固定』类 */
  lockedCamera: boolean
  /** ① 无可见运动 */
  noVisibleMotion: boolean
  /** ② 无对白 */
  noDialogue: boolean
  /** ③ 无出镜角色 或 本镜运镜属于『固定』类 */
  noCharacterOrLockedCamera: boolean
  /** 命中的动作线索词 (机械可查) */
  motionSignals: string[]
  /** 判不了的字段 (字段没给 ⇒ 不能下结论) */
  missing: string[]
  /** 人类可读的理由 (给日志/告警看) */
  reasons: string[]
}

/**
 * ★ AC2: 本镜是不是【静镜】(三条同时满足才算)。
 *
 *   ① 无可见运动 = 运镜属于固定类 ∧ 没有【可见的变化】线索
 *   ② 无对白     = dialogue 为空
 *   ③ 无出镜角色 或 本镜运镜属于『固定』类
 *
 * ★ 判不出来 (movement/dialogue 字段没给) ⇒ 一律判【非静镜】(保持改动前的行为, 零回归)。
 */
/**
 * ★ [piweb] msg-20261222-003 (P4): 爆点类戏剧功能 —— 这类镜永远按"非静镜"处理。
 *   判据只用现成字段, 不看运镜/台词（它们是"结果"不是"原因"）。
 */
export const BURST_DRAMATIC_FUNCTIONS = ['高潮', '揭露'] as const
export function isBurstDramaticFunction(fn?: string | null): boolean {
  const v = String(fn ?? '').trim()
  return (BURST_DRAMATIC_FUNCTIONS as readonly string[]).includes(v)
}

export function decideStaticShot(input: StaticShotInput): StaticShotDecision {
  // ★ PM 2026-12-14 追加口径 (qa-20261214-002): movement 为 undefined / null / 空串 /
  //   无法识别的运镜 ⇒ 一律【判不了 ⇒ 按非静镜处理】, 且不得按『固定类』参与静镜判定。
  const movementResolved = resolveMovementKnown(input.movement)
  const movementKnown = movementResolved.known
  const dialogueKnown = input.dialogue !== undefined
  const cameraFamily = movementResolved.family
  //   ★ 认不出的运镜不算『固定类』 (lockedCamera 只在认得出来时才有意义)
  const lockedCamera = movementKnown && cameraFamily === 'static'
  const hasCharacter = (input.characterIds?.length ?? 0) > 0
  const motionSignals = detectMotionSignals([input.result, input.action, input.description])
  const noCharacterOrLockedCamera = !hasCharacter || lockedCamera
  const noVisibleMotion = noCharacterOrLockedCamera && motionSignals.length === 0
  const noDialogue = dialogueKnown && !String(input.dialogue ?? '').trim()
  const missing: string[] = []
  if (!movementKnown) missing.push('movement')
  if (!dialogueKnown) missing.push('dialogue')
  // ★ [piweb] msg-20261222-003 (P4): 高潮/揭露镜强制按"非静镜"处理（防御: 词表将来漏词也不会退化）
  const dramaticForceAnimated = isBurstDramaticFunction(input.dramaticFunction)
  const isStatic = !dramaticForceAnimated
    && movementKnown && dialogueKnown && noVisibleMotion && noDialogue && noCharacterOrLockedCamera
  const reasons: string[] = []
  reasons.push(movementKnown
    ? `运镜=${String(input.movement ?? '')} ⇒ 族=${cameraFamily}${lockedCamera ? '(固定类)' : ''}`
    : `运镜=${input.movement === undefined ? '(没给)' : JSON.stringify(input.movement)} ⇒ 判不了 (null/空串/无法识别的运镜 ⇒ 按非静镜处理, 不按固定类参与判定)`)
  reasons.push(`① 无可见运动=${noVisibleMotion}${motionSignals.length ? ` (动作线索: ${motionSignals.join('、')})` : ''}`)
  reasons.push(`② 无对白=${noDialogue}`)
  reasons.push(`③ 无出镜角色或固定类=${noCharacterOrLockedCamera} (出镜角色 ${input.characterIds?.length ?? 0} 个)`)
  if (dramaticForceAnimated) reasons.push(`戏剧功能=${String(input.dramaticFunction)} ⇒ 爆点镜, 强制非静镜 (msg-20261222-003)`)
  if (missing.length) reasons.push(`判不了: ${missing.join('、')} ⇒ 按非静镜处理`)
  return {
    isStatic,
    cameraFamily,
    lockedCamera,
    noVisibleMotion,
    noDialogue,
    noCharacterOrLockedCamera,
    motionSignals,
    missing,
    reasons,
  }
}

/** 尾帧提示的输入 (全部现成字段) */
export interface TailFrameCompositionInput {
  /** 本镜运镜 (movement 字段) —— undefined = 字段没给 */
  movement?: string | null
  /** 本镜末尾结果状态 (result 字段) */
  result?: string | null
  /** 本镜动作 (action 字段) */
  action?: string | null
  /** 本镜画面描述 (description 字段) */
  description?: string | null
}

/** 尾帧提示的组装结果 (AC3/AC4) */
export interface TailFrameComposition {
  /** 尾帧提示的各段 (按顺序) */
  sections: string[]
  /** 拼好的尾帧提示 (可直接放进 prompt) */
  hint: string
  /** 本镜运镜族 */
  cameraFamily: CameraFamily
  /** 运镜终点 (中文) —— ★ movement 判不了时为空串 (不写运镜终点, 也不谎称固定) */
  endpoint: string
  /** 有没有带上本镜 result */
  hasResult: boolean
  /** 有没有带上【运镜终点】—— movement 判不了时为 false (改写中性句 CAMERA_UNKNOWN_FALLBACK_ZH) */
  hasEndpoint: boolean
  /** 差异句在不在 (必须恒为 true —— AC4: 差异句缺失不得静默通过) */
  hasDifferenceSentence: boolean
  /** 缺的东西 (result/movement) —— 调用方要告警, 不许静默 */
  missing: string[]
}

/**
 * ★ AC3/AC4: 组装【尾帧提示】。
 *
 *   尾帧提示 = 通用提示 + 本镜 result + 运镜终点 + 【与首帧的可见差异句】
 *   ★ 差异句永远存在 (兜底); result/movement 缺了要记进 missing (调用方告警)。
 */
export function buildTailFrameComposition(input: TailFrameCompositionInput): TailFrameComposition {
  // ★ msg-20261214-001 (AC3): 尾帧提示的『判不了』判定与静镜判据【同源】——
  //   同一份 resolveMovementKnown, 不再各写一套。
  //   ★ 旧写法的问题: movement !== undefined ⇒ null 被当成『给了』; 且空值/未登记运镜回落 static
  //     ⇒ 尾帧提示会写『镜头固定不动』—— 而本镜其实【没给运镜】(与静镜判据口径相反)。
  const movementResolved = resolveMovementKnown(input.movement)
  const movementKnown = movementResolved.known
  const cameraFamily = movementResolved.family
  const result = String(input.result || '').trim()
  const hasResult = result.length > 0
  // ★ AC1/AC2: 只有 movement【明确属于固定类】才写固定机位终点; 判不了 ⇒ 不写运镜终点, 也不谎称固定。
  const endpoint = movementKnown ? CAMERA_ENDPOINT_ZH[cameraFamily] : ''
  const sections = [
    '生成这个镜头的结束关键帧，突出动作结束、情绪落点或结果状态',
    hasResult
      ? `本镜结束状态（result）: ${result}`
      : '本镜结束状态（result）: 库里没有 result 字段 —— 按画面描述推断本镜最后那一刻的画面状态',
    movementKnown ? `运镜终点: ${endpoint}` : CAMERA_UNKNOWN_FALLBACK_ZH,
    FRAME_DIFFERENCE_SENTENCE,
  ]
  const missing: string[] = []
  if (!hasResult) missing.push('result')
  if (!movementKnown) missing.push('movement')
  return {
    sections,
    hint: sections.join('；'),
    cameraFamily,
    endpoint,
    hasResult,
    hasEndpoint: movementKnown,
    hasDifferenceSentence: true,
    missing,
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * ★ msg-20261224-001: 「一镜一个 beat」的【可判定落地机制】· 纯函数层
 *
 * 【为什么要有】
 *   high 档场次（高潮/反转/情感爆发）按口径一镜只演一个 beat：『过程』与『结果』分镜承载。
 *   该口径原先只写在 step2 提示词里 ⇒ 模型不遵守时没有任何机制兜底
 *   （实测 ep48 第 5 镜的 description 同时写了『两刀相撞迸出火星』与『被推得后退两步…刀脱手』）。
 *   ⇒ 这里给一个【代码层可判定】的拆法：命中既有『多 beat 判定』的镜，
 *     按【句边界】把 description 拆成『过程镜 + 结果镜』两镜（不新增 LLM 调用）。
 *
 * 【复用既有口径 · 不新建第二套词表】
 *   · 「是不是多 beat」由调用方用既有 isLikelyMultiBeatShot()（services/shot-duration-rules.ts）判
 *     —— 本模块只负责【怎么拆】，不自己定义阈值。
 *   · 「拆点两侧各自有没有可见动作」用本模块既有的 detectMotionSignals()（中英双词表）判。
 *   ★ 本模块不 import services/（避免 utils → services 的反向依赖）。
 * ══════════════════════════════════════════════════════════════════════ */

export type BeatDensityTier = 'low' | 'medium' | 'high'

export interface BeatSplitInput {
  /** 本镜 description（中文画面描述）—— 拆分的唯一文本来源 */
  description: string
  /** 本镜 action（LLM 原样产出，拆镜时【两半都保留】，不翻译不改写） */
  action?: string | null
  /** 本镜 result（镜末结果态）—— 归结果镜 */
  result?: string | null
  /** 本镜 start_state（起势态）—— 归过程镜 */
  startState?: string | null
  /** 原时长（拆镜后由结算层重新算，这里只做记录） */
  durationSeconds?: number | null
}

export interface BeatSplitHalf {
  description: string
  action: string
  result: string
  startState: string
  /** 该半段自己命中的动作线索（既有词表） */
  signals: string[]
}

export interface BeatSplitResult {
  split: boolean
  reason: 'split-ok' | 'empty-description' | 'single-sentence' | 'no-clean-split-point'
  /** 拆出来的两半（split=false 时为 null） */
  halves: [BeatSplitHalf, BeatSplitHalf] | null
  /** 原镜命中的动作线索（既有词表）—— 供 flow-log 记录 */
  signals: string[]
  /** 拆点落在第几句之后（1-based） */
  splitSentence?: number
}

/** 句末标点（中文优先，兼容英文）—— 拆点只能落在句边界 */
const BEAT_SENTENCE_SPLIT = /(?<=[。！？!?；;])/u

export function splitMultiBeatShot(input: BeatSplitInput): BeatSplitResult {
  const description = String(input?.description || '').trim()
  const signals = detectMotionSignals([input?.action, description, input?.result])
  if (!description) return { split: false, reason: 'empty-description', halves: null, signals }

  const sentences = description.split(BEAT_SENTENCE_SPLIT).map((s) => s.trim()).filter(Boolean)
  if (sentences.length < 2) {
    return { split: false, reason: 'single-sentence', halves: null, signals }
  }

  // 拆点 = 第一处【两侧各自都还有可见动作】的句边界（否则拆出来的某一半是静止描述 ⇒ 白拆）
  for (let i = 1; i < sentences.length; i++) {
    const partA = sentences.slice(0, i).join('')
    const partB = sentences.slice(i).join('')
    if (!partA.trim() || !partB.trim()) continue
    const sigA = detectMotionSignals([partA])
    const sigB = detectMotionSignals([partB])
    if (!sigA.length || !sigB.length) continue
    // 过程镜: 原 start_state + 原 action, result 留空（它还没到结果）
    // 结果镜: 原 result + 原 action, start_state 取过程镜末句（机械取, 就是那一刻的画面状态）
    const boundaryState = sentences[i - 1]!.trim()
    const first: BeatSplitHalf = {
      description: partA,
      action: String(input?.action || ''),
      result: '',
      startState: String(input?.startState || ''),
      signals: sigA,
    }
    const second: BeatSplitHalf = {
      description: partB,
      action: String(input?.action || ''),
      result: String(input?.result || ''),
      startState: boundaryState.length <= 60 ? boundaryState : '',
      signals: sigB,
    }
    return { split: true, reason: 'split-ok', halves: [first, second], signals, splitSentence: i }
  }
  return { split: false, reason: 'no-clean-split-point', halves: null, signals }
}
