/**
 * ★ [piweb] msg-20261221-001 — 音色性别的硬闸门（纯函数，可离线断言）
 *
 * 【真实事故】2026-12-21 drama37「老陈」档案 `permanent_traits.gender = 男性`（50 岁男护工），
 *   voice_assigner agent 却给他配了「龙安灵心」(库里标注：女声) ⇒ 生成的配音是女声，用户一眼看出不对。
 *   根因：`assign_voice` 工具当时**只校验白名单**（voice_id 在当前 provider 音色库里吗），
 *   没有任何性别校验；而模型看「龙安灵心」这个名字是中性的，就没把描述里的「女」当硬约束。
 *   仓库里唯一的性别闸门 `utils/gender-guard.ts` 只服务【生图 prompt】，从没接到音色链路。
 *
 * 【口径】（用户 2026-12-21 拍板 A+B）
 *   · 男性角色 → 只能选【男声】；女性角色 → 只能选【女声】—— 不匹配直接拒绝，让 agent 重选
 *   · 中性 / 非人（宠物、机械、无性别标注）→ 任意性别都放行（不误伤「豆豆（老年犬·中性）」这类）
 *   · 两边任一判不出 → 放行 + 由调用方记 WARN（宁可放过，也不能因为档案缺性别就卡住整批分配）
 */

export type VoiceGenderNorm = 'male' | 'female' | 'neutral' | null

/** 角色档案里的性别 → 归一（男性/男/male … / 女性/女/female … / 中性/无性别/…） */
export function normalizeCharacterGender(raw: string | null | undefined): VoiceGenderNorm {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return null
  if (/^(?:男性|男|male|man|m)$/.test(s)) return 'male'
  if (/^(?:女性|女|female|woman|f)$/.test(s)) return 'female'
  if (/中性|无性别|不确定|非人|宠物|机械|动物|non-?binary|androgynous|neutral/.test(s)) return 'neutral'
  // 含"男"但不像"男性"（例：男声/男童）→ 仍按 male
  if (s.includes('男')) return 'male'
  if (s.includes('女')) return 'female'
  return null
}

/** 音色库里的性别 → 归一（'男声' | '女声' | '中性'） */
export function normalizeVoiceGender(raw: string | null | undefined): VoiceGenderNorm {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return null
  if (s.includes('男')) return 'male'
  if (s.includes('女')) return 'female'
  if (s.includes('中性') || s.includes('neutral')) return 'neutral'
  return null
}

export interface VoiceGenderGuardResult {
  /** false ⇒ 调用方必须拒绝这次分配（把 error 原样交给 agent，让它重新挑） */
  ok: boolean
  /** 可读原因（ok=true 且需要告警时也可能有值） */
  reason?: string
  /** 该不该记 WARN（判不出性别、或用中性音色给确定性别角色这类"可以但要留痕"的情况） */
  warn?: boolean
}

/**
 * 判定「角色性别 vs 音色性别」能不能配。
 *   · male×female / female×male ⇒ 拒绝
 *   · neutral（角色或音色任一为中性）⇒ 放行（不 warn）
 *   · 判不出（null）⇒ 放行 + warn=true（留痕便于以后补档案）
 */
export function decideVoiceGenderGuard(args: {
  characterGender?: string | null
  voiceGender?: string | null
  characterName?: string | null
  voiceName?: string | null
}): VoiceGenderGuardResult {
  const cg = normalizeCharacterGender(args.characterGender)
  const vg = normalizeVoiceGender(args.voiceGender)
  if (!cg || !vg) {
    return {
      ok: true,
      warn: true,
      reason: `性别判不出（角色=${args.characterGender ?? '空'} / 音色=${args.voiceGender ?? '空'}）⇒ 放行但留痕`,
    }
  }
  if (cg === 'neutral' || vg === 'neutral') return { ok: true }
  if (cg !== vg) {
    const cLabel = cg === 'male' ? '男性' : '女性'
    const vLabel = vg === 'male' ? '男声' : '女声'
    return {
      ok: false,
      reason: `角色「${args.characterName || '?'}」是${cLabel}，但音色「${args.voiceName || args.voiceGender || '?'}」是${vLabel}`
        + ' ⇒ 拒绝（男角色只能配男声 / 女角色只能配女声；中性角色不限）。请从 list_voices 里换一个性别匹配的音色。',
    }
  }
  return { ok: true }
}
