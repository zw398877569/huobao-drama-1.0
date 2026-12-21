/**
 * ★ [piweb] msg-20261221-004 — Agent（voice_assigner）**提示词里只放这些音色**。
 *
 * 背景：官方「qwen-audio-3.0-tts-plus 基础音色」有 597 个（data/voice-catalog/*.json，已全量入库）。
 *   全塞进 list_voices 会让 agent 提示词膨胀 ~40KB（每次分配音色都要付这个 token，且清单越长越容易挑错）
 *   ⇒ 库里留全量（前端音色下拉可手工挑任意一个），**agent 只看到下面这份精选清单**。
 *
 * 精选口径（2026-12-21 用户拍板"精选一批覆盖男女老少"，逐个 TTS 探测 200 才收录）：
 *   男：60-72 / 40-55 / 30-39 / 20-29 / 童(5-15)   女：60-72 / 40-55 / 30-39 / 20-29 / 童(5-15)，特质去重
 *   另含 5 个老的「系统音色」（裸名，不是前缀名）：longanhuan_v3.6 / longanlingxi / longanlingxin / longanlufeng / longanzhi
 *
 * ★ 如果 agent 挑的音色不够用：
 *   1) 先在前端「音色」页手工挑 597 里的任意一个（assign_voice 的白名单校验用【全量库】，能过）；
 *   2) 想让 agent 自己也认识它 → 把这个 voice_id 加到下面数组里（一行，无需改其它逻辑）。
 *   ★ 注意：新「基础音色」的 voice_id 必须带模型前缀（qwen-audio-3.0-tts-plus-<音色名>），裸名会 400/411。
 */
export const CURATED_AGENT_VOICE_IDS: string[] = [
  'longanhuan_v3.6',
  'longanlingxi',
  'longanlingxin',
  'longanlufeng',
  'longanzhi',
  'qwen-audio-3.0-tts-plus-longxianshuohui',
  'qwen-audio-3.0-tts-plus-longlingzhixing',
  'qwen-audio-3.0-tts-plus-longliannirong',
  'qwen-audio-3.0-tts-plus-longyuzhihe',
  'qwen-audio-3.0-tts-plus-longyingsongliu',
  'qwen-audio-3.0-tts-plus-longzhengyaohe',
  'qwen-audio-3.0-tts-plus-longlanyufu',
  'qwen-audio-3.0-tts-plus-longnixiulian',
  'qwen-audio-3.0-tts-plus-longxilingxuan',
  'qwen-audio-3.0-tts-plus-longyanchelin',
  'qwen-audio-3.0-tts-plus-longxuanyixiao',
  'qwen-audio-3.0-tts-plus-longyuhongche',
  'qwen-audio-3.0-tts-plus-longhongfuxiu',
  'qwen-audio-3.0-tts-plus-longxinzhenghe',
  'qwen-audio-3.0-tts-plus-longlinjinying',
  'qwen-audio-3.0-tts-plus-longyixuanjun',
  'qwen-audio-3.0-tts-plus-longcanzhuyue',
  'qwen-audio-3.0-tts-plus-longrongzhihe',
  'qwen-audio-3.0-tts-plus-longfengyueyao',
  'qwen-audio-3.0-tts-plus-longjufuhe',
  'qwen-audio-3.0-tts-plus-longzhiluyan',
  // ★ 2026-12-21 补：龙燕辉露（27岁 · 客观冷静音）
  'qwen-audio-3.0-tts-plus-longyanhuilu',
  // ★ 2026-12-21 补：龙沫晖翎（26岁 · 御姐成熟音）
  'qwen-audio-3.0-tts-plus-longmohuiling',
  // ★ 2026-12-21 补：龙漪晴晦（60岁 · 慈祥祖母音）
  'qwen-audio-3.0-tts-plus-longyiqinghui',
  // ★ 2026-12-21 补：龙鸾曦澈（8岁 · 不屑倨傲音）
  'qwen-audio-3.0-tts-plus-longluanxiche',
  // ★ 2026-12-21 补：龙竹泉望（14岁 · 撒娇甜蜜音）
  'qwen-audio-3.0-tts-plus-longzhuquanwang',
  // ★ 2026-12-21 补：龙朗虹沫（25岁 · 温柔亲和音）
  'qwen-audio-3.0-tts-plus-longlanghongmo',
  // ★ 2026-12-21 补：龙彤旭弦（24岁 · 活泼灵动音）
  'qwen-audio-3.0-tts-plus-longtongxuxian',
  // ★ 2026-12-21 补：龙朔辉梅（70岁 · 轻松闲聊音）
  'qwen-audio-3.0-tts-plus-longshuohuimei',
]

/** 把音色库过滤成"agent 可见"的精选集；全都没命中（例如换了 provider）时退回全量，避免 agent 无音色可选 */
export function filterCuratedVoices<T extends { id: string }>(voices: T[]): T[] {
  const wanted = new Set(CURATED_AGENT_VOICE_IDS)
  const hit = voices.filter(v => wanted.has(v.id))
  return hit.length ? hit : voices
}
