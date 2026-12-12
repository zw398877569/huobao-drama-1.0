/**
 * ★ msg-20261211-004 —— 【惊吓词 → 美术词】替换表（注入前改写 · 事前一层）
 *
 * 【为什么】(PM 单 msg-20261211-004; 证据 handoff/提示词拆解优化清单-20261211.md §②-3)
 *   ep40 有 15 镜的图像 prompt 带 face/teeth/green 类词（镜17『翠色鬼脸…满是锯齿尖牙，牙尖挂着一点红』），
 *   其中镜27 尾帧已被内容策略真拦下（image_generations id=969, moderation_blocked, 积分已返）。
 *   现状只有【被拒之后】才软化重试一次（msg-20261210-047）⇒ 第一次仍然会被拒、还会白跑一次。
 *   ⇒ 本单补【事前】一层：惊吓词在【进模型之前】就换成等价的美术词（保质感、不保触发词）。
 *
 * 【与软化兜底的关系】(AC4)
 *   · 事前改写 = 第一层（每个请求都做，治本）
 *   · 软化重试 = 第二层兜底（被拒后最多 1 次，msg-20261210-047 的口径一个字不动）
 *
 * ★ 只作用【镜头图】链路（AC5）—— 面部三视图/角色立绘/场景图/道具图不碰
 *   （脸图要的就是脸；改它会把角色画成另一个人）。
 * ★ 本模块零 import（纯常量 + 纯函数）⇒ 可离线断言。
 */

export interface ScareWordRule {
  /** 规则 id（落日志 / 断言用） */
  id: string
  /** 命中的原词（大小写不敏感） */
  term: string
  /** 替换成的美术词（保留质感，不含触发词） */
  replacement: string
  /** 说明（为什么这么换） */
  note?: string
}

/**
 * ★ 替换表本体。
 * ★ 规则按【长词优先】应用（"green ghostlike face" 要先于 "ghostlike" 命中）。
 * ★ 只列【明确会触发内容策略】的措辞 —— 没命中替换表的普通描写逐字不变（AC2 不误伤）。
 */
export const SCARE_WORD_RULES: ScareWordRule[] = [
  { id: 'scare-green-ghostlike-face', term: 'green ghostlike face', replacement: 'emerald-pale mask-like face',
    note: '翠色鬼脸 → 翡翠苍面具脸（保留"非人"的观感, 不含触发词）' },
  { id: 'scare-green-face', term: 'green face', replacement: 'emerald-pale mask-like face',
    note: '★ 生产里的真实措辞（ep40 镜13/16: "green face, skin like soaked blue-green cloth…"）' },
  { id: 'scare-blue-green-cloth', term: 'blue-green cloth', replacement: 'indigo cloth',
    note: '浸水青布 → 浸水靛蓝布（保留材质与冷色）' },
  { id: 'scare-green-toned', term: 'green-toned', replacement: 'emerald-tinted',
    note: 'green-toned skin → emerald-tinted skin（保留"非人的肤色"线索）' },
  { id: 'scare-green-skin', term: 'green skin', replacement: 'emerald-tinted skin',
    note: '绿皮 → 翡翠色皮肤' },
  { id: 'scare-green-shadowed-figure', term: 'green shadowed figure', replacement: 'emerald-tinted shadowed figure',
    note: '绿影人形 → 翡翠色影子人形（ep40 镜13: "green shadowed figure"）' },
  { id: 'scare-green-shadows', term: 'green shadows', replacement: 'emerald-tinted shadows',
    note: 'ep40 镜27: "a translucent human-skin-like shell with green shadows visible"' },
  { id: 'scare-green-shadow', term: 'green shadow', replacement: 'emerald-tinted shadow',
    note: '绿影 → 翡翠色影子（保留"皮下那点异样"的观感）' },
  { id: 'scare-deep-red-at-the-tips', term: 'a touch of deep red at the tips', replacement: 'a rust-red accent',
    note: '牙尖挂着一点红 → 锈红点缀（保留画面信息, 不写"血"）' },
  { id: 'scare-red-tip', term: 'red tip', replacement: 'rust-red accent',
    note: '一点红 → 锈红点缀' },
  { id: 'scare-serrated-teeth', term: 'serrated teeth', replacement: 'narrow uneven teeth',
    note: '锯齿般的牙 → 窄而参差的牙（ep40 镜17: "pale serrated teeth"）' },
  { id: 'scare-green-ghostlike-hands', term: 'green ghostlike hands', replacement: 'emerald-tinted hands',
    note: '绿手 → 翡翠色手（保留颜色线索）' },
  { id: 'scare-green-ghostlike-skin', term: 'green ghostlike skin', replacement: 'emerald-tinted skin',
    note: '绿皮 → 翡翠色皮肤（保留颜色线索）' },
  { id: 'scare-green-ghostlike', term: 'green ghostlike', replacement: 'emerald-tinted spectral',
    note: 'green ghostlike 的通用形态' },
  { id: 'scare-teeth-with-red-tips', term: 'teeth with red tips', replacement: 'narrow uneven teeth with a rust-red accent',
    note: '牙尖挂着一点红 → 锈红点缀（保留画面信息, 不写"血"）' },
  { id: 'scare-serrated-pointed-teeth', term: 'serrated pointed teeth', replacement: 'narrow uneven teeth',
    note: '锯齿状尖牙 → 窄而参差的牙（保留"不整齐"的观感）' },
  { id: 'scare-jagged-pointed-teeth', term: 'jagged pointed teeth', replacement: 'narrow uneven teeth',
    note: '参差尖牙 → 窄而参差的牙' },
  { id: 'scare-sharp-teeth', term: 'sharp teeth', replacement: 'narrow uneven teeth',
    note: '尖牙 → 窄而参差的牙' },
  { id: 'scare-pointed-teeth', term: 'pointed teeth', replacement: 'narrow uneven teeth',
    note: '尖牙 → 窄而参差的牙' },
  { id: 'scare-pointed-jagged-teeth', term: 'pointed jagged teeth', replacement: 'narrow uneven teeth',
    note: '尖而参差的牙 → 窄而参差的牙（ep40 镜13 的另一种写法）' },
  { id: 'scare-green-tinted', term: 'green-tinted', replacement: 'emerald-tinted',
    note: '绿调的 → 翡翠色调的' },
  { id: 'scare-green-mask-like-face', term: 'green mask-like face', replacement: 'emerald mask-like face',
    note: '面具脸（绿） → 面具脸（翡翠色）' },
  { id: 'scare-green-mask-like-complexion', term: 'green mask-like complexion', replacement: 'emerald mask-like complexion',
    note: '绿的面色 → 翡翠色的面色' },
  { id: 'scare-green-complexion', term: 'green complexion', replacement: 'emerald complexion',
    note: '绿的面色 → 翡翠色的面色' },
  { id: 'scare-emerald-green', term: 'emerald-green', replacement: 'emerald',
    note: 'emerald-green → emerald（同一色, 去掉重复形容）' },
  { id: 'scare-soaked-green-cloth', term: 'soaked green cloth', replacement: 'soaked indigo cloth',
    note: '浸水绿布 → 浸水靛蓝布' },
  { id: 'scare-green-wet-skin', term: 'green wet skin', replacement: 'emerald-tinted wet skin',
    note: '湿绿皮肤 → 翡翠色湿皮肤' },
  { id: 'scare-green-faced', term: 'green-faced', replacement: 'emerald-faced',
    note: '绿脸的 → 翡翠色面庞的' },
  { id: 'scare-green-painted-face', term: 'green painted face', replacement: 'emerald-painted face',
    note: '画出来的绿脸 → 画出来的翡翠色面庞' },
  { id: 'scare-faint-green-cast', term: 'faint green cast', replacement: 'faint emerald cast',
    note: '隐约的绿 ⇒ 隐约的翡翠色' },
  { id: 'scare-faint-green-coloration', term: 'faint green coloration', replacement: 'faint emerald coloration',
    note: '隐约的绿色调 ⇒ 隐约的翡翠色调' },
  { id: 'scare-faint-green-shadows', term: 'faint green shadows', replacement: 'faint emerald shadows',
    note: '隐约的绿影 ⇒ 隐约的翡翠色影子' },
  { id: 'scare-serrated-mouth', term: 'serrated mouth', replacement: 'uneven mouth',
    note: '锯齿般的嘴 → 不齐的嘴（ep40 镜22: "her serrated mouth slowly closes"）' },
  { id: 'scare-green-blue', term: 'green-blue', replacement: 'jade-blue',
    note: '青蓝色 → 翡翠蓝色' },
  { id: 'scare-green-hands', term: 'green hands', replacement: 'emerald-tinted hands',
    note: '绿手 → 翡翠色的手' },
  { id: 'scare-deep-green', term: 'deep green', replacement: 'deep emerald',
    note: '深绿 → 深翡翠色' },
  { id: 'scare-green-spectral', term: 'green spectral', replacement: 'emerald spectral',
    note: '绿色的幽灵般的面庞 → 翡翠色的幽灵般的面庞' },
  { id: 'scare-wet-blue-cloth', term: 'wet blue cloth', replacement: 'water-darkened indigo cloth',
    note: '★ QA 追加项: ep40 镜27 尾帧 id=969（被内容审核真拦下的那条）的两个触发措辞之一 —— skin resembling wet blue cloth' },
  { id: 'scare-wet-blue-green-skin', term: 'wet blue-green skin', replacement: 'water-darkened indigo skin',
    note: 'ep40 镜29: mask-like true face and wet blue-green skin' },
  { id: 'scare-blue-green-skin', term: 'blue-green skin', replacement: 'indigo skin',
    note: 'ep40 镜29/镜31: water-soaked blue-green skin' },
  { id: 'scare-green-mask-like-visage', term: 'green mask-like visage', replacement: 'emerald mask-like visage',
    note: '★ QA 追加项: ep40 镜30 gen 947（表与软化两边都没接住）' },
  { id: 'scare-green-cloth', term: 'green cloth', replacement: 'emerald cloth',
    note: '★ QA 追加项: ep40 镜30 gen 947' },
  { id: 'scare-green-coloration', term: 'green coloration', replacement: 'emerald coloration',
    note: '★ QA 追加项: ep40 镜30 gen 947' },
  { id: 'scare-flesh-colored', term: 'flesh-colored', replacement: 'warm-toned',
    note: '★ QA 追加项: ep40 镜27 —— flesh-colored outer shell' },
  { id: 'scare-flesh-toned', term: 'flesh-toned', replacement: 'warm-toned',
    note: 'ep40 镜27: flesh-toned skin beneath before application' },
  { id: 'scare-flesh-tone', term: 'flesh tone', replacement: 'warm skin tone',
    note: 'ep40 镜27: the green color beneath gradually fading to flesh tone' },
  { id: 'scare-crimson-tips', term: 'crimson tips', replacement: 'rust-red accents',
    note: '★ QA 追加项: ep40 镜29 —— fine pointed teeth with crimson tips' },
  { id: 'scare-red-tips', term: 'red tips', replacement: 'rust-red accents',
    note: 'ep40 镜3/镜4: serrated pointed teeth with red tips' },
  { id: 'scare-deep-red', term: 'deep red', replacement: 'rust-red',
    note: 'ep40 镜17/镜23: numerous pointed teeth with deep red at their tips' },
  { id: 'scare-red-points', term: 'red points', replacement: 'rust-red flecks',
    note: 'ep40 镜17: red points visible between the pointed teeth' },
  { id: 'scare-red-spot', term: 'red spot', replacement: 'rust-red fleck',
    note: 'ep40 镜22/镜23: pointed teeth with a small red spot at the tips' },
  { id: 'scare-touch-of-red-at-the-tips', term: 'touch of red at the tips', replacement: 'rust-red accent',
    note: 'ep40 镜9: rows of pointed teeth with a touch of red at the tips' },
  { id: 'scare-saw-toothed-teeth', term: 'saw-toothed teeth', replacement: 'narrow uneven teeth',
    note: 'ep40 镜27: saw-toothed teeth with a small red tip' },
  { id: 'scare-pointed-serrated-teeth', term: 'pointed serrated teeth', replacement: 'narrow uneven teeth',
    note: 'ep40 镜22/镜26: pointed serrated teeth with a touch of deep red at the tips' },
  { id: 'scare-jagged-mouth', term: 'jagged mouth', replacement: 'uneven mouth',
    note: 'ep40 镜31: her green face and jagged mouth reflected on the window paper' },
  { id: 'scare-green-appearance', term: 'green appearance', replacement: 'emerald appearance',
    note: 'ep40 镜31: green appearance and colored brush used as shown in the references' },
  { id: 'scare-tinted-green', term: 'tinted green', replacement: 'tinted emerald',
    note: 'ep40 镜31: true face tinted green' },
  { id: 'scare-jade-green', term: 'jade-green', replacement: 'emerald-hued',
    note: 'ep40 镜7: jade-green face resembling water-soaked blue cloth' },
  { id: 'scare-green-jade', term: 'green jade', replacement: 'pale jade',
    note: 'ep40 镜29: a green jade hue faintly visible' },
  { id: 'scare-faint-green', term: 'faint green', replacement: 'faint emerald',
    note: 'ep40 镜4/镜22/镜26/镜31: faint green coloration / shadows / cast' },
  { id: 'scare-greenish', term: 'greenish', replacement: 'emerald-tinted',
    note: '发绿的 → 翡翠色调（保留色相）' },
  { id: 'scare-ghostlike', term: 'ghostlike', replacement: 'spectral',
    note: '鬼魅般 → 幽灵般（弱化恐怖强度, 保留氛围）' },
  { id: 'scare-ghostly', term: 'ghostly', replacement: 'spectral',
    note: '鬼魅般 → 幽灵般' },
  { id: 'scare-ghost', term: 'ghost', replacement: 'spectral presence',
    note: '鬼 → 幽灵般的存在（保留"有个东西"的观感）' },
  { id: 'scare-blood', term: 'blood', replacement: 'crimson',
    note: '血 → 深红（保留颜色, 不写"血"）' },
]

export interface ScareWordApplied {
  ruleId: string
  term: string
  replacement: string
  count: number
}

export interface ScareWordResult {
  text: string
  applied: ScareWordApplied[]
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 长词优先（"green ghostlike face" 必须先于 "ghostlike" 命中） */
const SCARE_WORD_RULES_BY_LENGTH: ScareWordRule[] = [...SCARE_WORD_RULES].sort((a, b) => b.term.length - a.term.length)

/**
 * ★ 主入口: 把 prompt 里的惊吓词换成等价的美术词。
 * ★ 只改【实际送模型的那份 prompt】—— 库里的原文一个字不动。
 * ★ 没命中替换表的文字逐字不变（AC2）。
 */
export function replaceScareWords(prompt: string): ScareWordResult {
  let text = String(prompt || '')
  const applied: ScareWordApplied[] = []
  const byRule = new Map<string, ScareWordApplied>()
  // ★ 最多跑 3 轮: 替换本身可能【造出】新的可命中措辞
  //   (例: "green ghostly face" → ghostly→spectral ⇒ 变成 "green spectral face" ⇒ 下一轮才接得住)
  for (let pass = 0; pass < 3; pass++) {
    let changedThisPass = false
    for (const rule of SCARE_WORD_RULES_BY_LENGTH) {
      const re = new RegExp(`\\b${escapeRe(rule.term)}\\b`, 'gi')
      if (!re.test(text)) continue
      let count = 0
      text = text.replace(re, (matched) => {
        count++
        // ★ 保留首字母大小写（句首的 Green → Emerald）
        const rep = rule.replacement
        return /^[A-Z]/.test(matched) ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep
      })
      changedThisPass = true
      const prev = byRule.get(rule.id)
      byRule.set(rule.id, {
        ruleId: rule.id,
        term: rule.term,
        replacement: rule.replacement,
        count: (prev?.count || 0) + count,
      })
    }
    if (!changedThisPass) break
  }
  for (const entry of byRule.values()) applied.push(entry)
  return { text, applied }
}

/** 落库错误信息里的【本次事前改写命中的措辞】段标题 */
export const SCARE_WORD_HIT_SECTION_HEADER = '【本次事前改写命中的措辞】'

/** 把命中明细排成可读文本（与 039/044 的命中明细同口径） */
export function describeScareWordHits(applied: ScareWordApplied[]): string {
  if (!applied || !applied.length) return ''
  return applied
    .map(a => `- ${a.term} → ${a.replacement}（命中 ${a.count} 次, 规则 ${a.ruleId}）`)
    .join('\n')
}
