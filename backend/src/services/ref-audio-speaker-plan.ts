/**
 * ★ msg-20261204-002: 一个镜头里的「分角色参考音频」怎么切 + prompt 里 <Audio k> 怎么声明
 *   —— ★ 纯逻辑, 无任何 import (离线断言直接 import 本文件即可, 不连库不发请求)
 *
 * 背景 (2026-12-04): 一个镜头里多个角色轮流说话时, 我们只发【一条整镜混音】给视频侧
 *   (ref_audio_0 = storyboards.tts_audio_url) → 平台不知道「这句是谁在说」→ 画面里 A 的嘴配 B 的声音。
 *   平台侧 803 / zm_u24 / zm_u08 / image_audio_to_video_v2(_15s) / zm_nono / zm_u30 都支持
 *   ref_audio_0~2 (最多 3 路)。
 *
 * ★ 官方格式依据 (知识库 H3 参考资料, 照抄不凭记忆):
 *   `<Audio 1> is the voice-timbre reference for <Subject 1> (S1).`
 *   → 平台靠 prompt 里的 <Audio k> 声明把 ref_audio_{k-1} 绑到某个 <Subject N> (S{N}) 上。
 *   ★ 所以「多发几路音频」单独做没用 —— prompt 里的声明必须跟【实际发出去的槽位】逐一对齐。
 *
 * ★ 三条硬口径:
 *   1. 角色 ↔ 音频段的对应关系【只认 tts_segments 里的 speaker 字段】, 不靠出现顺序猜。
 *   2. 单角色镜 / 没台词的镜 → 一个字节都不改 (intent = single-mix / none, 走今天的行为)。
 *   3. 平台吃不下 (不支持 ref_audio / 槽位不够 / 超过 3 路) → 降级回今天的单路, 绝不静默发错。
 */

/** tts_segments 里我们用得到的字段 (只读, 不改 TTS 落库) */
export interface RefAudioSegmentInput {
  speaker?: string | null
  text?: string | null
  isNarrator?: boolean | null
  segmentPath?: string | null
}

/** 一个 ref_audio 槽位 = 一个说话角色在本镜的全部台词音频 */
export interface RefAudioSlot {
  /** 0-based → ref_audio_{slot} / 官方 <Audio {slot+1}> */
  slot: number
  /** tts_segments 里的原始 speaker 名 (第一次出现时的那一个) */
  speaker: string
  /** 分组用的规范化 key (由调用方注入, 与 <Subject N> 匹配用同一套) */
  speakerKey: string
  /** 该角色在本镜的音频段 (按台词顺序, 拼起来就是这一路的内容) */
  segmentPaths: string[]
  isNarrator: boolean
}

export type RefAudioIntent =
  /** 没台词 / 没有可用音频段 → 今天的行为 (tts_audio_url 有就发单路, 没有就不发) */
  | 'none'
  /** 不拆 → 今天的单路整镜混音 (单角色镜必须落这里, 零回归) */
  | 'single-mix'
  /** 拆成每个角色一路 */
  | 'per-speaker'

export interface RefAudioPlan {
  intent: RefAudioIntent
  /** 只有 intent='per-speaker' 时非空 */
  slots: RefAudioSlot[]
  /** 本镜全部说话人 (按首次发声顺序) */
  speakers: string[]
  /** 因超过平台槽位上限而【没能】拿到独立一路的说话人 */
  droppedSpeakers: string[]
  reason: string
  diagnostics: {
    totalSegments: number
    usableSegments: number
    noPath: number
    fileMissing: number
    noSpeaker: number
  }
}

/** 平台 ref_audio 硬上限 (ref_audio_0~2) */
export const REF_AUDIO_MAX_SLOTS = 3

/**
 * 计划: 这一镜该发几路、每路是谁。
 *
 * @param segments           storyboards.tts_segments
 * @param maxSlots           平台槽位上限 (默认 3)
 * @param speakerKeyOf       说话人名 → 分组 key (调用方注入 prompt 模板那套规范化, 避免两处逻辑分叉)
 * @param segmentFileExists  音频段文件是否真在盘上 (缺文件的那段不计入, 免得发一条坏 URL)
 */
export function planRefAudioSlots(input: {
  segments?: RefAudioSegmentInput[] | null
  maxSlots?: number
  speakerKeyOf?: (rawSpeaker: string) => string
  segmentFileExists?: (relPath: string) => boolean
}): RefAudioPlan {
  const maxSlots = Math.max(1, Math.floor(input.maxSlots ?? REF_AUDIO_MAX_SLOTS))
  const keyOf = input.speakerKeyOf ?? ((raw: string) => String(raw ?? '').trim())
  const exists = input.segmentFileExists
  const segments = Array.isArray(input.segments) ? input.segments : []

  const diagnostics = {
    totalSegments: segments.length,
    usableSegments: 0,
    noPath: 0,
    fileMissing: 0,
    noSpeaker: 0,
  }
  const empty = (reason: string, speakers: string[] = [], droppedSpeakers: string[] = []): RefAudioPlan => ({
    intent: reason === 'no-segments' || reason === 'no-usable-segments' ? 'none' : 'single-mix',
    slots: [],
    speakers,
    droppedSpeakers,
    reason,
    diagnostics,
  })

  if (!segments.length) return empty('no-segments')

  const usable: Array<{ speaker: string; key: string; path: string; isNarrator: boolean }> = []
  for (const seg of segments) {
    const path = String(seg?.segmentPath ?? '').trim()
    if (!path) { diagnostics.noPath++; continue }
    if (exists && !exists(path)) { diagnostics.fileMissing++; continue }
    const speaker = String(seg?.speaker ?? '').trim()
    if (!speaker) { diagnostics.noSpeaker++; continue }
    usable.push({ speaker, key: keyOf(speaker) || speaker, path, isNarrator: seg?.isNarrator === true })
  }
  diagnostics.usableSegments = usable.length

  if (!usable.length) return empty('no-usable-segments')

  // ★ 有分段【没有 speaker】→ 没法保证「speaker ↔ 音频段一一对应」→ 不拆 (T1.2: 不靠出现顺序猜)
  if (diagnostics.noSpeaker > 0) return empty('segment-without-speaker')

  const groups = new Map<string, RefAudioSlot>()
  for (const u of usable) {
    const g = groups.get(u.key)
    if (g) {
      g.segmentPaths.push(u.path)
      if (u.isNarrator) g.isNarrator = true
    } else {
      groups.set(u.key, {
        slot: groups.size,
        speaker: u.speaker,
        speakerKey: u.key,
        segmentPaths: [u.path],
        isNarrator: u.isNarrator,
      })
    }
  }
  const all = [...groups.values()]
  const speakers = all.map((s) => s.speaker)

  // 单角色镜 → 走今天的单路 (AC2: 行为与现在完全一致)
  if (all.length < 2) return empty('single-speaker', speakers)

  // 超过平台槽位上限 → 降级回单路 (不静默丢掉某个角色的声音; 该镜该拆)
  if (all.length > maxSlots) {
    return empty('speakers-exceed-max-slots', speakers, speakers.slice(maxSlots))
  }

  return {
    intent: 'per-speaker',
    slots: all.map((s, i) => ({ ...s, slot: i })),
    speakers,
    droppedSpeakers: [],
    reason: 'multi-speaker',
    diagnostics,
  }
}

/** 实际发出去的 ref_audio_* 槽位 (0-based, 升序) —— 以【请求体】为准, 不以计划为准 */
export function readSentRefAudioSlots(body: unknown, maxSlots = REF_AUDIO_MAX_SLOTS): number[] {
  const out: number[] = []
  if (!body || typeof body !== 'object') return out
  const obj = body as Record<string, unknown>
  for (let i = 0; i < maxSlots; i++) {
    const v = obj[`ref_audio_${i}`]
    if (typeof v === 'string' && v.trim()) out.push(i)
  }
  return out
}

/**
 * 平台实际收下的槽位 ≠ 计划槽位 → 降级回今天的单路 (T1.3 / AC4: 不报错、不静默发错)。
 * 只有 intent='per-speaker' 才可能降级 —— 单角色镜 / 没台词的镜永远 keep (零回归)。
 */
export function decideRefAudioDegrade(input: {
  intent: RefAudioIntent
  plannedSlotCount: number
  sentSlotIndexes: number[]
}): { degrade: boolean; reason: string } {
  if (input.intent !== 'per-speaker') return { degrade: false, reason: 'not-per-speaker' }
  const sent = [...(input.sentSlotIndexes || [])].sort((a, b) => a - b)
  const planned = Math.max(0, Math.floor(input.plannedSlotCount || 0))
  const allSent = sent.length === planned && sent.every((v, i) => v === i)
  if (allSent) return { degrade: false, reason: 'all-slots-sent' }
  if (sent.length === 0) return { degrade: true, reason: 'platform-took-no-audio' }
  return { degrade: true, reason: 'platform-took-fewer-slots' }
}

export interface RefAudioDeclarationResult {
  prompt: string
  changed: boolean
  /** 整行删掉的 LLM 自撰 <Audio …> 行数 */
  removedAudioLines: number
  /** 只摘掉 <Audio k> 标记 (那一行还有别的引用标签) 的次数 */
  strippedInlineTokens: number
  declarations: string[]
  /** 匹配不到 <Subject N> 的说话人 (只能按名字声明) */
  unmappedSpeakers: string[]
  /** 发出去了但计划里没有对应说话人的槽位 (理论上不该出现, 出现就记下来) */
  unknownSlots: number[]
  insertedInto: 'subject_definitions' | 'prompt-end' | 'none'
}

const AUDIO_TAG_RE = /<Audio\b/i
const AUDIO_TOKEN_RE = /<Audio\s*\d*\s*>/gi
const OTHER_REF_TAG_RE = /<(?:Subject|Picture|Video)\b/i
const SUBJECT_DEFS_HEADER_RE = /(^|\n)([ \t]*subject_definitions[ \t]*:)/i

/**
 * 让 prompt 里的 <Audio k> 声明跟【实际发出去的槽位】逐一对齐。
 *
 * - 先把 LLM 自己写的 <Audio …> 行摘掉 (它们是自由文本, 编号/内容都不可信;
 *   而且平台对「prompt 引用了 <Audio k> 但没发 ref_audio_{k-1}」会直接报参数错)。
 * - 再按 sentSlotIndexes 逐槽写官方格式声明, 插进 subject_definitions 段首。
 * - 一个槽位都没发出去 → 只摘不加 (不加就是「不发音频也不引用音频」, 不会报错)。
 */
export function applyRefAudioDeclarations(input: {
  prompt: string
  slots: RefAudioSlot[]
  sentSlotIndexes: number[]
  subjectIndexOf?: (speaker: string) => number
}): RefAudioDeclarationResult {
  const original = String(input.prompt ?? '')
  const slots = Array.isArray(input.slots) ? input.slots : []
  const sent = [...(input.sentSlotIndexes || [])].sort((a, b) => a - b)
  const subjectIndexOf = input.subjectIndexOf

  let removedAudioLines = 0
  let strippedInlineTokens = 0
  const kept: string[] = []
  for (const line of original.split('\n')) {
    if (!AUDIO_TAG_RE.test(line)) { kept.push(line); continue }
    if (OTHER_REF_TAG_RE.test(line)) {
      // 这一行还挂着别的引用标签 → 只摘 <Audio k> 标记, 免得把人物定义一起删掉
      const stripped = line.replace(AUDIO_TOKEN_RE, '')
      strippedInlineTokens++
      if (stripped.trim()) kept.push(stripped)
      continue
    }
    removedAudioLines++
  }
  let out = kept.join('\n')

  const declarations: string[] = []
  const unmappedSpeakers: string[] = []
  const unknownSlots: number[] = []
  for (const idx of sent) {
    const audioNo = idx + 1
    const slot = slots.find((s) => s.slot === idx)
    if (!slot) {
      unknownSlots.push(idx)
      declarations.push(`<Audio ${audioNo}> is the voice-timbre reference for the voices heard in this shot.`)
      continue
    }
    const subjectIdx = subjectIndexOf ? Math.floor(subjectIndexOf(slot.speaker) || 0) : 0
    if (subjectIdx > 0) {
      declarations.push(`<Audio ${audioNo}> is the voice-timbre reference for <Subject ${subjectIdx}> (S${subjectIdx}).`)
    } else {
      unmappedSpeakers.push(slot.speaker)
      declarations.push(`<Audio ${audioNo}> is the voice-timbre reference for the voice of "${slot.speaker}" in this shot.`)
    }
  }

  let insertedInto: RefAudioDeclarationResult['insertedInto'] = 'none'
  if (declarations.length) {
    const m = SUBJECT_DEFS_HEADER_RE.exec(out)
    const block = declarations.join('\n')
    if (m) {
      const at = m.index + m[0].length
      out = `${out.slice(0, at)}\n${block}${out.slice(at)}`
      insertedInto = 'subject_definitions'
    } else {
      out = `${out.trimEnd()}\n\n${block}`
      insertedInto = 'prompt-end'
    }
  }

  return {
    prompt: out,
    changed: out !== original,
    removedAudioLines,
    strippedInlineTokens,
    declarations,
    unmappedSpeakers,
    unknownSlots,
    insertedInto,
  }
}
