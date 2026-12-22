/**
 * ★ [piweb] msg-20261222-004: 分镜拆解【代码模板】只读查看接口。
 *
 * 【为什么需要】
 *   分部拆解（step1/step2）用的提示词是 `backend/src/prompt-templates/*.ts` 里的代码常量，
 *   前端完全没有入口能看到它 —— 用户在设置页只能看到「Agent 配置 → 分镜拆解」，
 *   而那恰好是【不生效】的那份（只对单镜重生成生效）⇒ 反复改错地方。
 *
 * 【硬边界】
 *   · 只读：只有 GET，没有任何写接口（模板改动必须发版, 有意不做在线编辑 —— 模板里嵌了
 *     zod 字段名 / <n>0-3s</n> 时间轴分段 / H3 四段结构等硬约定, 在线改坏会卡整集拆解）
 *   · 列表接口不返回正文（H3 模板正文几十 KB, 列表里带上会把设置页拖慢）
 */
import { Hono } from 'hono'
import { listTemplates, getTemplate } from '../prompt-templates/index.js'
import { success, badRequest } from '../utils/response.js'

const app = new Hono()

/** 某模板有哪些步骤正文（step3 是代码组装, 没有 systemPrompt） */
function stepsOf(tpl: { step1?: { systemPrompt?: string }; step2?: { systemPrompt?: string } }): string[] {
  const out: string[] = []
  if (String(tpl?.step1?.systemPrompt || '').trim()) out.push('step1')
  if (String(tpl?.step2?.systemPrompt || '').trim()) out.push('step2')
  return out
}

// GET /prompt-templates —— 模板清单（不含正文）
app.get('/', (c) => {
  return success(c, {
    defaultTemplateId: 'minimax-h3',
    templates: listTemplates().map((t) => ({
      id: t.id,
      name: t.name,
      hint: t.description || '',
      steps: stepsOf(t as any),
    })),
  })
})

// GET /prompt-templates/:id —— 单个模板的步骤正文（只读）
app.get('/:id', (c) => {
  const id = String(c.req.param('id') || '').trim()
  let tpl: any
  try {
    tpl = getTemplate(id)
  } catch (err: any) {
    return badRequest(c, err?.message || `未知的 prompt 模板 id: ${id}`)
  }
  const step = String(c.req.query('step') || '').trim()
  const want = (s: string) => !step || step === s
  return success(c, {
    id: tpl.id,
    name: tpl.name,
    hint: tpl.description || '',
    readonly: true,
    step1: want('step1') ? String(tpl?.step1?.systemPrompt || '') : undefined,
    step2: want('step2') ? String(tpl?.step2?.systemPrompt || '') : undefined,
  })
})

export default app
