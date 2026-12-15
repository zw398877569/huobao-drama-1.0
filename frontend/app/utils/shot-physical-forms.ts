/**
 * ★ msg-20261214-010 —— 一镜多形态时, 参考图须区分【实体出镜】与【非实体呈现】（投影/剪影/倒影）
 *
 * ★ 与后端 backend/src/utils/shot-physical-forms.ts【同语义】的两份实现（沿用 007 的两份副本 + 断言逐条比对约定）。
 *   本文件只做【选谁挂参考图】；traits 的裁剪在后端（组装层）做。
 *
 * 【为什么】(PM 单 msg-20261214-010 + 用户实机现象)
 *   ep42 镜30 (id=1476) 首帧出现两个"画皮女" ⇒ 同一镜挂了【鬼形态基准】与【人皮美人形态】两个条目的立绘/面部三视图
 *   ⇒ 模型照着两份正面立绘画出两个人。★ 绑定本身是对的（窗内=实体人形态、窗纸上=鬼脸投影）;
 *     问题在【参考图/外貌的呈现方式】没区分实体与非实体。
 *
 * 【口径】(PM 2026-12-14/15 拍定)
 *   AC2: 非实体形态【不挂立绘与面部三视图】。
 *   AC3: 判据优先复用 007 的逐角色可见度档; ★ 判不准走兜底: 同一镜【只挂一套参考图】（宁可少给, 不得双给）。
 *   AC7: 兜底触发时必须记录【丢了哪一套 + 判定原因】且断言可查 ⇒ 本函数返回 dropped 明细。
 *
 * 【重要边界 · 不扩 007 口径】
 *   ★ 可见度档【只依据中文 description + action】, 英文 detailed_description 不参与判定
 *     （避免"中途转身露脸"的镜被误判成背影而强制"不露正脸"; 避免翻译产物成为第二个事实源）。
 *     ⇒ 朝向信息由【拆解层写进中文 description】来体现; 本文件不改 007 的判据、也不扩它的输入。
 */
// ★ 相对路径（不用 ~ 别名）⇒ 离线断言脚本可以直接 import 本文件做【前后端两份实现比对】
import { resolveCharacterVisibilityTier } from './shot-visibility'

/** ★ 丢弃原因（AC7: 每次丢弃都必须带原因 ⇒ 静默丢弃在结构上不可能） */
export type PhysicalFormDropReason = '非实体呈现' | '归属不可判定' | '无归属信息'

export interface PhysicalFormCharacter {
  id: number
  name: string
}

export interface PhysicalFormDrop {
  id: number
  name: string
  reason: PhysicalFormDropReason
  detail: string
}

export interface PhysicalFormSelection {
  keptIds: number[]
  dropped: PhysicalFormDrop[]
  mode: 'single' | 'tier' | 'fallback'
}

/** ★ 取形态的【基准实体名】: "画皮女·人皮美人形态" ⇒ "画皮女"（006/008 的形态命名约定） */
export function baseEntityName(name: string): string {
  const s = String(name || '').trim()
  const i = s.indexOf('·')
  return (i > 0 ? s.slice(0, i) : s).trim() || s
}

/** ★ 该形态在中文描述里【被点名】了吗（名字全称 / 形态标签 / 标签的短前缀都算） */
export function isFormMentionedInText(text: string | null | undefined, name: string): boolean {
  const t = String(text || '')
  if (!t.trim()) return false
  const n = String(name || '').trim()
  if (!n) return false
  if (t.includes(n)) return true
  const i = n.indexOf('·')
  if (i <= 0) return false
  const label = n.slice(i + 1).trim()
  if (!label) return false
  for (let len = label.length - 1; len >= 3; len--) {
    const prefix = label.slice(0, len)
    if (prefix.length >= 3 && t.includes(prefix)) return true
  }
  return false
}

/**
 * ★ 决定本镜哪些形态是【实体出镜】（挂立绘与面部三视图）, 哪些是【非实体呈现】（不挂）。
 *   ★ 同一实体（同 baseEntityName）的多个形态 ⇒ 最多留一个（宁可少给, 不得双给）。
 */
export function selectPhysicalForms(opts: {
  characters: PhysicalFormCharacter[]
  description?: string | null | undefined
  action?: string | null | undefined
  shotType?: string | null | undefined
}): PhysicalFormSelection {
  const chars = (opts.characters || []).filter(c => c && c.id)
  const text = `${opts.description || ''} ${opts.action || ''}`
  const names = chars.map(c => c.name)
  const keptIds: number[] = []
  const dropped: PhysicalFormDrop[] = []
  let mode: PhysicalFormSelection['mode'] = 'single'

  const groups = new Map<string, PhysicalFormCharacter[]>()
  for (const c of chars) {
    const key = baseEntityName(c.name)
    const arr = groups.get(key) || []
    arr.push(c)
    groups.set(key, arr)
  }

  for (const [, members] of groups) {
    if (members.length === 1) {
      keptIds.push(members[0].id)
      continue
    }
    const states = members.map(c => ({
      char: c,
      mentioned: isFormMentionedInText(text, c.name),
      tier: resolveCharacterVisibilityTier({
        shotType: opts.shotType,
        description: opts.description,
        action: opts.action,
        characterName: c.name,
        characterNames: names,
      }).tier,
    }))
    const isPhysical = (s: typeof states[number]) =>
      s.mentioned && (s.tier === 'face_visible' || s.tier === 'back_side_partial')
    const isNonPhysical = (s: typeof states[number]) =>
      s.mentioned && (s.tier === 'silhouette' || s.tier === 'prop_only')
    const candidates = states.filter(isPhysical)
    const nonPhysical = states.filter(isNonPhysical)

    if (candidates.length >= 2) {
      const keeper = candidates.find(s => s.tier === 'face_visible') || candidates[0]
      keptIds.push(keeper.char.id)
      for (const s of states) {
        if (s === keeper) continue
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: isNonPhysical(s) ? '非实体呈现' : '归属不可判定',
          detail: isNonPhysical(s)
            ? `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不挂立绘与面部三视图`
            : `同一实体的多个形态同时判为实体出镜（${s.char.name} 档位=${s.tier}）⇒ 判不准 ⇒ 兜底只挂一套（宁可少给, 不得双给）`,
        })
      }
      mode = 'fallback'
      continue
    }

    if (candidates.length === 1) {
      const keeper = candidates[0]
      keptIds.push(keeper.char.id)
      for (const s of states) {
        if (s === keeper) continue
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: isNonPhysical(s) ? '非实体呈现' : '归属不可判定',
          detail: isNonPhysical(s)
            ? `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不挂立绘与面部三视图`
            : `该形态在本镜的中文描述里没被点名 ⇒ 判不出是否实体出镜 ⇒ 兜底只挂一套（宁可少给, 不得双给）`,
        })
      }
      mode = 'tier'
      continue
    }

    if (nonPhysical.length === members.length) {
      for (const s of nonPhysical) {
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: '非实体呈现',
          detail: `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不挂立绘与面部三视图`,
        })
      }
      mode = 'tier'
      continue
    }

    const keeper = states[0]
    keptIds.push(keeper.char.id)
    for (const s of states.slice(1)) {
      dropped.push({
        id: s.char.id,
        name: s.char.name,
        reason: '归属不可判定',
        detail: '同一实体的多个形态在本镜都判不出实体出镜（描述未点名）⇒ 兜底只挂一套（宁可少给, 不得双给）',
      })
    }
    mode = 'fallback'
  }

  return { keptIds, dropped, mode }
}
