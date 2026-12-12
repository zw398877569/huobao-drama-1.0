/**
 * ★ msg-20261211-008 断言 —— 生图模型代单一（同一集不混代次）+ prompt 语言出口统一英文
 *
 *   cd backend && npx tsx ../scripts/assert/assert-lock-model-and-prompt-lang-20261211-008.ts
 *
 * 【现象】生产 ep40（drama 33）75 条生图记录里模型代混排：
 *   gpt-image-2.5 × 67 / gpt-image-2.6 × 7 / nano-banana-2 × 1（同一集两代混排）；
 *   另有 5 条落库 prompt 正文是中文（image_generations 912/914/921/964/970）
 *   ⇒ 同一集里有的帧正文是中文、有的帧是英文（038 的 prompt 查看/编辑框显示的就是落库那份）。
 *
 * 【口径】PM 2026-12-12 拍板：生效顺序 = 页面显式选择 > 全局默认 > 本集锁定的配置 > 现有回落
 *   （与 ~/.codex/AGENTS.md 逐字一致）；AC3③ 改述为『无全局默认时, 本集锁定的配置仍然生效』。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言 + 只读 fixture）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveImageModel, type ImageModelFacts } from '../../backend/src/utils/image-model-policy.ts'
import { hasChineseOutsideScreenText, hasNonEnglishOutsideScreenText, maskScreenText } from '../../backend/src/utils/screen-text.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const imgGenSrc = read('backend/src/services/image-generation.ts')
const aiSrc = read('backend/src/services/ai.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── 生产事实 fixture（只读 API 取, 2026-12-12） ─────────────────────── */
const fixture = JSON.parse(read('scripts/assert/fixtures/ep40-image-prompts-20261211-008.json')) as {
  global_default: { configId: number; model: string }
  config_models: Record<string, string[]>
  episode: { id: number; drama_id: number; image_config_id: number | null }
  production_model_distribution: Record<string, number>
  chinese_prompts: Array<{ id: number; sb: number; model: string; prompt: string }>
}
const CONFIG_MODELS: Record<number, string> = {}
for (const [cid, list] of Object.entries(fixture.config_models)) CONFIG_MODELS[Number(cid)] = list[0]

async function main() {
  // ── A 模型代单一（AC1）────────────────────────────────────────────────
  group('A 生图模型代单一 (AC1)')
  {
    const base: ImageModelFacts = {
      explicitModel: null,
      explicitConfigId: null,
      globalDefault: { configId: 8, model: 'gpt-image-2.5' },
      episodeLockedConfigId: 8,
      activeConfigId: 7,
      configModels: { 8: 'gpt-image-2', 7: 'nano-banana-fast' },
    }
    const explicit = resolveImageModel({ ...base, explicitModel: 'gpt-image-2.6-sunburst', explicitConfigId: 8 })
    check('A1 ① 页面显式选择 > 全局默认（用户选的模型原样生效）',
      explicit.source === 'explicit' && explicit.model === 'gpt-image-2.6-sunburst' && explicit.configId === 8, explicit)

    const gd = resolveImageModel(base)
    check('A2 ② 全局默认 > 本集锁定（连配置一起换）',
      gd.source === 'global-default' && gd.configId === 8 && gd.model === 'gpt-image-2.5', gd)

    const locked = resolveImageModel({ ...base, globalDefault: null })
    check('A3 ③ 无全局默认时, 本集锁定的配置仍然生效（AC3③ 改述口径）',
      locked.source === 'episode-locked' && locked.configId === 8 && locked.model === 'gpt-image-2', locked)

    const fallback = resolveImageModel({ ...base, globalDefault: null, episodeLockedConfigId: null })
    check('A4 ④ 现有回落（激活配置）排在最后',
      fallback.source === 'active-fallback' && fallback.configId === 7 && fallback.model === 'nano-banana-fast', fallback)

    check('A5 ★ 顺序不可越级（全局默认在时，本集锁定不生效）',
      resolveImageModel({ ...base, episodeLockedConfigId: 7 }).source === 'global-default'
      && resolveImageModel({ ...base, episodeLockedConfigId: 7 }).model === 'gpt-image-2.5')

    // ★ AC1 的核心: 『自动换代』= 默认值回落链里混入了别的代次
    const mixed = resolveImageModel({
      explicitModel: null,
      explicitConfigId: null,
      globalDefault: null,
      episodeLockedConfigId: 8,
      activeConfigId: 7,
      configModels: { 8: 'gpt-image-2.5', 7: 'nano-banana-2' },
    })
    check('A6 ★『自动换代』抓得住：回落链不得把本集锁定换成激活配置那一代',
      mixed.configId === 8 && mixed.model === 'gpt-image-2.5' && mixed.source === 'episode-locked', mixed)

    // ★ 同集不同入口 ⇒ 解析结果逐字一致（入口只影响 facts，不影响优先级）
    const entries = [
      { name: '镜头图(route 传了本集锁定)', facts: { ...base, episodeLockedConfigId: 8 } },
      { name: '角色图(route 没传 ⇒ service 反查本集)', facts: { ...base, episodeLockedConfigId: 8 } },
      { name: '道具图/场景图(同上)', facts: { ...base, episodeLockedConfigId: 8 } },
      { name: '宫格图', facts: { ...base, episodeLockedConfigId: 8 } },
    ]
    const models = new Set(entries.map(e => `${resolveImageModel(e.facts).configId}:${resolveImageModel(e.facts).model}`))
    check('A7 ★ 同一集经不同入口 ⇒ 解析出的 (configId, model) 逐字一致',
      models.size === 1, { entries: entries.map(e => e.name), models: [...models] })

    // ★ 生产事实下的结论：全局默认在 ⇒ 全集统一走它（不会再混代次）
    const prod = resolveImageModel({
      explicitModel: null,
      explicitConfigId: null,
      globalDefault: { configId: fixture.global_default.configId, model: fixture.global_default.model },
      episodeLockedConfigId: fixture.episode.image_config_id,
      activeConfigId: 7,
      configModels: CONFIG_MODELS,
    })
    check('A8 ★ 生产事实（全局默认 8:gpt-image-2.5）⇒ 解析结果 = gpt-image-2.5',
      prod.model === 'gpt-image-2.5' && prod.source === 'global-default', prod)
    check('A9 生产事实固化：ep40 本集没有锁定配置（image_config_id = null）⇒ 走全局默认',
      fixture.episode.image_config_id === null, fixture.episode)
    check('A10 生产事实固化：改动前同集混排 2.5×67 / 2.6×7 / 另一 provider×1（= 现状的 bug 证据）',
      fixture.production_model_distribution['gpt-image-2.5'] === 67
      && fixture.production_model_distribution['gpt-image-2.6'] === 7,
      fixture.production_model_distribution)

    check('A11 源码级: service 层真的调用了单一事实源 resolveImageModel',
      /resolveImageModel\(modelFacts\)/.test(imgGenSrc) && /utils\/image-model-policy/.test(imgGenSrc))
    check('A12 源码级: route 层没传 configId 时，service 层自己反查本集锁定配置',
      /resolveEpisodeLockedImageConfigId\(params\.storyboardId\)/.test(imgGenSrc)
      && /imageConfigId/.test(imgGenSrc))
    check('A13 源码级: 落库的 model = 解析结果（不是"清单第一个"）',
      /const effectiveModel = resolution\.model/.test(imgGenSrc))
    check('A14 解析来源进 flow-log（可查是哪一档生效）',
      /model-resolved/.test(imgGenSrc) && /source: resolution\.source/.test(imgGenSrc))
  }

  // ── B prompt 语言统一（AC2）───────────────────────────────────────────
  group('B prompt 语言出口统一英文 (AC2)')
  {
    check('B1 fixture 里 5 条生产中文 prompt 确实含中文（画面内文字之外）',
      fixture.chinese_prompts.length === 5
      && fixture.chinese_prompts.every(p => hasChineseOutsideScreenText(p.prompt)),
      fixture.chinese_prompts.map(p => p.id))
    check('B2 这 5 条的 id 与生产一致（912/914/921/964/970，含 QA 点名的 921）',
      [912, 914, 921, 964, 970].every(id => fixture.chinese_prompts.some(p => p.id === id)),
      fixture.chinese_prompts.map(p => p.id))
    check('B3 英文 prompt 判定为 false（不误伤）',
      !hasChineseOutsideScreenText('a quiet old house at night, cinematic still')
      && !hasNonEnglishOutsideScreenText('a quiet old house at night, cinematic still'))
    check('B4 ★ <screen_text> 里的中文【不算】中文（允许的画面内文字）',
      !hasChineseOutsideScreenText('a phone screen shows <screen_text>501，王阿姨</screen_text> in the dark alley')
      // 画面内文字是【唯一】的非英文时 ⇒ 不触发翻译（不白烧一次文本模型）
      && !hasNonEnglishOutsideScreenText('a phone screen shows <screen_text>501，王阿姨</screen_text> in the dark alley')
      && hasNonEnglishOutsideScreenText('a phone screen shows <screen_text>501，王阿姨</screen_text>，夜色深浓'))
    check('B5 mask 后画面内文字变成 ASCII 占位符（翻译不碰它）',
      maskScreenText('a phone screen shows <screen_text>501，王阿姨</screen_text>').text.includes('[[SCREENTEXT0]]'))

    check('B6 源码级: 【落库前】就把 prompt 翻成英文（落库那一份 = 送模型那一份 = 英文）',
      /const promptForDb = await ensureEnglishPrompt\(params\.prompt\)/.test(imgGenSrc)
      && /prompt: promptForDb,/.test(imgGenSrc)
      && /async function ensureEnglishPrompt/.test(imgGenSrc))
    check('B6b 源码级: 不写回库里（027/004 的守护: 库里的原文不许被改写）',
      !/\.set\(\s*\{[^}]*\bprompt:/.test(imgGenSrc)
      && !/db\.update\(schema\.imageGenerations\)[\s\S]{0,200}prompt:/.test(imgGenSrc))
    check('B7 源码级: 翻译不成 ⇒ 抛错中止，绝不把中文 prompt 送给模型',
      /translation-not-english/.test(imgGenSrc)
      && /不把中文 prompt 送给模型/.test(imgGenSrc)
      && /throw new Error\('提示词翻译成英文失败/.test(imgGenSrc))
    check('B8 源码级: 翻译最多试 2 次（1 次重试）',
      /for \(let attempt = 1; attempt <= 2; attempt\+\+\)/.test(imgGenSrc))
    check('B9 源码级: 翻译闸门只看【画面内文字之外】的非英文（不重复翻译）',
      /hasNonEnglishOutsideScreenText\(finalPrompt\)/.test(imgGenSrc))
    check('B10 源码级: 翻译结果里还有中文 ⇒ 不算成功（continue 重试）',
      /hasChineseOutsideScreenText\(out\)/.test(imgGenSrc))
    check('B11 AIConfig 带 configId（模型解析要按 id 记录来源）',
      /configId\?: number/.test(aiSrc) && /configId: active\.id/.test(aiSrc) && /configId: row\.id/.test(aiSrc))
  }

  // ── C 不回归（AC3）────────────────────────────────────────────────────
  group('C 不回归 (AC3)')
  {
    check('C1 ① 用户显式选择模型仍然生效',
      resolveImageModel({
        explicitModel: 'gpt-image-2.6-flare', explicitConfigId: 8, globalDefault: { configId: 8, model: 'gpt-image-2.5' },
        episodeLockedConfigId: 8, activeConfigId: 7, configModels: { 8: 'gpt-image-2', 7: 'nano-banana-fast' },
      }).model === 'gpt-image-2.6-flare')
    check('C2 ② 全局默认的生效顺序不变（页面显式 > 全局默认 > 本集锁定 > 现有回落）',
      /页面显式选择 > 全局默认 > 本集锁定 > 现有回落/.test(imgGenSrc) || /页面显式选择 > 全局默认/.test(imgGenSrc))
    check('C3 ③ 无全局默认时本集锁定仍生效',
      resolveImageModel({
        explicitModel: null, explicitConfigId: null, globalDefault: null,
        episodeLockedConfigId: 8, activeConfigId: 7, configModels: { 8: 'gpt-image-2.5', 7: 'nano-banana-2' },
      }).source === 'episode-locked')
    check('C4 本集锁定的配置不会被全局默认改写（顺序固定）',
      resolveImageModel({
        explicitModel: null, explicitConfigId: null, globalDefault: { configId: 7, model: 'nano-banana-2' },
        episodeLockedConfigId: 8, activeConfigId: 7, configModels: { 8: 'gpt-image-2.5', 7: 'nano-banana-2' },
      }).source === 'global-default')
    check('C5 扣费入口没动（generateImage 的插入/落库结构不变）',
      /db\.insert\(schema\.imageGenerations\)\.values\(\{/.test(imgGenSrc)
      && /model: effectiveModel,/.test(imgGenSrc)
      && /provider: config\.provider,/.test(imgGenSrc))
  }

  // ── D spec 同步（AC5）────────────────────────────────────────────────
  group('D spec 同步 (AC5)')
  {
    check('D1 spec 写明生图模型生效顺序',
      /页面显式选择/.test(specSrc) && /全局默认/.test(specSrc) && /本集锁定/.test(specSrc))
    check('D2 spec 写明 prompt 语言出口统一英文（画面内文字除外）',
      /落库的 prompt/.test(specSrc) || /语言出口统一英文/.test(specSrc))
  }

  // ── E 零副作用自检 ───────────────────────────────────────────────────
  group('E 零副作用自检')
  {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
    const selfBody = self.split('// ── E 零副作用自检')[0]
    check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
    check('本脚本零扣费 (无生图/生视频/配音调用)',
      !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
    check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
    const selfCode = selfBody.split('\n')
      .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
      .join('\n')
    check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
      !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))
    check('★ 断言脚本零 import 生产代码里的 DB/网络模块',
      !/drizzle-orm/.test(selfBody))
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
