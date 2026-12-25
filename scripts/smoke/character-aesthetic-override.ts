/**
 * ★ msg-20261225-019 —— 角色级【异化观感】override 的集成烟测（不是断言台脚本）
 *
 * 【为什么单独放这儿】
 *   019 的离线断言（scripts/assert/assert-character-aesthetic-modifiers-override-20261225-019.ts）
 *   只做纯函数 + 源码级核对；而 override 通道里有【落库 + 查询 + 逐角色定位注入】三段真调用，
 *   只靠源码核对不够 ⇒ 这里用一个【隔离临时库】真跑一遍。
 *   ★ 不进断言台（scripts/assert/）：断言台的约定是零写库；本脚本会写库，但只写 /tmp 下的临时库。
 *
 * 【怎么跑】
 *   cd backend && npx tsx ../scripts/smoke/character-aesthetic-override.ts
 *
 * 【零副作用】
 *   · DB_PATH 指到 os.tmpdir() ⇒ 不碰生产库、不部署、不生成任何素材、零扣费；
 *   · 每次跑会重建该临时文件（自己删自己那个）。
 */
import { existsSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TMP_DB = join(tmpdir(), 'huobao-aes-override-smoke.db')
if (existsSync(TMP_DB)) unlinkSync(TMP_DB)
process.env.DB_PATH = TMP_DB

let pass = 0
let fail = 0
function ck(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { fail++; console.log('  ✗ ' + name, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : '') }
}

async function main() {
  const ROOT = '../../backend/src'
  const { db, schema } = await import(`${ROOT}/db/index.ts`)
  const ov = await import(`${ROOT}/utils/character-aesthetic-override.ts`)
  const gate = await import(`${ROOT}/utils/character-aesthetic-gate.ts`)
  const consts = await import(`${ROOT}/constants/character-aesthetic-overrides.ts`)

  // ★ 新建库里少一列生产库才有的历史列（character_aesthetic）⇒ 按需补上（只补临时库）
  const raw = (db as any).$client
  const dramaCols = raw.prepare('PRAGMA table_info(dramas)').all().map((r: any) => r.name)
  if (!dramaCols.includes('character_aesthetic')) {
    raw.prepare('ALTER TABLE dramas ADD COLUMN character_aesthetic TEXT').run()
  }

  const ts = new Date().toISOString()
  const [drama] = db.insert(schema.dramas).values({ title: '烟测剧集', name: 'smoke-drama', createdAt: ts, updatedAt: ts }).returning().all()
  const [human] = db.insert(schema.characters).values({ dramaId: drama.id, name: '王生', createdAt: ts, updatedAt: ts }).returning().all()
  const [beast] = db.insert(schema.characters).values({ dramaId: drama.id, name: '妖狐', aestheticOverride: 'beastly', createdAt: ts, updatedAt: ts }).returning().all()

  ck('① ensureColumn 在库里建出 characters.aesthetic_override',
    Object.prototype.hasOwnProperty.call(human, 'aestheticOverride'))
  ck('① 存量角色行默认 NULL（不回填）', human.aestheticOverride === null, human.aestheticOverride)
  ck('① 显式写入的 override 落库', beast.aestheticOverride === 'beastly', beast.aestheticOverride)

  const one = ov.resolveCharacterAestheticOverride(beast.id)
  ck('② resolveCharacterAestheticOverride 取到 slug + token',
    one.slug === 'beastly' && one.token === consts.CHARACTER_AESTHETIC_OVERRIDES[0].tokens, one)
  const none = ov.resolveCharacterAestheticOverride(human.id)
  ck('② 没设 override 的角色 ⇒ slug null / token 空串', none.slug === null && none.token === '', none)

  const [sb] = db.insert(schema.storyboards).values({ dramaId: drama.id, episodeId: 1, storyboardNumber: 1, prompt: 'x', createdAt: ts, updatedAt: ts }).returning().all()
  db.insert(schema.storyboardCharacters).values({ storyboardId: sb.id, characterId: beast.id }).run()
  const shotOv = ov.resolveShotAestheticOverrides(sb.id)
  ck('③ resolveShotAestheticOverrides 只取本镜的 override 角色',
    shotOv.length === 1 && shotOv[0].name === '妖狐' && shotOv[0].slug === 'beastly' && !shotOv.some(o => o.name === '王生'), shotOv)

  // ★ 生产真实格式: 多个角色的外貌块用 '；' 分隔（取自生产库 image_generations.prompt）
  const prompt = '角色：王生、妖狐；王生外貌:瘦长脸, 颧骨高耸；妖狐外貌:青布狐面, 满口锯齿；地点：傍晚的巷口'
  const injected = ov.injectOverrideIntoAppearanceBlocks(prompt, shotOv)
  ck('④ 异化 token 注进【该角色自己】的外貌块，真人块一个字没动',
    injected.injected && injected.injectedCharacters.includes('妖狐')
    && injected.text.includes(consts.CHARACTER_AESTHETIC_OVERRIDES[0].tokens)
    && injected.text.includes('王生外貌:瘦长脸, 颧骨高耸；'), injected.text)
  const again = ov.injectOverrideIntoAppearanceBlocks(injected.text, shotOv)
  ck('④ 幂等：再注一次不重复加', again.text === injected.text)
  ck('④ 没有对应角色 ⇒ 不注入（不凭空塞描述）',
    ov.injectOverrideIntoAppearanceBlocks('一镜空景', shotOv).injected === false)
  const twoBlocks = '角色：老陈、妖狐；老陈外貌:中年男性，深色衬衫；妖狐外貌:青布狐面, 满口锯齿；地点：无名酒馆'
  const two = ov.injectOverrideIntoAppearanceBlocks(twoBlocks, [{ name: '妖狐', slug: 'beastly', token: 'Bestial traits, coarse matted fur texture' }])
  ck('④ 生产格式：两个角色块 ⇒ 只注入妖狐，老陈块逐字不变',
    two.injected && two.injectedCharacters.join(',') === '妖狐'
    && two.text.includes('老陈外貌:中年男性，深色衬衫；')
    && two.text.includes('Bestial traits, coarse matted fur texture'), two.text)

  // ★ 029 非人豁免必须一字未动
  const g = gate.decideShotAesthetic('East Asian facial features, soft jawline', [{ name: '妖狐', isNonHuman: true }])
  ck('⑤ 029 非人豁免仍生效（全非人 ⇒ 剧集级 token 不注入）',
    g.injected === false && g.reason === 'all-characters-non-human', g.reason)
  const g2 = gate.decideShotAesthetic('East Asian facial features, soft jawline', [{ name: '妖狐', isNonHuman: true }, { name: '王生', isNonHuman: false }])
  ck('⑤ 混合镜仍只给真人角色注入剧集级 token',
    g2.injected === true && g2.injectedCharacters.join(',') === '王生', g2.injectedCharacters)

  const tail = ov.ensureOverrideInPrompt('一个空镜描述', consts.CHARACTER_AESTHETIC_OVERRIDES[0].tokens, '妖狐')
  ck('⑥ 定位不到外貌块 ⇒ 尾部补一句带角色名的描述',
    tail.injected && tail.text.includes('妖狐 appearance:') && tail.text.includes(consts.CHARACTER_AESTHETIC_OVERRIDES[0].tokens), tail.text)

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败（临时库 ${TMP_DB}）`)
  if (fail > 0) process.exit(1)
}

main()
