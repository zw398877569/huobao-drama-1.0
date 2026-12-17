/**
 * ★ msg-20261214-016 (AC1/AC2/AC3) —— 多形态镜的【形态身份必须在画面描述里可见】
 *
 * 【为什么需要】
 *   ep42 镜30 (storyboard id=1476) 首帧出现两个"画皮女"(巷中鬼形态实体 + 窗内人形态)。
 *   绑定本身正确(窗内=实体人形态、窗纸=鬼脸投影 ⇒ 一镜两形态属预期),
 *   但镜30 的画面描述只写"人皮美人""翠色鬼脸", 【没有形态全名/标签】
 *   ⇒ 007 的逐角色可见度档靠【角色名】匹配 ⇒ 档位回落 face_visible
 *   ⇒ 两个形态都被当实体出镜 ⇒ 组装层把两套 traits 并列拼接。
 *   对照组镜28 (id=1474) 描述里写了"画皮女"全名 ⇒ 档位 back_side_partial
 *   ⇒ 鬼形态脸维度被裁 ⇒ image_prompt 只有一套 traits ⇒ 首帧只有人脸。
 *
 *   ★ msg-20261214-010 已用兜底接住(同一镜最多拼一套 traits、宁可少给不得双给 + dropped 带 reason),
 *     但【根因】(描述里看不出形态身份)未堵 ⇒ 本单让它变得【可观测】。
 *
 * 【判据来源 — 必须同源, 不得新增第二个事实源】(AC3)
 *   ★ 直接复用 shot-physical-forms.ts 的 isFormMentionedInText() ——
 *     那是 010 的 selectPhysicalForms() 用的【同一个函数】(形态全名 / 形态标签 / 标签前缀),
 *     身份键来自 msg-20261214-006/008 的 name + form_of + form_label。
 *   ⇒ 本单只做【可观测 + 告警 + 清单】, 不新增任何判词表、不改 010 的组装与兜底口径。
 *
 * 【档位】软档 (AC2): 告警 + 清单 + 放行 ⇒ 不阻断整集拆解
 *   (与 010/014 同口径; 形态身份缺失的代价是"漏一套外形信息", 010 兜底已保证不出双角色)。
 */
import { isFormMentionedInText, baseEntityName } from './shot-physical-forms.js'

export interface FormIdentityCheckCharacter {
  id: number
  name: string
}

/** 一条缺失记录 —— 必须说清【哪一镜缺哪个形态身份】(AC2) */
export interface MissingFormIdentity {
  /** 形态 id */
  id: number
  /** 形态名(全名, 含形态标签) */
  name: string
  /** 基准实体名 */
  baseName: string
  /** 人可读说明 */
  detail: string
}

export interface FormIdentityCheckResult {
  /** ★ 缺失清单(软档 ⇒ 告警 + 清单 + 放行, 不阻断) */
  missing: MissingFormIdentity[]
  /** 本镜绑定的形态条目数 */
  boundFormCount: number
  /** 本镜的实体组数(同一 baseEntityName 算一组) */
  groupCount: number
}

/**
 * ★ 检查一镜的【形态身份是否在画面描述里可见】。
 *
 * 【判定口径】(AC1)
 *   只有【绑定了多个形态条目】的镜才需要检查 —— 单一形态不涉及"分不清形态身份"。
 *   ★ 同一实体的多个形态(members.length >= 2)里, 任一形态的身份
 *     (形态全名或形态标签) 在 description/action 里认不出来 ⇒ 记一条缺失。
 *
 * @param opts.characters 本镜绑定的形态条目(每个 = 一个角色 id + name)
 * @param opts.description 本镜画面描述(中文 source)
 * @param opts.action      本镜动作描述
 * @returns 缺失清单(空数组 = 全部形态身份可见 ⇒ 校验通过)
 */
export function checkFormIdentityVisible(opts: {
  characters: FormIdentityCheckCharacter[]
  description?: string | null | undefined
  action?: string | null | undefined
}): FormIdentityCheckResult {
  const chars = (opts.characters || []).filter(c => c && c.id && String(c.name || '').trim())
  const text = `${opts.description || ''} ${opts.action || ''}`

  // 按基准实体名分组(同 baseEntityName 的形态互为"多形态") ⇒ 与 010 的分组口径一致
  const groups = new Map<string, FormIdentityCheckCharacter[]>()
  for (const c of chars) {
    const key = baseEntityName(c.name)
    const arr = groups.get(key) || []
    arr.push(c)
    groups.set(key, arr)
  }

  const missing: MissingFormIdentity[] = []
  let groupCount = 0
  for (const [, members] of groups) {
    if (members.length < 2) continue   // ★ 单形态 ⇒ 不检查(零回归)
    groupCount++
    for (const m of members) {
      // ★ 复用 010 的同一个判定函数 ⇒ 判据同源, 不新增事实源
      if (isFormMentionedInText(text, m.name)) continue
      missing.push({
        id: m.id,
        name: m.name,
        baseName: baseEntityName(m.name),
        detail:
          `本镜绑定了 ${members.length} 个同一实体的形态(基准名「${baseEntityName(m.name)}」), `
          + `但形态「${m.name}」的身份(形态全名或形态标签)在画面描述里认不出来 `
          + `⇒ 可见度档会回落到 face_visible ⇒ 组装层无法区分【实体出镜】与【非实体呈现】`,
      })
    }
  }

  return {
    missing,
    boundFormCount: chars.length,
    groupCount,
  }
}
