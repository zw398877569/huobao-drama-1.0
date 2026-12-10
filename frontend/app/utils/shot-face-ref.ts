/**
 * ★ msg-20261210-042 —— 【面部三视图】挂进镜头参考图的判定与说明 (纯函数 · 零 import)
 *
 * ★ 为什么需要独立一张面部三视图
 *   参考图发 provider 前会被压到 768px/quality 68 ⇒ 全身三视图里脸只占约 100px
 *   ⇒ 模型从 100px 的脸里提特征 ⇒ 跨镜脸漂是【结构性】的。
 *   一张独立面部三视图, 脸占满 768px ⇒ 正好绕开这个死穴 (★ 不走『从全身图裁脸』路线)。
 *
 * ★ 挂载规则 (用户 2026-12-10 拍板)
 *   仅当【本镜拍得到脸】时才挂面部三视图 ⇒ 判定复用 resolveVisibleCategories (face ∈ 可见维度)。
 *   普通镜只挂全身立绘 ⇒ 6 张名额不变、不挤掉接力图/场景图。
 *
 * ★ prompt 与禁词表在后端常量 backend/src/constants/character-face-sheet.ts (生成端点用)。
 */

/** 参考图类型 —— 面部三视图 */
export const FACE_SHEET_KIND = 'face_sheet'

/**
 * 本镜拍得到脸吗 ⇒ 该不该挂面部三视图。
 * ★ 判定【复用】shot-visibility.ts 的 resolveVisibleCategories (face ∈ 本镜可见维度), 不另写一套 (AC5)。
 *
 * @param visibleCategories resolveVisibleCategories 的返回值 (null = 判不出来 / 非特写 / 人物整体入画)
 */
export function shouldAttachFaceSheet(visibleCategories: string[] | null | undefined): boolean {
  if (!Array.isArray(visibleCategories)) return false
  return visibleCategories.includes('face')
}

/** 面部三视图挂进镜头参考图时的说明: 这张管脸 */
export const FACE_SHEET_ROLE_LABEL = '面部三视图（管脸）'

/** 全身立绘挂进镜头参考图时的说明: 这张管全身 */
export const FULL_SHEET_ROLE_LABEL = '全身立绘（管全身/发型/服装）'
