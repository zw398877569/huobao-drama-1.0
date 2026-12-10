/**
 * ★ msg-20261210-042 —— 面部三视图 (face sheet) 的生成 prompt 与禁词表 (后端纯常量)
 *
 * 【为什么要有独立一张面部三视图】
 *   参考图发 provider 前会被压到 768px/quality 68
 *   (backend/src/services/image-generation.ts 的 readImageAsCompressedDataUrl)
 *   ⇒ 全身三视图里脸只占约 100px ⇒ 模型从 100px 的脸里提特征 ⇒ 跨镜脸漂是【结构性】的。
 *   一张独立面部三视图, 脸占满 768px ⇒ 正好绕开这个死穴。
 *   ★ 反之『从全身图裁脸再压 768』会更糟 ⇒ 本单不走裁剪路线。
 */

/**
 * 面部三视图的生成 prompt。
 *
 * ★ 写法铁律 (2026-10-26 已栽过一次, Sprint 24 fix_2):
 *   【不许清单式条目措辞】—— 模型会把清单当成『要标注在图上的条目』
 *   ⇒ 图上出现文字标签 + 凭空造饰品 (drama 15 银发簪 / drama 16 手表围裙)。
 *   ★ 本单是【独立一张图】(不是往同一张图里加条目) ⇒ 写成【画面本身】的描述。
 */
export const FACE_SHEET_PROMPT =
  'facial feature reference sheet of the same character shown in the provided full body character sheet, ' +
  "the same character's face from front, three-quarter and side view, " +
  'consistent bone structure and features across the three views, ' +
  'neutral expression, plain light backdrop, even soft lighting, no environment, no text'

/**
 * 【清单式措辞】禁词表 —— 断言逐条写死核对 (AC4)。
 * ★ 都是条目式写法: 模型会把它们当成『要标注在图上的条目』。
 */
export const FACE_SHEET_FORBIDDEN_PHRASES: string[] = [
  'includes:',
  'include:',
  'face closeup',
  'eye detail',
  'hair detail',
  'outfit detail',
  'accessory detail',
  '特征清单',
  '包含：',
]
