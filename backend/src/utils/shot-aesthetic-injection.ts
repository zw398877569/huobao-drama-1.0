/**
 * ★ msg-20261207-024 组 D③ (1.5) —— 镜头图(首/尾帧)的【角色外貌描述块】要吃 drama.characterAesthetic。
 *
 * 【为什么】角色美学 (东亚脸/欧美脸/中性) 是独立于画风的维度:
 *   - 角色立绘 (character 图) 一直吃它 (routes/characters.ts 注入) —— 所以立绘是东亚脸;
 *   - 但镜头图 (首帧/尾帧) 的提示词是【前端另拼】的, 没带这组 token ⇒ 画面里的人不像东亚人。
 *   ★ 2026-09-23 起 realistic 预设不再硬绑东亚脸 (护栏), 角色美学只由 drama.characterAesthetic 控制。
 *
 * 【口径】
 *   · 只【补】, 不砍: 角色美学维度本身、角色立绘、character 图的行为一个字不改。
 *   · 只作用镜头图 (首帧/尾帧); 场景图/道具图/角色图不动。
 *   · 纯函数 (零 DB / 零网络 / 零 LLM) ⇒ 断言台可离线机械判定。
 */
import { getCharacterAestheticTokens } from '../constants/character-aesthetics.js'

export interface AestheticInjectionResult {
  text: string
  /** 真的注入了吗 */
  injected: boolean
  /** 没注入的原因 (便于排障) */
  reason?: string
}

/**
 * 角色外貌描述块的正则。
 * ★ 块以【下一个 '；'】为界 —— 前端 buildShotImagePrompt 用 '；' 拼各段, 拆解期也用 '；' 分隔角色;
 *   块内部允许有 ',' '|' (例: "客服外貌:二十二三岁 | 鹅蛋脸, 柳叶眉")。
 */
const APPEARANCE_BLOCK_RE = /[^；;]{0,24}外貌[：:][^；;]*/g

/**
 * 把角色美学的正向 token 注进【角色外貌描述块】。
 * ★ 幂等: 已经有这组 token (拆解期那条链路本来就注入过) ⇒ 原样返回, 不重复注入。
 */
export function injectCharacterAestheticIntoPrompt(
  prompt: string,
  aesthetic?: string | null,
): AestheticInjectionResult {
  const src = String(prompt || '')
  const tokens = getCharacterAestheticTokens(aesthetic)
  if (!src) return { text: src, injected: false, reason: 'empty-prompt' }
  if (!tokens) return { text: src, injected: false, reason: 'neutral-or-unknown-aesthetic' }
  if (src.toLowerCase().includes(tokens.toLowerCase())) {
    return { text: src, injected: false, reason: 'already-present' }
  }
  let hit = 0
  const out = src.replace(APPEARANCE_BLOCK_RE, (block) => {
    hit++
    // 块尾不能是分隔符 —— 在最后一段内容后面追加 token
    return `${block.replace(/[，,、\s]*$/, '')}，${tokens}`
  })
  if (!hit) {
    // 没有可识别的外貌块 (例: 老数据只有 '角色：' 没有 '外貌：') ⇒ 追加一段独立描述
    return { text: `${src.replace(/[；;，,\s]*$/, '')}；角色外貌:${tokens}`, injected: true, reason: 'appended-standalone' }
  }
  return { text: out, injected: true, reason: `injected-into-${hit}-appearance-block(s)` }
}

/**
 * 兜底: 若最终提示词里已经没有这组 token (例: LLM 改写时把它丢了), 就补一句。
 * ★ 生图链路有两道 LLM 工序 (改写 + 翻译) ⇒ 中文块里的英文 token 有可能被改写掉,
 *   这一步保证【送到 provider 的那条提示词里一定查得到角色美学的正向 token】。
 */
export function ensureAestheticTokensInPrompt(
  prompt: string,
  aesthetic?: string | null,
): AestheticInjectionResult {
  const src = String(prompt || '')
  const tokens = getCharacterAestheticTokens(aesthetic)
  if (!src) return { text: src, injected: false, reason: 'empty-prompt' }
  if (!tokens) return { text: src, injected: false, reason: 'neutral-or-unknown-aesthetic' }
  if (src.toLowerCase().includes(tokens.toLowerCase())) {
    return { text: src, injected: false, reason: 'already-present' }
  }
  return { text: `${src.replace(/[；;，,\s]*$/, '')}, character appearance: ${tokens}`, injected: true, reason: 'appended-at-tail' }
}
