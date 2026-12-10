/**
 * ★ msg-20261210-041 —— 镜级【场景图取哪张】+ 分镜行【场景名称标签】的纯函数
 *
 * 【问题 1: 过渡镜的场景图取错】
 *   改前: 过渡镜 (space / character_entry) 的场景图取【前一镜的 scene】⇒ 画面空间与描述不符
 *   （实测 drama 33 ep40 的 5 个 space 过渡镜: 镜3/7/10/14/16 ⇒ 送模型的场景图是前一镜的场景）。
 *   ★ 用户 2026-12-10 拍板 A 方案: 一律取【本镜自己的 scene_id】——
 *   依据: 拆解层产出的过渡镜, storyboards.scene_id 与 description 都指向【新场景】, 三者本就一致。
 *
 * 【问题 2: 分镜行看不出这一镜挂在哪个场景】
 *   ⇒ 分镜行挨着『道具 ×N』标签加一个【场景名称】标签 (只显示文字, 不做缩略图/弹窗/筛选)。
 *
 * 本模块零 import ⇒ 离线断言可直接 import。
 */

/**
 * 本镜的场景图应该取哪个 scene_id。
 * ★ 过渡镜 (space / character_entry) 也取【本镜自己的】scene_id（用户 2026-12-10 拍板 A 方案）。
 *   普通镜的取值与改前逐字一致 ⇒ 零回归。
 */
export function shotSceneId(sb: any): number | null {
  const raw = sb?.scene_id ?? sb?.sceneId
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * 分镜行的【场景名称】标签文本 —— 只显示文字。
 * @returns 场景名（location，需要时带 time）；无场景 / 无 location ⇒ 空字符串（调用方据此不渲染标签）
 */
export function sceneLabelOf(sb: any, scenes: Array<any> | null | undefined): string {
  const sid = shotSceneId(sb)
  if (!sid) return ''
  const list = Array.isArray(scenes) ? scenes : []
  const sc = list.find((x: any) => Number(x?.id) === sid)
  if (!sc) return ''
  const loc = String(sc.location || '').trim()
  const tm = String(sc.time || '').trim()
  if (!loc) return ''
  return tm ? `${loc}(${tm})` : loc
}
