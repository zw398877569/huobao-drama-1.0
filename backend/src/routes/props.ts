import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest, now } from '../utils/response.js'
import { generateImage } from '../services/image-generation.js'
import { parseConfigIdWithModel } from '../services/ai.js'
import { sanitizeImagePrompt } from '../utils/prompt-sanitizer.js'
// ★ msg-20261209-040: 道具档案『用途描述』剥离 (纯函数, 只作用道具图入口)
import { stripPropUsageDescription, resolvePropImageSource } from '../utils/image-negative-phrases.js'
// ★ msg-20261208-038: prompt 覆盖层 (用户改过的【主体描述段】) —— 覆盖层为空 ⇒ 逐字不变。
import { applyPromptOverride } from '../services/prompt-override-service.js'
// ★ Sprint 31 追加 (PM msg-20261102-137): 道具表面文字的提取与包装
import { extractPropScreenText, wrapScreenText } from '../utils/screen-text.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'

const app = new Hono()

// POST /props/:id/generate-image
app.post('/:id/generate-image', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [prop] = db.select().from(schema.props).where(eq(schema.props.id, id)).all()
  if (!prop) return badRequest(c, 'Prop not found')
  if (!body.episode_id) return badRequest(c, 'episode_id is required')
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')

  // ★ qa-20261209-003: 输入来源走【共享纯函数】resolvePropImageSource ——
  //   优先级与改动前逐字一致 (prompt > description > name 兜底),
  //   但断言脚本用的是【同一个函数】⇒ 不会再出现『断言拿 description、线上走 prompt』的假绿。
  const rawSource = resolvePropImageSource(prop)
  // ★ msg-20261209-040: 道具档案里的【用途 / 剧情经过】描述不得当【画面内容】进道具图 prompt。
  //   实测 (drama 33 ep40): props id=108『羊毫彩笔』的 '用它…在摊平的人皮上描出眉、眼、唇'
  //   ⇒ 道具参考图里画出了一张人脸 ⇒ 引用该道具图的镜头 (镜 #01/#02) 再把脸带进画面。
  //   ★ 只作用【道具图入口】—— 镜级 prompt 里描述人皮 / 面部局部是允许且正确的, 一字不碰。
  //   ★ 库里 props.description 原文不动 (只在组装时剥离)。
  const usageStrip = stripPropUsageDescription(rawSource)
  const rawPrompt = usageStrip.text || rawSource
  // ★ Sprint 31 追加 (PM msg-20261102-137): 道具表面/界面上的【真实文字】要进生图 prompt。
  //   改前只写 'customer note field containing Chinese text' 这种描述 → 模型自己编内容
  //   (实测道具图上写的是『请不要放辣椒…』, 跟剧情毫无关系) → 剧情关键线索根本没出现在道具上。
  //   ★ 只有【判定为道具表面文字】的引号内容才注入 (人名 / 台词引用那类不注入 —— 印到道具上就脏了)。
  const screenTexts = extractPropScreenText(prop.description || '')
  // Sprint 21: 接上 kind 机制 (prop 暂不改行为 —— QA fix_3 要求先调查影响面)
  // ★ msg-20261207-023: 道具图接【与镜头图同一套】剧集画风 token (AC5)
  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, prop.dramaId)).all()
  let prompt = await sanitizeImagePrompt(rawPrompt, { kind: 'prop', style: drama?.style ?? null })
  if (screenTexts.length) {
    // ★ 追加在 sanitize 【之后】—— 指令不该再过一遍 LLM 改写 (rule F 是 'comma-separated short phrases',
    //   会把指令改没了), 而 <screen_text> 块内容是画面上的字, 必须原样保留。
    const block = screenTexts.map(t => wrapScreenText(t)).join(' ')
    prompt = `${prompt}, on-screen text: ${block} — reproduce that Chinese text on the screen EXACTLY as written, character for character; do not translate it, do not rewrite it, do not add or remove any character`
    logTaskProgress('PropImage', 'screen-text-injected', { propId: id, propName: prop.name, screenTexts })
  }
  // ★ msg-20261208-038: 套用 prompt 覆盖层 (覆盖层为空 ⇒ 原样返回, 与改动前逐字一致 · AC2)
  const effectivePrompt = applyPromptOverride('prop', id, drama?.style ?? null, prompt)
  try {
    logTaskStart('PropImage', 'generate', { propId: id, episodeId: ep.id, dramaId: prop.dramaId, name: prop.name })
    // config_id 兼容 "<configId>:<modelName>" 复合格式（多模型选择器）与纯数字 ID；model 用于覆盖 config.model
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body?.config_id)
    const effectiveConfigId = explicitConfigId ?? ep.imageConfigId
    const genId = await generateImage({ propId: id, dramaId: prop.dramaId, prompt: effectivePrompt, configId: effectiveConfigId ?? undefined, model: explicitModel })
    logTaskSuccess('PropImage', 'generate', { propId: id, generationId: genId })
    return success(c, { image_generation_id: genId })
  } catch (err: any) {
    logTaskError('PropImage', 'generate', { propId: id, error: err.message })
    return badRequest(c, err.message)
  }
})

export default app
