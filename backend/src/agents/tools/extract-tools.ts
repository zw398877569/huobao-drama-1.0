/**
 * 角色/场景提取 Agent 工具
 * 工厂函数模式 — 注入 episodeId + dramaId
 *
 * 单 Agent 一步流程：
 * 1. 读取剧本内容
 * 2. 读取项目中已存在的角色/场景（用于去重）
 * 3. 提取角色/场景并智能去重后直接保存
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index'
// ★ msg-20261214-006: 角色提取的【形态拆分】判定（纯函数）
import { buildEffectiveCharacterEntries, classifyFormSplitOutcome } from '../../utils/character-form-split.js'
import { eq, and } from 'drizzle-orm'
import { now } from '../../utils/response'
import { logTaskProgress, logTaskSuccess, logTaskWarn } from '../../utils/task-logger'
import {
  V3PermanentTraitsSchema,
  V3PermanentOutfitSchema,
  salvagePermanentTraits,
  salvagePermanentOutfit,
} from '../../services/llm-schema-validator.js'

// ─── 关联辅助 ────────────────────────────────────────────────
function linkCharToEpisode(episodeId: number, characterId: number) {
  const ts = now()
  const existing = db.select().from(schema.episodeCharacters)
    .where(and(eq(schema.episodeCharacters.episodeId, episodeId), eq(schema.episodeCharacters.characterId, characterId)))
    .all()
  if (!existing.length) {
    db.insert(schema.episodeCharacters).values({ episodeId, characterId, createdAt: ts }).run()
  }
}

function linkSceneToEpisode(episodeId: number, sceneId: number) {
  const ts = now()
  const existing = db.select().from(schema.episodeScenes)
    .where(and(eq(schema.episodeScenes.episodeId, episodeId), eq(schema.episodeScenes.sceneId, sceneId)))
    .all()
  if (!existing.length) {
    db.insert(schema.episodeScenes).values({ episodeId, sceneId, createdAt: ts }).run()
  }
}

function linkPropToEpisode(episodeId: number, propId: number, appearanceWeight: string) {
  const ts = now()
  const existing = db.select().from(schema.episodeProps)
    .where(and(eq(schema.episodeProps.episodeId, episodeId), eq(schema.episodeProps.propId, propId)))
    .all()
  if (existing.length) {
    // 升级出现强度 (minor -> major -> critical),不降级
    const order: Record<string, number> = { minor: 1, major: 2, critical: 3 }
    const cur = order[existing[0].appearanceWeight || 'minor'] || 1
    const upd = order[appearanceWeight] || 1
    if (upd > cur) {
      db.update(schema.episodeProps).set({ appearanceWeight })
        .where(eq(schema.episodeProps.id, existing[0].id)).run()
    }
    return
  }
  db.insert(schema.episodeProps).values({ episodeId, propId, appearanceWeight, createdAt: ts }).run()
}

export function createExtractTools(episodeId: number, dramaId: number) {

  // 1. 读取剧本内容
  const readScriptForExtraction = createTool({
    id: 'read_script_for_extraction',
    description: 'Read the formatted screenplay for character/scene extraction.',
    inputSchema: z.object({}),
    execute: async () => {
      const [ep] = db.select().from(schema.episodes)
        .where(eq(schema.episodes.id, episodeId)).all()
      if (!ep) return { error: 'Episode not found' }
      const content = ep.scriptContent || ep.content
      if (!content) return { error: 'Episode has no script content' }
      logTaskSuccess('ExtractTool', 'read-script', { episodeId, dramaId, scriptLength: content.length })
      return { script: content }
    },
  })

  // 2. 读取项目中已存在的角色（用于去重判断）
  const readExistingCharacters = createTool({
    id: 'read_existing_characters',
    description: 'Read all characters already existing in this drama project (for deduplication).',
    inputSchema: z.object({}),
    execute: async () => {
      const linkedIds = new Set(
        db.select().from(schema.episodeCharacters)
          .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
          .map(link => link.characterId),
      )
      const chars = db.select().from(schema.characters)
        .where(eq(schema.characters.dramaId, dramaId)).all()
        .filter(c => !c.deletedAt)
      const payload = {
        count: chars.length,
        characters: chars,
        current_episode_characters: chars.filter(c => linkedIds.has(c.id)),
      }
      logTaskSuccess('ExtractTool', 'read-characters', {
        episodeId,
        dramaId,
        projectCharacters: payload.count,
        episodeCharacters: payload.current_episode_characters.length,
      })
      return payload
    },
  })

  // 3. 读取项目中已存在的关键道具（用于去重判断）— 2026-09-10
  const readExistingProps = createTool({
    id: 'read_existing_props',
    description: 'Read all key props already existing in this drama project (for deduplication).',
    inputSchema: z.object({}),
    execute: async () => {
      const linkedIds = new Set(
        db.select().from(schema.episodeProps)
          .where(eq(schema.episodeProps.episodeId, episodeId)).all()
          .map(link => link.propId),
      )
      const props = db.select().from(schema.props)
        .where(eq(schema.props.dramaId, dramaId)).all()
        .filter(p => !p.deletedAt)
      const payload = {
        count: props.length,
        props,
        current_episode_props: props.filter(p => linkedIds.has(p.id)),
      }
      logTaskSuccess('ExtractTool', 'read-props', {
        episodeId,
        dramaId,
        projectProps: payload.count,
        episodeProps: payload.current_episode_props.length,
      })
      return payload
    },
  })

  // 4. 读取项目中已存在的场景（用于去重判断）
  const readExistingScenes = createTool({
    id: 'read_existing_scenes',
    description: 'Read all scenes already existing in this drama project (for deduplication).',
    inputSchema: z.object({}),
    execute: async () => {
      const linkedIds = new Set(
        db.select().from(schema.episodeScenes)
          .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
          .map(link => link.sceneId),
      )
      const scenes = db.select().from(schema.scenes)
        .where(eq(schema.scenes.dramaId, dramaId)).all()
        .filter(s => !s.deletedAt)
      const payload = {
        count: scenes.length,
        scenes,
        current_episode_scenes: scenes.filter(s => linkedIds.has(s.id)),
      }
      logTaskSuccess('ExtractTool', 'read-scenes', {
        episodeId,
        dramaId,
        projectScenes: payload.count,
        episodeScenes: payload.current_episode_scenes.length,
      })
      return payload
    },
  })

  // 5. 智能保存角色（按名字去重，与现有数据合并）
  // V2 治本 (PM msg-20261010-001): plot_state 归属从 character 移到 storyboard。
  //   character 输入 schema 强制 JSON 分流: permanent_traits (年龄/脸型/发型/体态/气质 等永久外貌特性)
  //   + permanent_outfit (永久服装/装饰数组)。两个数组拼装后写入 characters.appearance_permanent 列。
  //   严禁: 反转/狂笑/按下按钮/后期突变/诡异/死亡/灵宠/血契 等 plot_state 关键词。
  const saveDedupCharacters = createTool({
    id: 'save_dedup_characters',
    description: 'Save extracted characters with deduplication. Existing characters (same name) are merged/updated; new ones are created. All are linked to the current episode.',
    inputSchema: z.object({
      characters: z.array(z.object({
        // ★ msg-20261214-006 (R3 + PM 补充口径): 形态条目请把 name 填成【基准角色名】(例 画皮女), 形态标签填 form_label。
        //   ★ 代码层会【忽略】形态条目的 name, 按 form_of + form_label 拼成 "<基准名>·<形态标签>"
        //     ⇒ 形态后缀不靠 LLM 自觉; 且同名形态条目不会被去重吞掉 (身份 = form_of + form_label)。
        name: z.string().describe('角色名; ★ 形态条目填【基准角色名】即可(代码层会忽略它, 按 form_of+form_label 拼成 <基准名>·<形态标签>), 形态标签填 form_label'),
        role: z.string().optional(),
        description: z.string().optional(),
        personality: z.string().optional(),
        // V3 character 治本扩面 (QA msg-20261010-006 ISSUE-023): permanent_traits 强制 5 维 enum 结构化对象
        //   LLM 输出 array of {category: 'age'|'face'|'hair'|'body'|'outfit', value: string} 强约束
        //   zod 拒绝任何不在 enum 内的 category, salvagePermanentTraits 兜底移到 description 字段
        permanent_traits: V3PermanentTraitsSchema.optional(),
        // permanent_outfit 自由 string 数组, max 50 字/项, max 10 项 (服装/装饰不限 enum)
        permanent_outfit: V3PermanentOutfitSchema.optional(),
        // ★ msg-20261214-006: 同一实体存在【可辨识形态】时的形态条目声明（拆成多条角色条目）
        //   · form_of = 基准实体名 (例: 画皮女) —— 形态条目用它归组, 也是去重依据的一半
        //   · form_label = 形态标签 (例: 鬼形态 / 人形态) —— 去重依据的另一半
        //   · form_switch_evidence = 剧本里的形态切换点原文 (例: 第22镜 披上人皮) —— 拆分判据 (a) 的证据
        //   ★ 不满足保守判据时, 代码层会把形态条目合并回基准条目 ⇒ 行为与拆分前一致
        // ★ msg-20261214-008: 字段说明写清【怎么填】+【例子】—— LLM 只看 schema 也会照着填
        form_of: z.string().optional().describe(
          '★ 只有【同一实体有可辨识的多种形态】时才填: 基准角色名(例 画皮女)。同一形态只出现一次 ⇒ 不要填。'
          + '★ 填了就等于告诉代码层"这个条目是某个角色的某个形态", 最终名字会由代码层拼成 <基准名>·<形态标签>。'),
        form_label: z.string().optional().describe(
          '★ 形态的短标签(例 鬼形态 / 人形态)。★ name 仍填基准角色名, 不要自己拼后缀。'),
        form_switch_evidence: z.string().optional().describe(
          '★ 剧本里【形态切换点】的原文片段(例: 第22镜 铜镜里是一张美人的脸)。★ 必填: 填了它代码层才认为该形态是"剧本里真的切换过"。'),
      })),
    }),
    execute: async ({ characters }) => {
      const ts = now()
      const results = { created: 0, merged: 0 }
      // ★ msg-20261214-006 (AC1/AC3): 形态拆分 —— LLM 提出的形态条目要过【保守判据】才拆成多个角色条目。
      //   (a) 每个形态条目都有【形态切换点证据】且互不相同 (b) 两侧外貌【显著互斥】; 任一条不满足 ⇒ 整组合并回基准条目。
      // ★ R2: 候选对象【携带原始字段】⇒ 后续不再按 name 回查来源（同名形态条目不会取成基准的 traits/description）
      const formCandidates = (characters || []).map((c: any) => ({
        ...c,
        name: String(c.name || '').trim(),
        formOf: c.form_of ?? null,
        formLabel: c.form_label ?? null,
        formSwitchEvidence: c.form_switch_evidence ?? null,
        traits: Array.isArray(c.permanent_traits) ? c.permanent_traits : null,
        description: c.description ?? null,
      }))
      // ★ PM 补充口径: 真实链路的映射抽成纯函数 —— 形态条目的名字由代码层拼 (LLM 填的 name 被忽略),
      //   形态条目的身份/去重依据 = form_of + form_label (与 LLM 是否拼名无关), 来源不按 name 回查 (同名不串档案)
      const effectiveResult = buildEffectiveCharacterEntries(formCandidates)
      // ★ msg-20261214-008 (AC2): 结局可观测 —— 区分『LLM 没提形态候选』与『候选被判据合并掉』,
      //   下次排查直接看这条日志, 不用再去翻 LLM 原始输出。
      const formOutcome = classifyFormSplitOutcome(effectiveResult)
      if (formOutcome !== 'split') {
        logTaskWarn('ExtractTool', 'character-form-split-outcome', {
          episodeId,
          dramaId,
          outcome: formOutcome,
          groups: effectiveResult.groups.map(g => ({ base: g.base, split: g.split, reason: g.reason })),
          merged: effectiveResult.merged.map(m => ({ name: m.name, reason: m.reason })),
          hint: formOutcome === 'no-candidates'
            ? '★ 本次提取【没有产出任何形态候选】⇒ 形态拆分没发生（剧本里没写清形态切换点, 或提示词没让 LLM 提 form_of/form_label）'
            : '★ 形态候选产出了但没通过保守判据 ⇒ 被合并回基准条目（看 merged 里的 reason）',
        })
      }
      for (const m of effectiveResult.merged) {
        logTaskWarn('ExtractTool', 'character-form-split-merged', {
          episodeId, dramaId, name: m.name, reason: m.reason,
          hint: '形态条目不满足保守拆分判据 ⇒ 合并回基准角色条目（与拆分前行为一致）',
        })
      }
      // 生效的角色条目: 名字按 <基准>·<形态> 拼 (AC3); 形态切换证据与形态特征写 description;
      // ★ permanent_traits 里『仅某段可见』这类剧情状态挪进 description (AC3: permanent_traits 只放永久外貌)
      const effectiveCharacters: any[] = effectiveResult.entries.map((e: any) => ({
        name: e.name,
        role: e.role,
        description: e.description,
        personality: e.personality,
        permanent_traits: e.permanent_traits,
        permanent_outfit: e.permanent_outfit,
      }))
      // ★ msg-20261217-006 (piweb 修改): 合并后【一条都不剩】时必须留 WARN —— 否则角色被静默吞掉无从发现。
      if ((characters || []).length > 0 && effectiveCharacters.length === 0) {
        logTaskWarn('ExtractTool', 'save-characters-empty-after-merge', {
          episodeId, dramaId,
          inputCount: characters.length,
          names: characters.map((c: any) => c.name).join(','),
          hint: 'LLM 给了角色, 但形态合并后一条都没剩下 ⇒ 提取会少人 (历史 bug: 只给形态条目+不满足拆分判据)',
        })
      }
      // 2026-10-12 sprint 43 FIX-4: 加 batchIndex / batchReason 帮排查 LLM 误判分批
      // batchIndex 0 表示首次 save, 1+ 表示 LLM 自我补救 (视为 bug 写 trace warn)
      const callIndex = (globalThis as any).__extractSaveCallIndex ?? 0
      ;(globalThis as any).__extractSaveCallIndex = callIndex + 1
      const batchReason = callIndex === 0 ? 'initial' : 'llm_self_rescue'
      if (callIndex > 0) {
        logTaskWarn('ExtractTool', 'save-characters-repeated', {
          episodeId, dramaId, batchIndex: callIndex, batchReason,
          names: characters.map(char => char.name).join(','),
          hint: 'LLM 把一次提取拆成多次 save_dedup_characters, prompt 已强化"严禁分批". 检查是否 LLM 输出截断 (extractor maxTokens 已 4096→8192)',
        })
      }
      logTaskProgress('ExtractTool', 'save-characters-begin', {
        episodeId,
        dramaId,
        batchIndex: callIndex,
        batchReason,
        names: characters.map(char => char.name).join(','),
      })

      for (const char of effectiveCharacters) {
        // V3 character 治本扩面 (QA msg-20261010-006 ISSUE-023):
        //   1. salvagePermanentTraits: 清洗 5 维 enum (LLM 输出 category 不在 enum → 整条移到 description + log)
        //   2. salvagePermanentOutfit: 限长截断 (max 50 字/项, max 10 项, 多余丢弃)
        //   3. appearancePermanent text 列保留 V2 拼接格式 (兼容老 data + 现有 image_prompt 注入逻辑)
        //      拼装格式: "trait_value | outfit | [fallback description]"
        const { permanent_traits: cleanTraits, fallbackDescription } =
          salvagePermanentTraits(char.permanent_traits, { dramaId, characterName: char.name })
        const cleanOutfit = salvagePermanentOutfit(char.permanent_outfit, { dramaId, characterName: char.name })
        const traitText = cleanTraits.map(t => `${t.category}: ${t.value}`).join(' | ')
        const outfitText = cleanOutfit.join(' | ')
        const assembledPermanent = [
          traitText,
          outfitText,
          fallbackDescription ? `[plot_state_fallback]: ${fallbackDescription}` : '',
        ].filter(Boolean).join(' / ')

        // description 字段: 如果 salvage 兜底有内容, 追加 fallback 后 (跟 appearancePermanent 同步)
        const finalDescription = fallbackDescription
          ? `${char.description || ''}${char.description ? ' / ' : ''}[plot_state_fallback]: ${fallbackDescription}`.trim()
          : (char.description || '')

        const existing = db.select().from(schema.characters)
          .where(eq(schema.characters.dramaId, dramaId)).all()
          .filter(c => !c.deletedAt)
          .find(c => c.name === char.name)

        if (existing) {
          // 已存在：合并信息，保留 ID
          db.update(schema.characters).set({
            role: char.role || existing.role,
            description: finalDescription || existing.description,
            // V3 5 维 enum 结构化数据持久化 (per-shot 拼接 source of truth)
            permanentTraits: cleanTraits.length ? JSON.stringify(cleanTraits) : existing.permanentTraits,
            permanentOutfit: cleanOutfit.length ? JSON.stringify(cleanOutfit) : existing.permanentOutfit,
            // appearancePermanent text 列继续维护 (兼容老 image_prompt 注入, 不破坏下游消费)
            appearancePermanent: assembledPermanent || existing.appearancePermanent || '',
            personality: char.personality || existing.personality,
            updatedAt: ts,
          }).where(eq(schema.characters.id, existing.id)).run()
          linkCharToEpisode(episodeId, existing.id)
          results.merged++
        } else {
          // 新增角色
          const res = db.insert(schema.characters).values({
            name: char.name,
            role: char.role || '',
            description: finalDescription,
            permanentTraits: cleanTraits.length ? JSON.stringify(cleanTraits) : null,
            permanentOutfit: cleanOutfit.length ? JSON.stringify(cleanOutfit) : null,
            appearancePermanent: assembledPermanent,
            personality: char.personality || '',
            dramaId,
            createdAt: ts,
            updatedAt: ts,
          }).run()
          const charId = Number(res.lastInsertRowid)
          linkCharToEpisode(episodeId, charId)
          results.created++
        }
      }

      // ★ msg-20261214-014 (AC7): 形态退化【对用户可见】—— 之前只进后端日志 (ep42 曾出现 0 形态而用户以为成功)
      //   ⇒ 工具回执的 message + 结构化字段都带上（前端/回执侧直接可读, 不必翻日志）。
      const formOutcomeNotice = formOutcome === 'split'
        ? ''
        : (formOutcome === 'no-candidates'
          ? '。★ 本次【未拆出形态条目】（没有产出任何形态候选）—— 剧本里没写清形态切换点, 或提取没提 form_of/form_label'
          : '。★ 本次【未拆出形态条目】（形态候选没通过保守判据, 已合并回基准角色条目）')
      const payload = {
        message: `角色保存完成：新增 ${results.created}，合并更新 ${results.merged}${formOutcomeNotice}`,
        ...results,
        form_split_outcome: formOutcome,
        form_split_notice: formOutcome === 'split' ? '' : '本次未拆出形态条目',
      }
      logTaskSuccess('ExtractTool', 'save-characters-complete', { episodeId, ...results })
      return payload
    },
  })

  // 6. 智能保存场景（按地点+时间段去重，与现有数据合并）
  const saveDedupScenes = createTool({
    id: 'save_dedup_scenes',
    description: 'Save extracted scenes with deduplication. Existing scenes (same location+time) are reused; new ones are created. All are linked to the current episode.',
    inputSchema: z.object({
      scenes: z.array(z.object({
        location: z.string(),
        time: z.string().optional(),
        prompt: z.string().optional(),
      })),
    }),
    execute: async ({ scenes }) => {
      const ts = now()
      const results = { created: 0, reused: 0 }
      logTaskProgress('ExtractTool', 'save-scenes-begin', {
        episodeId,
        dramaId,
        scenes: scenes.map(scene => `${scene.location}@${scene.time || ''}`).join(','),
      })

      for (const scene of scenes) {
        // 按地点+时间段精确匹配
        const existing = db.select().from(schema.scenes)
          .where(eq(schema.scenes.dramaId, dramaId)).all()
          .filter(s => !s.deletedAt)
          .find(s => s.location === scene.location && s.time === (scene.time || ''))

        if (existing) {
          // 已存在完全匹配的场景：直接关联
          linkSceneToEpisode(episodeId, existing.id)
          results.reused++
        } else {
          // 检查是否有同地点不同时段（保留现有，新增独立场景）
          const sameLocation = db.select().from(schema.scenes)
            .where(eq(schema.scenes.dramaId, dramaId)).all()
            .filter(s => !s.deletedAt)
            .find(s => s.location === scene.location)

          const res = db.insert(schema.scenes).values({
            dramaId,
            location: scene.location,
            time: scene.time || '',
            prompt: scene.prompt || scene.location,
            createdAt: ts,
            updatedAt: ts,
          }).run()
          const sceneId = Number(res.lastInsertRowid)
          linkSceneToEpisode(episodeId, sceneId)
          results.created++
        }
      }

      const payload = {
        message: `场景保存完成：新增 ${results.created}，复用已有 ${results.reused}`,
        ...results,
      }
      logTaskSuccess('ExtractTool', 'save-scenes-complete', { episodeId, ...results })
      return payload
    },
  })

  // 7. 智能保存关键道具（按 name + owner_character_id 去重）— 2026-09-10
  //    关键道具判据: 跨镜头反复出现 + 推动剧情 + 角色标志性 (信物/武器/随身工具/纪念品)
  //    不是: 纯场景装饰物(吧台/吊灯/椅子), 一次性物品(门铃响一下), 抽象概念
  const saveDedupProps = createTool({
    id: 'save_dedup_props',
    description: 'Save extracted key props with deduplication. Existing props (same name within same drama, optionally narrowed by owner_character) are merged/updated; new ones are created. All are linked to the current episode. Each prop must declare an owner_character (referenced by character name from extraction). IMPORTANT: each prop description/prompt must describe THE PROP OBJECT ONLY (material, shape, size, wear, markings, surface text) - no holder character name, no usage verbs (held/worn/carried/struck/gripped), no human body parts (hand/finger/arm/shoulder/face). Prop reference images must be clean single-object shots.',
    inputSchema: z.object({
      props: z.array(z.object({
        name: z.string(),
        type: z.string().optional(),                          // single=单一物, set=成套物
        description: z.string().optional(),                  // ★ msg-20261208-036: 外观详细描述【只写道具本体, 不写持有者】(材质/颜色/尺寸/状态/特殊标记); 不许写持有者角色名/使用动作(持有/佩戴/挑/敲击)/人体部位(手/肩/指/脸)
        prompt: z.string().optional(),                        // ★ msg-20261208-036: 图像生成 prompt【单个道具 + 道具本体 + 无人无手 + 纯色中性背景】(道具参考图); 不许写 held/worn/carried/struck/gripped 或 hand/finger/arm/shoulder/face
        owner_character: z.string().optional(),              // 归属于哪个角色 (角色名,会解析为 character_id)
        narrative_role: z.string().optional(),                // 信物 / 武器 / 随身工具 / 纪念品 / 服装配饰
        first_storyboard_number: z.number().optional(),      // 首次出现的镜头编号
        appearance_count: z.number().optional(),              // 在本集出现次数 (用于计算 appearance_weight)
      })),
    }),
    execute: async ({ props }) => {
      const ts = now()
      const results = { created: 0, merged: 0, skipped: 0 }
      logTaskProgress('ExtractTool', 'save-props-begin', {
        episodeId,
        dramaId,
        names: props.map(p => p.name).join(','),
      })

      // 先把所有角色加载到内存,按 name 查 id
      const allChars = db.select().from(schema.characters)
        .where(eq(schema.characters.dramaId, dramaId)).all()
        .filter(c => !c.deletedAt)
      const charByName = new Map(allChars.map(c => [c.name, c.id]))

      for (const prop of props) {
        // 解析 owner_character_id (可能为空,如旁白类道具)
        let ownerId: number | null = null
        if (prop.owner_character) {
          ownerId = charByName.get(prop.owner_character) ?? null
          if (ownerId === null) {
            logTaskProgress('ExtractTool', 'prop-owner-unknown', {
              propName: prop.name, ownerName: prop.owner_character,
            })
          }
        }

        // 按 name + owner_character_id 组合去重 (同项目同名道具分归属角色)
        // 降级匹配: 已存在同名但 owner 为 null (LLM 第一次漏填), 视为同一条
        const existing = db.select().from(schema.props)
          .where(eq(schema.props.dramaId, dramaId)).all()
          .filter(p => !p.deletedAt)
          .find(p => p.name === prop.name && (
            p.ownerCharacterId === ownerId ||
            (ownerId != null && p.ownerCharacterId == null)
          ))

        if (existing) {
          // 已存在: 合并, 保留 ID, 累加出现次数
          const newCount = (existing as any).appearanceCount
            ? (existing as any).appearanceCount + (prop.appearance_count || 1)
            : (prop.appearance_count || 1)
          db.update(schema.props).set({
            type: prop.type || existing.type,
            description: prop.description || existing.description,
            prompt: prop.prompt || existing.prompt,
            narrativeRole: prop.narrative_role || existing.narrativeRole,
            firstStoryboardNumber: prop.first_storyboard_number ?? existing.firstStoryboardNumber,
            appearanceCount: newCount,
            updatedAt: ts,
          }).where(eq(schema.props.id, existing.id)).run()
          // 计算 appearance_weight
          const weight = newCount >= 9 ? 'critical' : newCount >= 4 ? 'major' : 'minor'
          linkPropToEpisode(episodeId, existing.id, weight)
          results.merged++
        } else {
          // 新增
          const res = db.insert(schema.props).values({
            dramaId,
            name: prop.name,
            type: prop.type || 'single',
            description: prop.description || '',
            prompt: prop.prompt || prop.description || '',
            ownerCharacterId: ownerId,
            narrativeRole: prop.narrative_role || '道具',
            firstStoryboardNumber: prop.first_storyboard_number || null,
            appearanceCount: prop.appearance_count || 1,
            createdAt: ts,
            updatedAt: ts,
          } as any).run()
          const propId = Number(res.lastInsertRowid)
          const count = prop.appearance_count || 1
          const weight = count >= 9 ? 'critical' : count >= 4 ? 'major' : 'minor'
          linkPropToEpisode(episodeId, propId, weight)
          results.created++
        }
      }

      const payload = {
        message: `关键道具保存完成：新增 ${results.created}，合并更新 ${results.merged}，跳过 ${results.skipped}`,
        ...results,
      }
      logTaskSuccess('ExtractTool', 'save-props-complete', { episodeId, ...results })
      return payload
    },
  })

  return {
    readScriptForExtraction,
    readExistingCharacters,
    readExistingScenes,
    readExistingProps,
    saveDedupCharacters,
    saveDedupScenes,
    saveDedupProps,
  }
}
