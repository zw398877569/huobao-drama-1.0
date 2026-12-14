/**
 * ★ msg-20261213-008 —— 分镜【分段式运镜时间轴】的机械生成与校验 (纯函数 · 零 import)
 *
 * 【为什么需要】(PM 单 msg-20261213-008; 用户实机对比)
 *   ① 单镜重新生成 (agent 路径 storyboard-tools.ts) 的 video_prompt 带【分段式运镜】
 *      (每段自带运镜状态 + 交代运镜终点) ⇒ 视频效果更好;
 *   ② 而整集拆解产出的绝大多数分镜, 运镜只是一句从句修饰
 *      (如『the camera slowly pushes toward a worn hide…』) ⇒ 没有时间轴分段、没有运镜终点
 *      ⇒ 运镜效果丢失、被模型自行发挥。
 *   ③ 现状整集产物里 `<n>` 时间戳分段与 `<location>` 标记【普遍缺失】(ep41 32 镜全缺)。
 *
 * 【根因 (DEV 复核后定 —— PM 单未写根因与修法)]
 *   两条路径产出 prompt 的机制不同:
 *     · agent 路径 = 代码层拼装 (duration → 每 3 秒一段 `<n>0-3s</n>`, 五维全从字段映射) ⇒ 天然一致;
 *     · planner/H3 路径 = LLM 自由文本 (detailed_description) ⇒ 运镜只是从句、无分段、字段与文本可能打架
 *       (实测 ep41 镜18: movement=推 却写 'The camera looks upward')。
 *   ⇒ 治本 = 把【分段 + 五维 + 标记】做成【代码层可机械校验的产物】, 而不是指望 LLM 每次写对。
 *
 * 【口径 (DEV 复核后定, 与现行 skill 对齐 —— backend/src/agents/index.ts「七、image_prompt / video_prompt 写作规范」)]
 *   · 分段: 每段 3 秒, 连续不间断, 总时长对齐本镜 duration;
 *   · 标签: `<n>起-止秒s</n>` 【闭合】。
 *     ★ 出处 (PM 2026-12-13 拍板⑥ 确认, 不是新定义):
 *       - backend/src/agents/index.ts:596 storyboard_breaker instructions 原文:
 *         『时间戳分段:每段用 <n>起秒-止秒s</n> 闭合,例如 <n>0-3s</n><n>3-6s</n>』;
 *       - backend/src/prompt-templates/minimax-h3.ts (AC5 标记齐全: 闭合形式的时间轴分段 <n>0-3s</n> + <location>)。
 *     ★ 与 general 的台词时间轴 `<n>起-止秒：内容` (不闭合) 【不是一回事】—— 那条是
 *       dialogue-timeline.ts 的项目规范, 只用于后端注入的台词时间轴, 不用于动作分段;
 *   · 每段自带: 该段的运镜状态 (类型 + 幅度 + 速度) + 该段的画面变化 + 运镜终点;
 *   · 运镜以本镜 movement 字段为准 (不许文本里写与字段不符的运镜);
 *   · 五维: 景别 / 焦距 / 运镜 / 景深 / 视角 —— 景别/焦距/景深/视角来自字段映射, 运镜来自 movement;
 *   · 标记: `<location>地点</location>` (场景标记必带)。
 */
import {
  H3_ANGLE_MAP,
  H3_DEPTH_BY_SHOT,
  H3_FOCAL_BY_SHOT,
  H3_SHOT_TYPE_MAP,
  resolveMovementEn,
} from './h3-camera-params.js'

export type CameraMovementFamily = 'static' | 'push' | 'pull' | 'pan_left' | 'pan_right' | 'tilt_up' | 'tilt_down' | 'handheld' | 'tracking'

/** 段长 (秒) —— 与现行 skill 一致: 3 秒/段 */
export const CAMERA_TIMELINE_SEGMENT_SEC = 3

/**
 * movement 字段 → 运镜族 (校验用)。
 * ★ 与 H3_MOVEMENT_MAP 同源 (同一份映射表), 不另写一份关键词表。
 */
export function resolveMovementFamily(movement: string | null | undefined): CameraMovementFamily {
  const en = resolveMovementEn(movement)
  if (en === 'static') return 'static'
  if (en === 'slow dolly in') return 'push'
  if (en === 'dolly out') return 'pull'
  if (en === 'pan left') return 'pan_left'
  if (en === 'pan right') return 'pan_right'
  if (en === 'tilt up') return 'tilt_up'
  if (en === 'tilt down') return 'tilt_down'
  if (en === 'handheld') return 'handheld'
  if (en === 'tracks') return 'tracking'
  return 'static'
}

/** 运镜族 → 该族的合法运镜词 (英文) —— 校验用: 文本里出现别的族的词 ⇒ 不一致 */
const MOVEMENT_FAMILY_WORDS: Record<CameraMovementFamily, string[]> = {
  //   ★ 不含 'fixed' —— 景深的 'standard f/4' 里也含 'fixed' 子串, 会造成误报 (实测踩过)。
  //     'static' / 'locked off' / 'stationary' 三个词足够判『机位不动』。
  static: ['static', 'locked off', 'stationary', 'no camera movement'],
  push: ['pushes in', 'push in', 'pushing in', 'dolly in', 'dollies in', 'moves closer', 'pushes toward', 'pushes forward', 'closing in'],
  pull: ['pulls out', 'pull out', 'pulling back', 'dolly out', 'dollies out', 'moves back', 'pulls away', 'retreats'],
  pan_left: ['pans left', 'panning left', 'trucks left', 'tracks left', 'swings left'],
  pan_right: ['pans right', 'panning right', 'trucks right', 'tracks right', 'swings right'],
  tilt_up: ['tilts up', 'tilting up', 'tilt up', 'tilts upward', 'looks upward', 'looks up', 'rises upward', 'cranes up'],
  tilt_down: ['tilts down', 'tilting down', 'tilt down', 'tilts downward', 'looks downward', 'looks down', 'cranes down'],
  handheld: ['handheld', 'hand-held', 'shaky', 'wobbling', 'slight shake'],
  tracking: ['tracks', 'tracking', 'follows the movement', 'follows her', 'follows him', 'follows the subject'],
}

/**
 * 文本里出现的运镜词 (所有族) —— 用于判【文本写的运镜】与【字段的运镜】是否一致。
 */
export function detectMovementWords(text: string | null | undefined): Array<{ family: CameraMovementFamily; word: string }> {
  const s = String(text || '').toLowerCase()
  const found: Array<{ family: CameraMovementFamily; word: string }> = []
  for (const [family, words] of Object.entries(MOVEMENT_FAMILY_WORDS) as Array<[CameraMovementFamily, string[]]>) {
    for (const w of words) {
      if (s.includes(w)) found.push({ family, word: w })
    }
  }
  return found
}

/** 该运镜族在英文里的规范写法 */
export function movementEnOf(family: CameraMovementFamily): string {
  switch (family) {
    case 'push': return 'slow dolly in'
    case 'pull': return 'dolly out'
    case 'pan_left': return 'pan left'
    case 'pan_right': return 'pan right'
    case 'tilt_up': return 'tilt up'
    case 'tilt_down': return 'tilt down'
    case 'handheld': return 'handheld'
    case 'tracking': return 'tracks'
    default: return 'static'
  }
}

/** 运镜族 → 运镜终点的自然英文描述 (交代运镜终点, AC1) */
const MOVEMENT_ENDPOINT_EN: Record<CameraMovementFamily, string> = {
  static: 'the camera holds its locked framing and settles.',
  push: 'the push decelerates and comes to rest on the final composition.',
  pull: 'the pull decelerates and settles at the wider framing.',
  pan_left: 'the pan decelerates and settles at the end of its sweep.',
  pan_right: 'the pan decelerates and settles at the end of its sweep.',
  tilt_up: 'the tilt decelerates and settles at its raised angle.',
  tilt_down: 'the tilt decelerates and settles at its lowered angle.',
  handheld: 'the handheld drift eases and settles.',
  tracking: 'the tracking shot decelerates and settles with the subject.',
}

export interface CameraTimelineSegment {
  index: number
  startSec: number
  endSec: number
  /** 闭合标签, 形如 `<n>0-3s</n>` */
  tag: string
  /** 该段的运镜状态 (英文) */
  movementEn: string
  /** 该段五维中的运镜维度 */
  cameraLine: string
  /** 运镜终点 (英文) */
  endpointEn: string
}

export interface CameraTimelineOptions {
  durationSec: number
  movement?: string | null
  angle?: string | null
  shotType?: string | null
  location?: string | null
  time?: string | null
}

/**
 * 按本镜字段生成【分段式运镜时间轴】(纯计算, 不含画面内容)。
 * ★ 段数 = ceil(duration / 3), 最后一段不足 3 秒时按实际时长收口。
 */
export function buildCameraTimeline(opts: CameraTimelineOptions): {
  segments: CameraTimelineSegment[]
  locationMarker: string | null
  cameraLine: string
} {
  const duration = Math.max(1, Math.round(Number(opts.durationSec || 0) || 0))
  const family = resolveMovementFamily(opts.movement)
  const movementEn = movementEnOf(family)
  const shotTypeEn = H3_SHOT_TYPE_MAP[String(opts.shotType || '').trim()] || 'MS'
  const angleEn = H3_ANGLE_MAP[String(opts.angle || '').trim()] || 'eye-level'
  const focal = H3_FOCAL_BY_SHOT[shotTypeEn] || '50mm(中焦)'
  const depth = H3_DEPTH_BY_SHOT[shotTypeEn] || 'standard f/4'
  const cameraLine = `${shotTypeEn} ${focal}, ${angleEn}, ${movementEn}, ${depth}`
  const count = Math.ceil(duration / CAMERA_TIMELINE_SEGMENT_SEC)
  const segments: CameraTimelineSegment[] = []
  for (let i = 0; i < count; i++) {
    const start = i * CAMERA_TIMELINE_SEGMENT_SEC
    const end = Math.min((i + 1) * CAMERA_TIMELINE_SEGMENT_SEC, duration)
    segments.push({
      index: i,
      startSec: start,
      endSec: end,
      tag: `<n>${start}-${end}s</n>`,
      movementEn,
      cameraLine,
      endpointEn: MOVEMENT_ENDPOINT_EN[family],
    })
  }
  const location = String(opts.location || '').trim()
  return {
    segments,
    locationMarker: location ? `<location>${location}</location>` : null,
    cameraLine,
  }
}

// ── AC2: 运镜一致性 (prompt 里的运镜 ↔ movement 字段) ────────────────────────

export interface CameraConsistencyIssue {
  kind: 'movement-mismatch' | 'no-movement-word' | 'missing-timeline' | 'unclosed-timeline-tag' | 'missing-location'
  detail: string
}

export interface CameraValidationResult {
  ok: boolean
  issues: CameraConsistencyIssue[]
  /** 检出的时间轴分段数 */
  segmentCount: number
}

/** 闭合时间轴标签 `<n>0-3s</n>` */
const CLOSED_TAG_RE = /<n>\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*s\s*<\/n>/g
/** 不闭合的 `<n>0-3秒：内容` (general 台词时间轴的规范) —— 出现即判不合规 */
const UNCLOSED_TAG_RE = /<n>\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*秒/g

/**
 * 机械判定一段 video_prompt 是否满足:
 *   AC1 分段式运镜 (时间轴分段存在 + 标签闭合)
 *   AC2 运镜与 movement 字段一致
 *   AC5 `<location>` 标记存在
 */
export function validateCameraTimeline(opts: {
  prompt: string | null | undefined
  movement?: string | null
  durationSec?: number | null
  requireLocation?: boolean
}): CameraValidationResult {
  const prompt = String(opts.prompt || '')
  const issues: CameraConsistencyIssue[] = []
  const closed = prompt.match(CLOSED_TAG_RE) || []
  if (UNCLOSED_TAG_RE.test(prompt)) {
    issues.push({ kind: 'unclosed-timeline-tag', detail: '出现不闭合的 <n>起-止秒：…</n> 形式 (本镜要求闭合的 <n>0-3s</n>)' })
  }
  if (!closed.length) {
    issues.push({ kind: 'missing-timeline', detail: '没有闭合形式的时间轴分段 <n>起-止秒s</n>' })
  }
  if (opts.requireLocation !== false && !/<location>[\s\S]*?<\/location>/.test(prompt)) {
    issues.push({ kind: 'missing-location', detail: '缺少 <location>地点</location> 场景标记' })
  }
  const family = resolveMovementFamily(opts.movement)
  const words = detectMovementWords(prompt)
  if (!words.length) {
    issues.push({ kind: 'no-movement-word', detail: `prompt 里没有任何运镜描述 (字段 movement=${opts.movement || '(空)'})` })
  } else {
    const foreign = words.filter((w) => w.family !== family)
    if (foreign.length) {
      issues.push({
        kind: 'movement-mismatch',
        detail: `字段 movement=${opts.movement || '(空)'} (${family}) 与文本里的运镜不一致: ${foreign.map((w) => w.word).join(', ')}`,
      })
    }
  }
  return { ok: issues.length === 0, issues, segmentCount: closed.length }
}

// ── AC3: 措辞禁令 ────────────────────────────────────────────────────────────

/**
 * 把【遮挡关系放大】的措辞 —— 用户实机踩过: 『离开墙根后跟上去』把"王生从墙根探身"
 * 写成了"他先离开墙根再跟上去" ⇒ 画面里凭空多一段位移, 动作不成立。
 */
export const OCCLUSION_AMPLIFY_PATTERNS: RegExp[] = [
  /离开(?:遮挡物|墙根|墙角|门后|树后|阴影|暗处|掩体)[^。；;]{0,12}(?:后|之后)?(?:再|才|便)?(?:跟|追|上前|靠近|走向|跟上)/,
  /(?:走|绕|退|移)(?:出|开)(?:遮挡物|墙根|墙角|门后|树后|阴影|暗处|掩体)[^。；;]{0,12}(?:后|之后)?(?:跟|追|上前|靠近|走向|跟上)/,
  /leaves? (?:the |its )?(?:cover|shadow|wall corner|behind the[^.]*?)(?=[^.]{0,20}(?:follow|pursue|approach|close in))/i,
  /(?:steps?|moves?|walks?) (?:out from|away from) (?:cover|the shadow|concealment)[^.]{0,20}(?:follow|pursue|approach)/i,
]

/**
 * 【强制持续动作】的音效措辞 —— 实测会让音驱动工作流把一句话念成持续动作音效
 * (msg-20261203-004 要求环境音"贯穿整个镜头持续存在", 但那是给【环境音】用的;
 *  这里是禁【音效/动作】被写成强制持续)。
 */
export const FORCED_CONTINUOUS_PATTERNS: RegExp[] = [
  /continue(?:s|d)? throughout the shot/i,
  /throughout the entire shot/i,
  /持续贯穿全镜/,
  /全程持续(?:播放|出现|响起|发声)/,
]

export interface PhrasingViolation {
  kind: 'occlusion-amplify' | 'forced-continuous'
  phrase: string
}

/**
 * ★ msg-20261214-004 (AC2): 段头表 —— 用来按【段落类型】判定措辞禁令的适用范围。
 *   · 音效段（overall_soundscape / 整体音效 / 音效 / 环境音 / 声音）⇒ 其中的
 *     『continue throughout the shot』是【合法的环境音贯穿全镜】描述 ⇒ 豁免持续性措辞判定;
 *   · 其余段（subject_definitions / detailed_description / non_diegetic_music / 画面描述 …）
 *     ⇒ 【人物动作描述】里的持续性措辞仍然判红。
 *   ★ 没识别出任何段头（中文 general 模板的整段式提示词）⇒ 整段按【非音效段】处理 ⇒ 判定不放松。
 */
const SOUND_SECTION_HEADER_RE = /^\s*(?:overall_soundscape|整体音效|音效|环境音|声音)\s*[:：]/i
const OTHER_SECTION_HEADER_RE = /^\s*(?:subject_definitions|detailed_description|non_diegetic_music|整体描述|画面描述|动作|action)\s*[:：]/i

/**
 * ★ AC2: 取出【非音效段】的文本（音效段豁免持续性措辞判定）。
 *   ★ 段头行本身不参与判定；音效段内的所有行都被排除。
 */
export function extractNonSoundSections(text: string | null | undefined): string {
  const lines = String(text || '').split('\n')
  let inSound = false
  const kept: string[] = []
  for (const line of lines) {
    if (SOUND_SECTION_HEADER_RE.test(line)) { inSound = true; continue }
    if (OTHER_SECTION_HEADER_RE.test(line)) { inSound = false; kept.push(line); continue }
    if (!inSound) kept.push(line)
  }
  return kept.join('\n')
}

/**
 * 扫出 AC3 的两类违禁措辞。
 * ★ msg-20261214-004 (AC2): 【持续性措辞】只查非音效段（音效段豁免）;
 *   【遮挡放大措辞】仍然全文判（与段落无关）。
 */
export function scanForbiddenPhrasing(text: string | null | undefined): PhrasingViolation[] {
  const s = String(text || '')
  const out: PhrasingViolation[] = []
  for (const re of OCCLUSION_AMPLIFY_PATTERNS) {
    const m = s.match(re)
    if (m) out.push({ kind: 'occlusion-amplify', phrase: m[0] })
  }
  const nonSound = extractNonSoundSections(s)
  for (const re of FORCED_CONTINUOUS_PATTERNS) {
    const m = nonSound.match(re)
    if (m) out.push({ kind: 'forced-continuous', phrase: m[0] })
  }
  return out
}

/**
 * ★ msg-20261214-004 (AC1): 本镜地点 —— 优先本镜 location, 空则兜底【本镜所在场景】的 location。
 *   ★ 为什么: ep42 实测 32/32 镜的 location 字段为空 ⇒ <location> 标记 0/32 ⇒ H3 拿不到地点;
 *     agent 落库路径本来就有这个兜底 (storyboard-tools.ts), planner 路径补齐同一口径。
 */
export function resolveShotLocation(
  shotLocation: string | null | undefined,
  sceneLocation: string | null | undefined,
): string {
  return String(shotLocation || '').trim() || String(sceneLocation || '').trim()
}

/**
 * 静物镜 (画面里只有道具/物品, 没有人物) ⇒ 须写明【道具不与主体接触】。
 * ★ 判定: 本镜 character_ids 为空 (画面里没人) + 描述/提示词里出现道具。
 */
export function requiresPropNonContact(opts: {
  characterIds?: number[] | null
  prompt?: string | null | undefined
  props?: string[] | null
}): boolean {
  const ids = opts.characterIds || []
  if (ids.length > 0) return false
  const text = String(opts.prompt || '')
  if (!text.trim()) return false
  const props = (opts.props || []).filter(Boolean)
  if (props.length) return true
  // 没有 props 表时, 用道具性词汇兜底判定 (静物镜常见描述)
  return /(?:静物|道具|桌上的|地上的|案上的|摊开的人皮|皮面)/.test(text)
}

/** 道具不接触主体的写法 (中英各一) —— 供 prompt 层参考 */
export const PROP_NON_CONTACT_PHRASES = [
  'the prop rests untouched and does not touch the subject',
  '道具静置原处, 不与主体接触',
]

// ── 渲染: 把时间轴渲染成【可注入 prompt 的文本块】 ──────────────────────────

export interface RenderCameraTimelineOptions extends CameraTimelineOptions {
  /** 每段要写的画面内容 (按段序给; 少了就只写运镜状态) */
  segmentContents?: string[]
  /** 结尾的运镜终点句 (默认按 movement 生成) */
  includeEndpoint?: boolean
}

/**
 * 渲染【分段式运镜】文本块 (中文描述段用)。
 *
 * ★ 形态 (对齐现行 skill 与 agent 路径 storyboard-tools.ts):
 *   `<n>0-3s</n><location>地点</location>，MS 50mm(中焦)，eye-level，slow dolly in，standard f/4。`
 *   `<n>3-6s</n>该段画面内容……`
 *   `……推镜停住不动。`
 *   —— 每段自带【该段运镜状态】+【该段画面变化】, 末段交代【运镜终点】。
 */
export function renderCameraTimeline(opts: RenderCameraTimelineOptions): string {
  const { segments, locationMarker, cameraLine } = buildCameraTimeline(opts)
  const parts: string[] = []
  segments.forEach((seg, i) => {
    const head = i === 0 && locationMarker ? `${seg.tag}${locationMarker}，${cameraLine}。` : `${seg.tag}${cameraLine}。`
    const content = (opts.segmentContents || [])[i]
    parts.push(content ? `${head}${content}` : head)
  })
  if (opts.includeEndpoint !== false) {
    const last = segments[segments.length - 1]
    if (last) parts.push(`${last.endpointEn}`)
  }
  return parts.join('')
}

/**
 * 把 LLM 写的【一段描述文本】按段数切分, 供 renderCameraTimeline 逐段使用。
 * ★ 纯机械切分 (按句号/分号切句后平均分配) ⇒ 不改写 LLM 的语义, 只做分段。
 */
export function splitDescriptionIntoSegments(text: string | null | undefined, segmentCount: number): string[] {
  const src = String(text || '').trim()
  if (!src || segmentCount <= 0) return []
  //   ★ 不用 lookbehind 分隔 (String.split 不支持 lookbehind 分隔符 ⇒ 实测整段没切开, 每段都拿到全文)。
  //     改成【先按标点切开, 再把标点贴回前一句】(句号/问号/感叹号属于前一句)。
  const sentences: string[] = []
  for (const rawLine of src.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    let buf = ''
    for (const ch of line) {
      buf += ch
      if ('。！？!?；;'.includes(ch)) {
        const t = buf.trim()
        if (t) sentences.push(t)
        buf = ''
      }
    }
    const rest = buf.trim()
    if (rest) sentences.push(rest)
  }
  if (!sentences.length) return []
  const out: string[] = []
  for (let i = 0; i < segmentCount; i++) {
    const from = Math.floor((i * sentences.length) / segmentCount)
    const to = Math.max(from + 1, Math.floor(((i + 1) * sentences.length) / segmentCount))
    out.push(sentences.slice(from, to).join(''))
  }
  return out
}
