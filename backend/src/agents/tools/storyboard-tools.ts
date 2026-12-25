/**
 * 分镜拆解 Agent 工具
 * 工厂函数模式 — 注入 episodeId + dramaId
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index'
// ★ msg-20261214-007: 单镜重生成的作用域/重复内容判定（纯函数）
import { findDuplicateShotId, resolveSingleShotUpdateScope } from '../../utils/single-shot-regen.js'
// ★ msg-20261214-005: 视频提示词的【缺席式否定】正向化（纯函数）
import { positivizeVideoText } from '../../utils/prompt-positivize.js'
// ★ msg-20261214-002: 重跑整集先清该集旧分镜 (replace_existing 语义) —— 清理只限该集 + 连带清关联行
import { resetEpisodeStoryboards } from '../../services/episode-storyboard-reset'
import { eq, and, isNull } from 'drizzle-orm'
import { now } from '../../utils/response'
import { logTaskProgress, logTaskSuccess, logTaskWarn } from '../../utils/task-logger'
import { getPresetByStyle, getStylePreset } from '../../services/negative-prompt-presets'
import { getCharacterAestheticTokens } from '../../constants/character-aesthetics'
// ★ msg-20261220-001: decideCharacterAestheticTokens = 逐角色非人豁免的【单一事实源】(image / video 两条链路共用)
import { decideCharacterAestheticTokens } from '../../utils/character-aesthetic-gate'
// Import scene intention analysis function and templates
import { analyzeSceneIntentionForScene } from '../scene-intention'
import { applyQualityChecklist } from '../../services/prompt-quality'
import { V3ShotDetailsItemSchema, salvageImagePromptPermanent, permanentToText, V3ImagePromptPermanentSchema } from '../../services/llm-schema-validator.js'
import { validateEventDensity } from '../../services/prompt-validation'
// Sprint 16 Bug-B: 补单镜头重拆路径漏掉的 dialogueInline (台词不写进 prompt, H3 不知道谁张嘴)
import { embedDialogueInline } from '../../utils/dialogue-timeline'
import { checkPromptSafety } from '../../services/prompt-safety'
import { autoFillSpeakerFromScript } from '../../utils/dialogue-parser'
import { INTENTION_TEMPLATES, type DramaticFunctionKey } from '../director-intent-templates'

/**
 * ★ [piweb] msg-20261222-007（单2）: image_prompt 组装去重 —— description 与 plot_state 常常是同一件事
 *   （实测『打斗』同款镜（旧集已删除，保留当时原文）：description="拦路者被推得连退两步，后背重重撞上土墙，手中单刀脱手掉在碎石地上弹了一下。"
 *     plot_state="拦路者被推退两步，后背撞上土墙，单刀脱手落地弹跳" ⇒ 拼出 "…弹了一下。。拦路者被推退两步…"）
 *   重复强调"结果"会让首帧更倾向画结果态。这里做保守去重：一方是另一方的子串（去标点后）就不再追加。
 */
function dedupePlotState(description: string, plotState: string): string {
  const norm = (t: string) => String(t || '').replace(/[\s，。,.、；;：:！!？?—\-…"'“”]/g, '')
  const d = norm(description)
  const p = norm(plotState)
  if (!p) return ''
  if (!d) return plotState
  if (d.includes(p) || p.includes(d)) return ''
  return plotState
}
// ★ [piweb] msg-20261222-006（单1）: 密度档规则只留共享表一处（本地副本已删）
import { SCENE_DENSITY_RULES as SHARED_SCENE_DENSITY_RULES, tightestDensityTier, DENSITY_RANK as densityRank } from '../../services/shot-duration-rules.js'
// Sprint 11 (PM msg-20261016-001 Task A + msg-20261016-002 R1/R2/R3):
//   以下函数从本文件抽出到共享模块, 供 V4 三步新链路 (storyboard-planner-service.ts) 共用。
//   本文件 (旧 agent 路径) 行为完全不变 —— 只把本地定义换成 import。
//   - ensureH3ThreePartPrompt: 移到 utils/h3-prompt.ts
//   - computeShotDuration / getHookMin / applySceneTransitionBonus /
//     buildFirstInSceneIndices / isCliffhangerScene / getEpisodeTargetSeconds /
//     convergeShotDurations: 移到 services/shot-duration.ts
import { ensureH3ThreePartPrompt } from '../../utils/h3-prompt.js'
import {
  computeShotDuration,
  // ★ msg-20261213-008 (AC4): 统一时长入口 (与 planner 路径同源)
  resolveShotDurationSec,
  // ★ msg-20261213-010: 向上取整到 3 秒 (时长取整口径)
  roundUpToSegment,
  getHookMin,
  applySceneTransitionBonus,
  buildFirstInSceneIndices,
  isCliffhangerScene,
  getEpisodeTargetSeconds,
  convergeShotDurations,
  // ★ Sprint 47 T5 (PM msg-20261115-188): 目标时长对齐实际 (target 允许跟着台词涨)
  alignEpisodeTargetDuration,
} from '../../services/shot-duration.js'
import {
  getBaselineFor,
  getDensityScale,
  getMoveScale,
  FALLBACK_DENSITY_SCALE,
  computeDialogueFloor,
  // ★ Sprint 47 T5: 台词 floor 的有效口径 (与收敛下界/T9 校验同一份常量)
  computeEffectiveDialogueFloor,
  countDialogueChars,
  SHORT_DIALOGUE_THRESHOLD,
  SHORT_DIALOGUE_MAX,
  VIDEO_MIN_DURATION,
  VIDEO_MAX_DURATION,
  HOOK_OPENING_MIN,
  HOOK_CLOSING_MIN,
  HOOK_CLIFFHANGER_MIN,
  CLIFFHANGER_TAGS,
  SCENE_TRANSITION_BONUS,
  DEFAULT_EPISODE_TARGET_SECONDS,
  EPISODE_TARGET_TOLERANCE,
  CLIMAX_BONUS_COEFFICIENT,
} from '../../constants/shot-type-baseline'
import {
  estimateTargetDuration,
} from '../../lib/episode-duration-estimator'
import {
  classifyEpisodeScenes,
  type EpisodeSceneData,
  type SceneTag,
} from '../../lib/scene-classifier'

// H3 三段式 video_prompt 的 5D 字段映射(对齐 backend/src/agents/index.ts storyboard_breaker DEFAULT_PROMPTS P4)
// planner 输出中文 / 自由文本,这里统一映射到 H3 英文 enum
// ★ msg-20261213-008: 五维映射表移到 backend/src/utils/h3-camera-params.ts (统一取值域)
//   —— planner/H3 路径也要用同一份, 才能机械校验『prompt 里的运镜 ↔ movement 字段』是否一致。
//   ★ 表内容逐字未改 (只补了『跟/tracking』与『带速度前缀』的归一, 见该文件), 本文件的行为不变。
import {
  H3_ANGLE_MAP,
  H3_DEPTH_BY_SHOT,
  H3_FOCAL_BY_SHOT,
  H3_SHOT_TYPE_MAP,
  resolveMovementEn,
} from '../../utils/h3-camera-params.js'


function syncStoryboardCharacters(storyboardId: number, characterIds: number[], dbx: any = db) {
  dbx.delete(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .run()

  const uniqueIds = [...new Set(characterIds.filter(Boolean))]
  if (!uniqueIds.length) return

  for (const characterId of uniqueIds) {
    dbx.insert(schema.storyboardCharacters).values({
      storyboardId,
      characterId,
    }).run()
  }
}

function getEpisodeSceneIds(episodeId: number) {
  return new Set(
    db.select().from(schema.episodeScenes)
      .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
      .map(link => link.sceneId),
  )
}

function getEpisodeCharacterIds(episodeId: number) {
  return new Set(
    db.select().from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
      .map(link => link.characterId),
  )
}

function validateStoryboardBindings(episodeId: number, sceneId: number | null | undefined, characterIds: number[] | undefined) {
  const episodeSceneIds = getEpisodeSceneIds(episodeId)
  const episodeCharacterIds = getEpisodeCharacterIds(episodeId)

  if (sceneId != null && !episodeSceneIds.has(sceneId)) {
    throw new Error(`scene_id ${sceneId} 不属于当前集`)
  }

  const invalidCharacterIds = (characterIds || []).filter(id => !episodeCharacterIds.has(id))
  if (invalidCharacterIds.length) {
    throw new Error(`character_ids 不属于当前集: ${invalidCharacterIds.join(', ')}`)
  }
}


export function createStoryboardTools(
  episodeId: number,
  dramaId: number,
  // ★ msg-20261214-007: 单镜重生成模式 ⇒ 限定【只能改被点的那一镜】(防 LLM 改到别的镜上 ⇒ 重复镜/镜序错位)
  options?: { singleShotTargetId?: number | null },
) {
  const singleShotTargetId = options?.singleShotTargetId ?? null
  // 预计算自动反词：按 drama.style 匹配一次，整个会话复用
  // 2026-09-23 PM msg-20260923-002 fix #2: 同时取 drama.characterAesthetic (角色美学独立维度)
  const [drama] = db.select({ style: schema.dramas.style, characterAesthetic: schema.dramas.characterAesthetic })
    .from(schema.dramas)
    .where(eq(schema.dramas.id, dramaId)).all()
  const autoNegativePrompt = getPresetByStyle(drama?.style).prompt
  const stylePreset = getStylePreset(drama?.style)
  const characterAestheticTokens = getCharacterAestheticTokens(drama?.characterAesthetic)

  const readStoryboardContext = createTool({
    id: 'read_storyboard_context',
    description: 'Read the screenplay, characters, and scenes for storyboard breakdown.',
    inputSchema: z.object({}),
    execute: async () => {
      const [ep] = db.select().from(schema.episodes)
        .where(eq(schema.episodes.id, episodeId)).all()
      if (!ep) return { error: 'Episode not found' }
      const script = ep.scriptContent || ep.content
      if (!script) return { error: 'Episode has no script' }

      const charLinks = db.select().from(schema.episodeCharacters)
        .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
      const sceneLinks = db.select().from(schema.episodeScenes)
        .where(eq(schema.episodeScenes.episodeId, episodeId)).all()

      const linkedCharacterIds = new Set(charLinks.map(link => link.characterId))
      const linkedSceneIds = new Set(sceneLinks.map(link => link.sceneId))

      const chars = db.select().from(schema.characters)
        .where(eq(schema.characters.dramaId, dramaId)).all()
      const scns = db.select().from(schema.scenes)
        .where(eq(schema.scenes.dramaId, dramaId)).all()
      const existingStoryboards = db.select().from(schema.storyboards)
        .where(eq(schema.storyboards.episodeId, episodeId)).all()

      const characters = chars
        .filter(c => !c.deletedAt)
        .filter(c => !linkedCharacterIds.size || linkedCharacterIds.has(c.id))
        // V2 治本 (msg-20261010-001): character 不再暴露 plot_state 字段, 返回只含 PERMANENT
        .map(c => ({
          id: c.id,
          name: c.name,
          role: c.role || '',
          description: c.description || '',
          appearancePermanent: c.appearancePermanent || '',
          personality: c.personality || '',
          voice_style: c.voiceStyle || '',
          image_url: c.imageUrl || '',
          reference_images: c.referenceImages || '',
        }))

      const scenes = scns
        .filter(s => !s.deletedAt)
        .filter(s => !linkedSceneIds.size || linkedSceneIds.has(s.id))
        .map(s => ({
          id: s.id,
          location: s.location,
          time: s.time,
          prompt: s.prompt || '',
          image_url: s.imageUrl || '',
          storyboard_count: s.storyboardCount || 0,
        }))

      // === Add scene intention analysis for director engine ===
      // Get all episode characters to use as context for each scene
      const episodeCharacters = chars.filter(c => !c.deletedAt);
      const characterNames = episodeCharacters.map(c => c.name);

      // Analyze intentions for each scene in parallel (fire and forget for speed)
      const enhancedScenes = await Promise.all(
        scenes.map(async (scene) => {
          try {
            // Analyze the dramatic intention of this scene
            const intentionResult = await analyzeSceneIntentionForScene({
              location: scene.location,
              time: scene.time,
              characters: characterNames.length > 0 ? characterNames : ['未知角色'],
              action: '',
              description: scene.prompt,
            });

            // Get the template for visual strategy guidance (includes cameraSpeed, shortDramaTips etc.)
            const template = INTENTION_TEMPLATES[intentionResult.function] || INTENTION_TEMPLATES['铺垫'];

            // Build intention object enriched with template data (cameraSpeed, shortDramaTips)
            const intention = {
              intention: intentionResult.intention,
              function: intentionResult.function,
              visualStrategy: intentionResult.visualStrategy,
              cameraSpeed: template.cameraSpeed || '',
              shortDramaTips: template.shortDramaTips || '',
              shotDensity: template.shotDensity,
              // @deprecated 仅 scene-intention.ts fallback 路径消费 (line 128 tmpl?.recommendedDuration), storyboard-tools 内部不读
              recommendedDuration: template.recommendedDuration,
            };

            return {
              ...scene,
              intention,
              intentionTemplate: template,
            };
          } catch (e) {
            console.warn(`Failed to analyze intention for scene ${scene.id}:`, e);
            const fallbackTemplate = INTENTION_TEMPLATES['铺垫'];
            const intention = {
              intention: '场景意图分析失败',
              function: '铺垫' as DramaticFunctionKey,
              visualStrategy: '请手动设定或稍后分析',
              cameraSpeed: fallbackTemplate.cameraSpeed || '',
              shortDramaTips: fallbackTemplate.shortDramaTips || '',
              shotDensity: fallbackTemplate.shotDensity,
              // @deprecated 仅 scene-intention.ts fallback 路径消费, storyboard-tools 内部不读
              recommendedDuration: fallbackTemplate.recommendedDuration,
            };
            return {
              ...scene,
              intention,
              intentionTemplate: fallbackTemplate,
            };
          }
        })
      );
      logTaskProgress('StoryboardTool', 'intentions-analyzed', {
        sceneCount: enhancedScenes.length,
      });
      // ==============================================

      const payload = {
        episode: {
          id: ep.id,
          title: ep.title,
          episode_number: ep.episodeNumber,
          description: ep.description || '',
        },
        script,
        characters,
        scenes: enhancedScenes, // Use enhanced scenes with intention data
        existing_storyboards: existingStoryboards
          .filter(sb => !sb.deletedAt)
          .map(sb => ({
            id: sb.id,
            shot_number: sb.storyboardNumber,
            title: sb.title || '',
            scene_id: sb.sceneId,
            character_ids: db.select().from(schema.storyboardCharacters)
              .where(eq(schema.storyboardCharacters.storyboardId, sb.id)).all()
              .map(link => link.characterId),
            shot_type: sb.shotType || '',
            duration: sb.duration || 0,
          })),
      }
      logTaskSuccess('StoryboardTool', 'read-context', {
        episodeId,
        dramaId,
        characters: characters.length,
        scenes: scenes.length,
        existingStoryboards: payload.existing_storyboards.length,
        scriptLength: script.length,
      })
      return payload
    },
  })

  const saveStoryboards = createTool({
    id: 'save_storyboards',
    description: 'Save generated storyboards. Replaces all existing storyboards for this episode by default (replace_existing=true, 先清空该集旧分镜再写入); 分批保存时后续批次传 replace_existing=false 表示追加不清旧镜.',
    inputSchema: z.object({
      // ★ msg-20261214-002: replace_existing 默认 true = 整集重跑语义(先清空该集旧分镜再写入);
      //   分批保存时【第一批 true、后续批次 false】(false = 追加, 不清旧镜) —— 同上游 v5.0.5。
      replace_existing: z.boolean().optional(),
      storyboards: z.array(z.object({
        shot_number: z.number(),
        title: z.string().optional(),
        shot_type: z.string().optional(),
        angle: z.string().optional(),
        movement: z.string().optional(),
        location: z.string().optional(),
        time: z.string().optional(),
        action: z.string().optional(),
        dialogue: z.string().nullish(),
        description: z.string().optional(),
        result: z.string().optional(),
        // ★ [piweb] msg-20261222-014: 三时点起势态（不声明 ⇒ zod strip ⇒ 落库 NULL）
        start_state: z.string().nullish(),
        atmosphere: z.string().optional(),
        image_prompt: z.string().optional(),
        video_prompt: z.string().optional(),
        bgm_prompt: z.string().optional(),
        sound_effect: z.string().optional(),
        negative_prompt: z.string().optional(),
        duration: z.number().optional(),
        scene_id: z.number().nullable().optional(),
        character_ids: z.array(z.number()).optional(),
      })),
    }),
    execute: async ({ storyboards, replace_existing: replaceExisting }) => {
      const ts = now()
      // 兜底 clamp duration 到 [4, 15] (MiniMax-H3 支持范围). Agent prompt 写了 5-15s
      // 但 LLM 不一定听话, 之前见过输出 2/3/20 直接报 400. Adapter 层也有 clamp 但不
      // 持久化, 这里直接 mutate 让 DB 落库就是规范的. 已有数据不会自动改, 需要重新拆解.
      let durationClamped = 0
      for (const sb of storyboards) {
        if (sb.duration != null) {
          const clamped = Math.max(4, Math.min(15, Math.floor(sb.duration)))
          if (clamped !== sb.duration) { sb.duration = clamped; durationClamped++ }
        }
      }
      logTaskProgress('StoryboardTool', 'save-begin', {
        episodeId,
        dramaId,
        count: storyboards.length,
        shotNumbers: storyboards.map(sb => sb.shot_number).join(','),
        durationClamped,
      })
      let totalDuration = 0
      const densityWarnings: Array<{ shot_number: number; density: string; suggestion: string; events: string[] }> = []
      const safetyWarnings: Array<{ shot_number: number; flagged: boolean; notes: any[] }> = []
      // ★ msg-20261214-002 (AC1/AC3/AC4): 清理 + 首批写入【同一事务】——
      //   中途失败不留『已清空但没写入』的空集 (AC3); 清理只针对该集 (AC2) 且连带清角色/道具关联行 (AC4)。
      //   ★ replace_existing 默认 true = 整集重跑语义(先清该集旧分镜); 分批保存时后续批次传 false = 追加。
      db.transaction((tx) => {
        if (replaceExisting !== false) resetEpisodeStoryboards(tx, episodeId)
        for (const sb of storyboards) {
          validateStoryboardBindings(episodeId, sb.scene_id, sb.character_ids)
          const cleanedImage = applyQualityChecklist(sb.image_prompt, 'image').cleaned
          const baseVideo = applyQualityChecklist(sb.video_prompt, 'video').cleaned
          // 2026-09-10: 兜底三段式,补齐缺失的 Overall soundscape / Non-diegetic music 段
          const cleanedVideo = ensureH3ThreePartPrompt(baseVideo, sb.sound_effect, sb.bgm_prompt)
          // 2026-09-10: 只对 integrated multimodal description 段做事件密度检查,
          //   避免 soundscape/music 描述里的句号被算成独立事件而误报 density
          const densityInput = cleanedVideo.split(/\n\n(?:Overall|non[\s_-]+diegetic)[\s_-]+(?:soundscape|music)[\s_-]*:/i)[0]
          const densityResult = validateEventDensity(densityInput)
          const safetyResult = checkPromptSafety(cleanedImage, 'image')
          const res = tx.insert(schema.storyboards).values({
            episodeId,
            storyboardNumber: sb.shot_number,
            title: sb.title, shotType: sb.shot_type,
            angle: sb.angle, movement: sb.movement,
            location: sb.location, time: sb.time,
            action: sb.action, dialogue: sb.dialogue,
            description: sb.description, result: sb.result,
            atmosphere: sb.atmosphere,
            imagePrompt: safetyResult.cleaned,
            videoPrompt: cleanedVideo,
            bgmPrompt: sb.bgm_prompt,
            soundEffect: sb.sound_effect,
            sceneId: sb.scene_id, duration: sb.duration || 10,
            negativePrompt: sb.negative_prompt || autoNegativePrompt,
            eventDensity: densityResult.density,
            eventList: densityResult.events.length ? JSON.stringify(densityResult.events) : '',
            promptOriginal: safetyResult.flagged ? sb.image_prompt : '',
            safetyFlagged: safetyResult.flagged ? 1 : 0,
            safetyNotes: safetyResult.notes.length ? JSON.stringify(safetyResult.notes) : '',
            createdAt: ts, updatedAt: ts,
          }).run()
          syncStoryboardCharacters(Number(res.lastInsertRowid), sb.character_ids || [], tx)
          totalDuration += sb.duration || 10
          if (densityResult.suggestion) {
            densityWarnings.push({
              shot_number: sb.shot_number,
              density: densityResult.density,
              suggestion: densityResult.suggestion,
              events: densityResult.events,
            })
          }
          if (safetyResult.flagged) {
            safetyWarnings.push({
              shot_number: sb.shot_number,
              flagged: true,
              notes: safetyResult.notes,
            })
          }
        }

        tx.update(schema.episodes)
          .set({ duration: Math.ceil(totalDuration / 60), updatedAt: ts })
          .where(eq(schema.episodes.id, episodeId)).run()
      })

      logTaskSuccess('StoryboardTool', 'save-complete', {
        episodeId,
        count: storyboards.length,
        totalDuration,
        densityWarnings: densityWarnings.length,
        safetyWarnings: safetyWarnings.length,
      })
      return {
        message: `Saved ${storyboards.length} storyboards`,
        count: storyboards.length,
        total_duration: totalDuration,
        density_warnings: densityWarnings,
        safety_warnings: safetyWarnings,
      }
    },
  })

  const updateStoryboard = createTool({
    id: 'update_storyboard',
    description: 'Update a specific storyboard shot.',
    inputSchema: z.object({
      storyboard_id: z.number(),
      title: z.string().optional(),
      shot_type: z.string().optional(),
      angle: z.string().optional(),
      movement: z.string().optional(),
      location: z.string().optional(),
      time: z.string().optional(),
      action: z.string().optional(),
      result: z.string().optional(),
      // ★ [piweb] msg-20261222-014: 三时点起势态（update_storyboard 必须能改，否则 zod strip）
      start_state: z.string().nullish(),
      atmosphere: z.string().optional(),
      image_prompt: z.string().optional(),
      video_prompt: z.string().optional(),
      bgm_prompt: z.string().optional(),
      sound_effect: z.string().optional(),
      description: z.string().optional(),
      dialogue: z.string().optional(),
      scene_id: z.number().nullable().optional(),
      character_ids: z.array(z.number()).optional(),
      duration: z.number().optional(),
    }),
    execute: async ({ storyboard_id, ...fields }) => {
      // ★ msg-20261214-007 (AC1): 作用域闸门 —— 增量(单镜重生成)模式下只允许改【被点的那一镜】。
      //   ★ 旧实现只限制了"暴露哪些工具", 没限制"能改哪一镜" ⇒ LLM 能把别的镜内容写进来 ⇒ 重复镜 + 镜序错位。
      if (singleShotTargetId) {
        const scope = resolveSingleShotUpdateScope({
          mode: 'incremental',
          targetStoryboardId: singleShotTargetId,
          requestedStoryboardId: storyboard_id,
        })
        if (!scope.allowed) {
          logTaskWarn('StoryboardTool', 'single-shot-update-out-of-scope', {
            episodeId,
            targetStoryboardId: singleShotTargetId,
            requestedStoryboardId: storyboard_id,
            reason: scope.reason,
            hint: '★ 单镜重生成只能改被点的那一镜 ⇒ 其它镜一律拒绝 (防重复镜/镜序错位)',
          })
          return { error: scope.reason }
        }
      }
      // 兜底 clamp duration (同 save_storyboards)
      if (fields.duration != null) {
        fields.duration = Math.max(4, Math.min(15, Math.floor(fields.duration)))
      }
      const [storyboard] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboard_id)).all()
      if (!storyboard) return { error: `Storyboard ${storyboard_id} not found` }
      // 单镜头增量时同样兜底: dialogue 缺前缀用 script_content 补回
      const [epRow] = db.select({ scriptContent: schema.episodes.scriptContent })
        .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
      const scriptContent = epRow?.scriptContent || ''
      logTaskProgress('StoryboardTool', 'update-begin', {
        episodeId,
        storyboardId: storyboard_id,
        fields: Object.keys(fields),
      })

      validateStoryboardBindings(
        episodeId,
        'scene_id' in fields ? fields.scene_id : storyboard.sceneId,
        'character_ids' in fields
          ? fields.character_ids
          : db.select().from(schema.storyboardCharacters)
              .where(eq(schema.storyboardCharacters.storyboardId, storyboard_id)).all()
              .map(link => link.characterId),
      )

      const updates: Record<string, any> = { updatedAt: now() }
      if ('title' in fields) updates.title = fields.title
      if ('shot_type' in fields) updates.shotType = fields.shot_type
      if ('angle' in fields) updates.angle = fields.angle
      if ('movement' in fields) updates.movement = fields.movement
      if ('location' in fields) updates.location = fields.location
      if ('time' in fields) updates.time = fields.time
      if ('action' in fields) updates.action = fields.action
      if ('result' in fields) updates.result = fields.result
      if ('atmosphere' in fields) updates.atmosphere = fields.atmosphere
      // ★ [piweb] msg-20261222-007（单2）: 改了内容字段就必须让 image_prompt 缓存失效 ——
      //   否则"手改某镜 → 重生成首帧"用的还是旧缓存（实测 image_prompt 只在显式传 image_prompt 时才更新）
      const contentTouched = ['description', 'result', 'action', 'start_state'].some(k => k in fields)
      if (contentTouched && !('image_prompt' in fields)) {
        updates.imagePrompt = null
        logTaskProgress('StoryboardTool', 'image-prompt-marked-stale', {
          episodeId, storyboardId: storyboard_id,
          touched: ['description', 'result', 'action', 'start_state'].filter(k => k in fields),
          hint: '内容字段变了 ⇒ image_prompt 置空, 下次按新规则重拼（避免旧结果态缓存继续生效）',
        })
      }
      if ('start_state' in fields) updates.startState = fields.start_state
      if ('image_prompt' in fields) {
        const cleanedImage = applyQualityChecklist(fields.image_prompt, 'image').cleaned
        const safetyResult = checkPromptSafety(cleanedImage, 'image')
        updates.imagePrompt = safetyResult.cleaned
        if (safetyResult.flagged) {
          updates.promptOriginal = fields.image_prompt
          updates.safetyFlagged = 1
          updates.safetyNotes = JSON.stringify(safetyResult.notes)
        } else {
          updates.safetyFlagged = 0
          updates.safetyNotes = ''
          updates.promptOriginal = ''
        }
      }
      if ('video_prompt' in fields) {
        const baseVideo = applyQualityChecklist(fields.video_prompt, 'video').cleaned
        // 2026-09-10: 兜底三段式,补齐缺失的 Overall soundscape / Non-diegetic music 段
        // sound_effect / bgm_prompt 用 fields 优先, 否则用 db 当前值
        const [curSb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboard_id)).all()
        const cleanedVideo = ensureH3ThreePartPrompt(
          baseVideo,
          fields.sound_effect ?? curSb?.soundEffect,
          fields.bgm_prompt ?? curSb?.bgmPrompt,
        )
        // 2026-09-10: 只对 integrated 段做事件密度检查 (避免 soundscape/music 描述里的句号被算成事件)
        const densityInput = cleanedVideo.split(/\n\n(?:Overall|non[\s_-]+diegetic)[\s_-]+(?:soundscape|music)[\s_-]*:/i)[0]
        const densityResult = validateEventDensity(densityInput)
        // Sprint 16 Bug-B (PM msg-20261020-072): 本路径漏了 dialogueInline。
        //   全量拆解路径 (saveStoryboards:1010) 一直有 ` 开口:'...'`, 单镜头重拆没有,
        //   产出的 video_prompt 不含台词 → H3 不知道谁张嘴, 配合 ref_audio 就是画面/声音错配。
        //   台词来源: 本次 fields 优先, 没传就用库里现值 (跟 soundEffect/bgmPrompt 同套路)。
        //   ⚠️ 事件密度仍按【嵌入前】的文本算 —— 台词本身是已知信息, 不该因为补上它就触发密度告警,
        //      那是 sprint-11/12 已验证过的逻辑, 不在本单改动范围。
        // ★ msg-20261214-005: 单镜重生成路径同样正向化
        updates.videoPrompt = embedDialogueInline(positivizeVideoText(cleanedVideo).text, fields.dialogue ?? curSb?.dialogue)
        updates.eventDensity = densityResult.density
        updates.eventList = densityResult.events.length ? JSON.stringify(densityResult.events) : ''
      }
      if ('bgm_prompt' in fields) updates.bgmPrompt = fields.bgm_prompt
      if ('sound_effect' in fields) updates.soundEffect = fields.sound_effect
      if ('description' in fields) {
        // ★ msg-20261214-007 (AC1/AC2): 新内容不得与【别的镜】重复 ⇒ 重复则不写描述(保留原内容)并告警。
        //   ★ 覆盖场景: 拆解新增镜(无对应剧本镜号)被"剧本第 N 镜"的内容顶替 ⇒ 那段内容正属于别的镜。
        if (singleShotTargetId) {
          const epShots = db.select({
            id: schema.storyboards.id,
            description: schema.storyboards.description,
          }).from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
          const dupOf = findDuplicateShotId({
            shots: epShots.map((r: any) => ({ id: Number(r.id), description: r.description })),
            targetStoryboardId: storyboard_id,
            description: fields.description,
          })
          if (dupOf) {
            logTaskWarn('StoryboardTool', 'single-shot-duplicate-content', {
              episodeId,
              storyboardId: storyboard_id,
              duplicateOfStoryboardId: dupOf,
              hint: '★ 新内容与本集另一镜重复 ⇒ 不写入描述(保留原内容), 不引入重复镜',
            })
          } else {
            updates.description = fields.description
          }
        } else {
          updates.description = fields.description
        }
      }
      if ('dialogue' in fields) updates.dialogue = autoFillSpeakerFromScript(fields.dialogue, scriptContent)
      if ('scene_id' in fields) updates.sceneId = fields.scene_id
      if ('duration' in fields) updates.duration = fields.duration
      db.update(schema.storyboards).set(updates).where(eq(schema.storyboards.id, storyboard_id)).run()
      if ('character_ids' in fields && fields.character_ids?.length) syncStoryboardCharacters(storyboard_id, fields.character_ids || [])
      logTaskSuccess('StoryboardTool', 'update-complete', {
        episodeId,
        storyboardId: storyboard_id,
        updatedFields: Object.keys(updates),
        characterIds: 'character_ids' in fields ? (fields.character_ids || []).join(',') : undefined,
      })
      return { message: `Storyboard ${storyboard_id} updated` }
    },
  })

  // 为宫格图生成整体提示词（分析选中镜头的描述，生成一个连贯的画格布局描述）
  const generateGridPrompt = createTool({
    id: 'generate_grid_prompt',
    description: '为宫格图生成整体画面描述。根据选中的镜头列表及其描述，生成一个连贯的宫格图提示词，用于一次性生成完整的宫格拼图。',
    inputSchema: z.object({
      shots: z.array(z.object({
        shot_number: z.number(),
        description: z.string(),
        shot_type: z.string().optional(),
        dialogue: z.string().nullish(),
      })),
      rows: z.number(),
      cols: z.number(),
      mode: z.string(), // 'first_frame' | 'first_last' | 'multi_ref'
    }),
    execute: async ({ shots, rows, cols, mode }) => {
      if (!shots.length) return { error: 'No shots provided' }
      logTaskProgress('StoryboardTool', 'grid-prompt-begin', {
        episodeId,
        shots: shots.length,
        rows,
        cols,
        mode,
      })

      if (mode === 'multi_ref') {
        const sb = shots[0]
        const payload = {
          grid_prompt: `${stylePreset.positiveShotTokens}，${sb.description}，4K分辨率，${rows}x${cols} 宫格统一风格参考图`,
          cell_prompts: shots.map(s => ({
            shot_number: s.shot_number,
            frame_type: 'reference',
            prompt: `${stylePreset.positiveShotTokens}，${s.description}，4K分辨率，统一风格`,
          })),
        }
        logTaskSuccess('StoryboardTool', 'grid-prompt-complete', { episodeId, cells: payload.cell_prompts.length, mode })
        return payload
      }

      if (mode === 'first_last') {
        const cellPrompts = []
        for (const s of shots) {
          cellPrompts.push({
            shot_number: s.shot_number,
            frame_type: 'first_frame',
            prompt: `${stylePreset.positiveShotTokens}，${s.description}，${s.shot_type || ''}，${rows}x${cols} 宫格风格统一`,
          })
          cellPrompts.push({
            shot_number: s.shot_number,
            frame_type: 'last_frame',
            prompt: `${stylePreset.positiveShotTokens}，${s.description}，${s.shot_type || ''}，${rows}x${cols} 宫格风格统一`,
          })
        }
        const payload = {
          grid_prompt: `${shots.length}个镜头首尾帧拼图，${shots.map(s => s.description).join(' | ')}，${stylePreset.positiveShotTokens}，${rows}行${cols}列风格统一`,
          cell_prompts: cellPrompts,
        }
        logTaskSuccess('StoryboardTool', 'grid-prompt-complete', { episodeId, cells: payload.cell_prompts.length, mode })
        return payload
      }

      // first_frame mode
      const cellPrompts = shots.slice(0, rows * cols).map(s => ({
        shot_number: s.shot_number,
        frame_type: 'first_frame',
        prompt: `${stylePreset.positiveShotTokens}，${s.description}，${s.shot_type || ''}，${rows}x${cols} 宫格风格统一`,
      }))
      const payload = {
        grid_prompt: `${shots.length}个镜头首帧拼图，${shots.map(s => s.description).join(' | ')}，${stylePreset.positiveShotTokens}，${rows}行${cols}列风格统一`,
        cell_prompts: cellPrompts,
      }
      logTaskSuccess('StoryboardTool', 'grid-prompt-complete', { episodeId, cells: payload.cell_prompts.length, mode })
      return payload
    },
  })

  // 供 storyboard_planner agent 调用：接收结构 plan，生成 17 字段并批量写入 DB
  const generateShotPrompts = createTool({
    id: 'generate_shot_prompts',
    description: '接收规划好的 shot_plan（结构字段），为每个镜头生成完整 17 字段 image_prompt / video_prompt / bgm_prompt / sound_effect / negative_prompt 并批量保存。replace_existing 默认 true = 整集重跑语义（先清空该集旧分镜再写入）；分批保存时后续批次传 false 表示追加不清旧镜。',
    inputSchema: z.object({
      // ★ msg-20261214-002: replace_existing 默认 true = 整集重跑语义(先清空该集旧分镜再写入);
      //   分批保存时【第一批 true、后续批次 false】(false = 追加, 不清旧镜) —— 同上游 v5.0.5。
      replace_existing: z.boolean().optional(),
      shot_plan: z.array(z.object({
        shot_number: z.number(),
        scene_id: z.number(),
        // nullable 风险字段: planner 输出 null 时不报 zod validation 错, 由 execute normalize 兜底
        // (2026-09-21 fix: 之前 .optional() 不接 null, planner 输出 null 时整个 tool call fail, history 反复重发 body 暴涨)
        // 2026-09-22 fix: LLM 在我加了 Batch A #3 character_ids 必填 prompt 后,
        //   把 JSON Schema 的 items 关键字当成数据输出成 {item: [...]} (89 次 Tool input validation failed 循环).
        //   preprocess 容错: 接受 array / object({item:[...]}) / null / undefined, 转换到标准 array.
        character_ids: z.preprocess(
          (v): number[] | null | undefined => {
            if (v === null || v === undefined) return null
            if (Array.isArray(v)) return v
            // LLM 把 schema items 误当字段名, 出现 {item: [...]} 或 {items: [...]}
            if (typeof v === 'object' && v !== null) {
              const obj = v as Record<string, any>
              if (Array.isArray(obj.item)) return obj.item
              if (Array.isArray(obj.items)) return obj.items
            }
            return null  // 其它形态 fallback null (zod .nullish 接受), 避免 zod error 触 retry 循环
          },
          z.array(z.number()).nullish()
        ),
        shot_type: z.string().nullish(),
        // angle/movement/action 也改 .nullish() (2026-09-21 ISSUE-006): 同 dialogue/description 一样会触发 zod validation fail + history 重发
        angle: z.string().nullish(),
        movement: z.string().nullish(),
        // action normalize 已存在 (见 execute 入口), schema 改 nullish 让其激活
        location: z.string().nullish(),
        time: z.string().nullish(),
        duration: z.number(),
        // action nullish (2026-09-21 ISSUE-007): 上一 commit (610610d) 注释和 commit message 都声明改了 action 但漏改,
        // 这次补上. normalize 那行 action: sp.action ?? '' 之前是 dead code, 现在激活
        action: z.string().nullish(),
        dialogue: z.string().nullish(),
        description: z.string().nullish(),
        result: z.string().nullish(),
        atmosphere: z.string().nullish(),
        intent_function: z.string().nullish(),
        // V3 治本 (PM msg-20261010-002): image_prompt_permanent 从 string 升级为 5 维 enum 结构化对象
        //   字段: character_traits: [{category: 'age'|'face'|'hair'|'body'|'outfit', value}],
        //         scene_aesthetic: [string], shot_type_ref: '全景'|'中景'|'近景'|'特写', angle, movement
        //   LLM 想写 '深爱豆豆胜过自己' 会因没匹配 enum 被 Mastra zod reject 自动 retry。
        // image_prompt_plot_state / video_prompt_* 仍是 string (V2 设计的剧情瞬时自由描述)。
        image_prompt_permanent: V3ImagePromptPermanentSchema.nullish(),
        image_prompt_plot_state: z.string().nullish(),
        video_prompt_permanent: z.string().nullish(),
        video_prompt_plot_state: z.string().nullish(),
      })),
    }),
    execute: async ({ shot_plan, replace_existing: replaceExisting }) => {
      // normalize nullable → 默认值, 防 null 字符串拼进 prompt + map() TypeError
      // (2026-09-21 fix: 上 schema 改 nullish 后必须配此兜底, 否则 null 字符串会进 prompt 出图乱)
      const safeShotPlan = shot_plan.map(sp => ({
        ...sp,
        character_ids: Array.isArray(sp.character_ids) ? sp.character_ids : [],
        shot_type: sp.shot_type ?? '中景',
        angle: sp.angle ?? '',
        movement: sp.movement ?? '',
        location: sp.location ?? '',
        time: sp.time ?? '',
        action: sp.action ?? '',
        dialogue: sp.dialogue ?? '',
        description: sp.description ?? '',
        result: sp.result ?? '',
        atmosphere: sp.atmosphere ?? '',
        intent_function: sp.intent_function ?? '铺垫',
        // V3 治本 (msg-20261010-002): image_prompt_permanent 默认 null (结构化对象, V2 free-text string 已废弃)
        image_prompt_permanent: sp.image_prompt_permanent ?? null,
        image_prompt_plot_state: sp.image_prompt_plot_state ?? '',
        video_prompt_permanent: sp.video_prompt_permanent ?? '',
        video_prompt_plot_state: sp.video_prompt_plot_state ?? '',
      }))
      // ★ msg-20261214-002: 整集重跑默认【先清该集旧分镜】(replace_existing 默认 true)
      //   ⇒ 之前这里没传 keepExisting, 默认 true ⇒ 旧镜保留 + 新镜追加 ⇒ 重跑后旧镜残留。
      return runGenerateShotPrompts({ episodeId, dramaId, shot_plan: safeShotPlan, characterAestheticTokens, keepExisting: replaceExisting === false })
    },
  })

  return { readStoryboardContext, saveStoryboards, updateStoryboard, generateGridPrompt, generateShotPrompts }
}

// ── Phase 2 时长决策 helper functions (msg-20260920-003) ──────────────
// 不混入主循环, 每个函数独立可测. 上游常量: ../../constants/shot-type-baseline.ts

// ── Phase 2 helper functions 结束 ──────────────────────────────

/**
 * 直接调用（不走 LLM）：将 shot_plan 批量生成 prompt 并写入 DB。
 * 供 /agent/storyboard_breaker/execute 路由使用，绕过 agent 推理层。
 * @param keepExisting 是否保留已有 storyboards（默认 true，只追加/更新；设为 false 才全量覆盖）
 */
export async function runGenerateShotPrompts(params: {
  episodeId: number
  dramaId: number
  shot_plan: Array<{
    shot_number: number
    scene_id: number
    character_ids: number[]
    shot_type: string
    angle: string
    movement: string
    location: string
    time: string
    duration: number
    action: string
    dialogue?: string
    description: string
    result: string
    atmosphere: string
    intent_function: string
    // 修:planner 之前不输出这两字段,音效/配乐段只能 'none' 兜底 — 现在 planner 直出,code 侧优先用
    sound_effect?: string
    bgm_prompt?: string
    // V3 治本 (PM msg-20261010-002): image_prompt_permanent 改为 5 维 enum 结构化对象 (V2 free-text string 已废弃)
    image_prompt_permanent?: z.infer<typeof V3ImagePromptPermanentSchema> | null
    image_prompt_plot_state?: string
    video_prompt_permanent?: string
    video_prompt_plot_state?: string
  }>
  keepExisting?: boolean
  onProgress?: (progress: { shot: number; total: number; status: string }) => void
  // 2026-09-23 PM msg-20260923-002 fix #2: 角色美学独立维度 token (从 createStoryboardTools 顶部预计算后传入)
  characterAestheticTokens?: string
}): Promise<{ count: number; total_duration: number; density_warnings: number; safety_warnings: number }> {
  const { episodeId, dramaId, shot_plan, keepExisting = true, onProgress, characterAestheticTokens = '' } = params
  const ts = now()
  logTaskProgress('StoryboardTool', 'generate-shot-prompts-begin', {
    episodeId,
    dramaId,
    count: shot_plan.length,
    keepExisting,
  })

  // 读取 drama 风格 + 角色 + 场景
  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, dramaId)).all()
  const autoNegativePrompt = getPresetByStyle(drama?.style).prompt
  const stylePreset = getStylePreset(drama?.style)
  // 取 episode.script_content 当 dialogue speaker 反查源
  // commit 08c3dba 引入回归: planner 不带 speaker 前缀, 用这里兜底
  const [episodeRow] = db.select({ scriptContent: schema.episodes.scriptContent })
    .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  const scriptContent = episodeRow?.scriptContent || ''

  const chars = db.select().from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt))).all()
  const scenes = db.select().from(schema.scenes)
    .where(and(eq(schema.scenes.dramaId, dramaId), isNull(schema.scenes.deletedAt))).all()
  const charMap = new Map(chars.map(c => [c.id, c]))
  const sceneMap = new Map(scenes.map(s => [s.id, s]))

  // ── H3 感知 ──
  const videoConfigs = db.select({ label: schema.aiServiceConfigs.name, provider: schema.aiServiceConfigs.provider })
    .from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, 'video'))
    .orderBy(schema.aiServiceConfigs.priority)
    .all()
  const lockedVideoLabel = videoConfigs[0]?.label || ''
  const isH3 = /H3|minimax/i.test(lockedVideoLabel)

  // ★ msg-20261214-002 (AC1/AC3/AC4): 该集的清理【移进落库事务】—— 与首批写入原子,
  //   中途失败不留『已清空但没写入』的空集 (AC3); 清理只限该集 (AC2) 且连带清角色/道具关联行 (AC4)。

  // Phase 2 准备: episode 目标时长
  //   firstInSceneIndices 必须在 P3 stable sort 之后算 (QA ISSUE-008 修, 2026-09-22):
  //   sort 改变 shot_plan 数组顺序, 如果先算 firstInSceneIndices, 主循环里
  //   firstInSceneIndices.has(i) 用的 i 是 sort 后的 idx, 但集合是 sort 前的 idx → stale,
  //   漏 +0.5s 场景过渡 bonus (SCENE_TRANSITION_BONUS)
  const episodeTargetSeconds = getEpisodeTargetSeconds(episodeId)

  // 2026-09-22 P3 修: scene_id 单调性校验 + 合法性校验
  //   合法性: scene_id 必须在 readStoryboardContext 返回的 scene 集合里 (planner hallucination 硬错, throw)
  //   单调性: 同 scene 必须连续, 不允许拆分中间夹其它 scene. 旧版本 throw → planner retry (浪费 290s).
  //          新版本 auto-fix: stable sort + warning log. 99% 短剧情况下等价于 planner 想要的效果.
  //          真正闪回剧本需要升级方案 B (group first-appearance non-decreasing), 当前用不到.

  // (a) 合法性 throw: hallucinated scene_id 必须 retry
  const validSceneIds = new Set(scenes.map(s => s.id))
  for (const sp of shot_plan) {
    if (!validSceneIds.has(sp.scene_id)) {
      throw new Error(
        `非法 scene_id=${sp.scene_id} (镜 ${sp.shot_number}),不在剧本场景集合 [${[...validSceneIds].join(',')}]中. ` +
        `禁止凭空创造新 scene_id (planner system prompt 硬约束).`
      )
    }
  }

  // (b) 单调性 stable sort: 同 scene_id 保持原相对顺序, 不同 scene_id 按 scene_id 升序
  const _wasReordered = !shot_plan.every((sp, i) => i === 0 || sp.scene_id >= shot_plan[i - 1].scene_id)
  if (_wasReordered) {
    // 收集违规点用于 warning log
    const violations: Array<{ shot: number; prevSceneId: number; gotSceneId: number }> = []
    for (let i = 1; i < shot_plan.length; i++) {
      if (shot_plan[i].scene_id < shot_plan[i - 1].scene_id) {
        violations.push({
          shot: shot_plan[i].shot_number,
          prevSceneId: shot_plan[i - 1].scene_id,
          gotSceneId: shot_plan[i].scene_id,
        })
      }
    }
    // stable sort: sort + 同 scene_id 保持原相对顺序
    shot_plan.sort((a, b) => a.scene_id - b.scene_id)
    console.warn(
      `[P3 auto-fix] shot_plan scene_id 不单调, 已 stable sort. 违规数=${violations.length}, ` +
      `前 3 个: ${violations.slice(0, 3).map(v => `镜${v.shot}: ${v.prevSceneId}→${v.gotSceneId}`).join('; ')}. ` +
      `如需保持 planner 原序 (闪回剧本), 升级到方案 B (group first-appearance non-decreasing).`
    )
  }

  // QA ISSUE-008 fix (2026-09-22): sort 之后重算 firstInSceneIndices, 否则 stale
  const firstInSceneIndices = buildFirstInSceneIndices(shot_plan)

  // Step 3.G: scene-classifier 算 climax 标签 (Step 2.F) → computeShotDuration climax bonus
  //   流程: 取 episode 所有 storyboards 解析 sceneIntention JSON → 按 scene_id 聚合 intentionFunction
  //     → 组装 EpisodeSceneData[] → classifyEpisodeScenes 3-vote → Map<scene_id, SceneTag>
  //   后续 loop 里 sp.scene_id 查表得到 sceneTag 传给 computeShotDuration.
  const storyboardsForClf = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId)).all()
  const intentionByScene = new Map<number, DramaticFunctionKey>()
  for (const sb of storyboardsForClf) {
    if (sb.sceneId == null) continue
    if (sb.sceneIntention && !intentionByScene.has(sb.sceneId)) {
      try {
        const parsed = JSON.parse(sb.sceneIntention) as { function?: string }
        if (parsed.function) {
          intentionByScene.set(sb.sceneId, parsed.function as DramaticFunctionKey)
        }
      } catch { /* malformed sceneIntention JSON, skip */ }
    }
  }
  const episodeScenesForClf: EpisodeSceneData[] = scenes
    .filter(s => s.episodeId === episodeId)
    .sort((a, b) => a.id - b.id)  // chronological order for position-based 3-vote
    .map(s => ({ ...s, intentionFunction: intentionByScene.get(s.id) }))
  const sceneClimaxTags = classifyEpisodeScenes(episodeScenesForClf)
  const sceneTagMap = new Map<number, SceneTag>(
    episodeScenesForClf.map((s, idx) => [s.id, sceneClimaxTags[idx]])
  )

  // 2026-09-22 P2+P4 修: scene 密度软联动约束 (单镜下限 + Σ 区间)
  //   planner 不强制镜数, 但每场景的总时长 + 单镜时长受 density 约束
  //   违反 → 抛错让 planner retry
  //   ★ [piweb] msg-20261222-006（单1）: 【删掉本地那张表】——
  //     本地旧值 (Σ 上限 25/35/50) 与共享表 (70/80/90, Sprint 48 T1 为治"台词被截断"放宽过) 不一致 ⇒
  //     两处维护同一规则必然漂移（体检单同型问题）。现在统一用 shot-duration-rules.ts 的共享表。

  // 按 scene_id 分组统计 shot_plan (此时 shot_plan 原始 duration, 不是 clamp 后的)
  type SceneStat = { density: string; totalDuration: number; count: number; minMirror: number }
  // ★ [piweb] msg-20261222-006（单1）: 密度档 = 本场【最紧的一档】（原来只取 sceneIntention 的单一功能）
  //   —— 与 shot-duration.ts 同一口径（tightestDensityTier），两条路径不再各写一份。
  const densityOfFn = (fn: string | null | undefined): 'low' | 'medium' | 'high' | null => {
    if (!fn) return null
    const d = INTENTION_TEMPLATES[fn as DramaticFunctionKey]?.shotDensity
    return (d as 'low' | 'medium' | 'high') || null
  }
  const sceneStats2 = new Map<number, SceneStat>()
  for (const sp of shot_plan) {
    const fn = (sp as any).intent_function || intentionByScene.get(sp.scene_id)
    const density = tightestDensityTier([densityOfFn(fn), densityOfFn(intentionByScene.get(sp.scene_id))], 'medium')
    const cur = sceneStats2.get(sp.scene_id) || { density, totalDuration: 0, count: 0, minMirror: Infinity }
    // 场景内取最紧档（同一 scene 的多个镜可能功能不同）
    if (densityRank[density] > densityRank[cur.density as keyof typeof densityRank]) cur.density = density
    cur.totalDuration += sp.duration || 10
    cur.count++
    cur.minMirror = Math.min(cur.minMirror, sp.duration || 10)
    sceneStats2.set(sp.scene_id, cur)
  }

  const violations: string[] = []
  for (const [sceneId, stats] of sceneStats2) {
    const rule = SHARED_SCENE_DENSITY_RULES[stats.density as keyof typeof SHARED_SCENE_DENSITY_RULES]
    if (!rule) continue
    if (stats.minMirror < rule.minMirror) {
      violations.push(`scene ${sceneId}(${stats.density}): 单镜下限违反, 最小单镜=${stats.minMirror}s < 阈值 ${rule.minMirror}s`)
    }
    if (stats.totalDuration < rule.sceneMinTotal) {
      violations.push(`scene ${sceneId}(${stats.density}): Σ 时长过短=${stats.totalDuration}s < 阈值 ${rule.sceneMinTotal}s`)
    }
    if (stats.totalDuration > rule.sceneMaxTotal) {
      violations.push(`scene ${sceneId}(${stats.density}): Σ 时长过长=${stats.totalDuration}s > 阈值 ${rule.sceneMaxTotal}s`)
    }
  }
  if (violations.length > 0) {
    throw new Error(
      `scene 密度软联动约束违反 (P2+P4 校验失败): ${violations.join('; ')}. ` +
      `低密度场景应切 2-3 个长镜(≥8s/个), medium 应 4-6 镜 ≥5s, high 应 3-5 镜 ≥3s. Σ 时长也应在区间内.`
    )
  }

  let totalDuration = 0
  const densityWarnings: Array<{ shot_number: number; density: string; suggestion: string; events: string[] }> = []
  const safetyWarnings: Array<{ shot_number: number; flagged: boolean; notes: any[] }> = []

  // ★ msg-20261214-002 (AC1/AC3/AC4): 清理 + 首批写入【同一事务】(AC3 原子; 只清该集 + 关联行)
  db.transaction((tx) => {
    if (!keepExisting) resetEpisodeStoryboards(tx, episodeId)
    for (const [i, sp] of shot_plan.entries()) {
      validateStoryboardBindings(episodeId, sp.scene_id, sp.character_ids)
      const scene = sceneMap.get(sp.scene_id)
      const charRefs = sp.character_ids.map(id => charMap.get(id)).filter((c): c is NonNullable<typeof c> => !!c)

      // 五因子粒度模型 (Phase 2 msg-20260920-003): 景别 baseline × 密度系数 × 运镜系数
      //   → dialogueFloor clamp → [VIDEO_MIN, VIDEO_MAX] 安全网
      //   旧逻辑 (密度 clamp 到区间) 已废弃, 密度现在是 scale 系数不是 range
      // Step 3.G: 取 scene-classifier 标签 (fallback 'normal' 表示 scene_id 不在 episode 场景表)
      const sceneTag = sceneTagMap.get(sp.scene_id) ?? 'normal'
      // ★ msg-20261213-008 (AC4): 走【统一时长入口】—— 与整集拆解 (planner) 同一把尺子。
      //   ★ 密度来源 = intent_function → INTENTION_TEMPLATES[fn].durationCoefficient (两条路径同源, 不各写一份)。
      //   ★ 旧口径 computeShotDuration(sp, intentTemplate, sceneTag) 的算法一字未改, 只是入口统一了。
      const unifiedDuration = resolveShotDurationSec({
        shot_type: sp.shot_type,
        movement: sp.movement,
        dialogue: sp.dialogue,
        intent_function: sp.intent_function,
        sceneTag,
      })
      let candidate = unifiedDuration.seconds
      // 场景过渡 bonus (O2)
      candidate = applySceneTransitionBonus(candidate, firstInSceneIndices.has(i))
      // [VIDEO_MIN_DURATION, VIDEO_MAX_DURATION] 终极安全网 (video API 硬约束)
      // ★ msg-20261213-010 (AC1): 这里是【落库前的最后一步】⇒ 在此向上取整到 3 秒的整数倍
      //   (与 H3 的 3 秒时间轴分段对齐: duration ÷ 3 = 整数, 末段不留半截); 下限 4 → 6。
      sp.duration = roundUpToSegment(Math.max(VIDEO_MIN_DURATION, Math.min(VIDEO_MAX_DURATION, candidate)))

      // V2 治本 (PM msg-20261010-001): 角色外观兜底 — 拼接源头只读 PERMANENT 列
      //   字段优先级: appearancePermanent > description > personality > role fallback
      //   ❌ 不再读 c.appearance (Sprint 1 后被 manual migration DROP/RENAME)
      //   ❌ 不再读 c.appearancePlotState (V2 治本后从 character 表彻底移除, plot_state 改存 storyboards.image_prompt_plot_state)
      //   ✅ 物理保险: 即便 LLM 漏填 sp.image_prompt_permanent, code 仍注入 character.appearance_permanent 头标
      //   ✅ plot_state 来源: sp.image_prompt_plot_state (planner LLM 在 shot JSON 中输出)
      const charDesc = charRefs.map(c => {
        const look = c.appearancePermanent ||
          c.description ||
          c.personality ||
          (() => {
            const roleLower = (c.role || c.name || '').toLowerCase()
            if (roleLower.includes('男') || roleLower.includes('man') || roleLower.includes('male')) return '男性'
            if (roleLower.includes('女') || roleLower.includes('woman') || roleLower.includes('female')) return '女性'
            return '人物'
          })()
        // ★ msg-20261208-029: 非人角色豁免 (默认关) —— 标记为非人的角色不注入角色美学正向 token。
        //   ★ msg-20261220-001: 豁免判定抽成【共用判定】(decideCharacterAestheticTokens) ——
        //     image / video 两条链路都调它 (别在两条链路里各写一份内联的非人判断)。
        //   ★ 两侧的 escape 行为保持原样 (image 侧不 escape / video 侧 escapeXml) —— 本判定只管【要不要注入 token】。
        const aesthetic = decideCharacterAestheticTokens(characterAestheticTokens, c.isNonHuman, c.name)
        // ★ msg-20261220-001 AC6: 被豁免时留一行 flow-log (角色名 + 链路 + 被豁免的 token) ⇒ 排查不用读代码。
        if (aesthetic.reason === 'character-marked-non-human' && characterAestheticTokens) {
          logTaskWarn('StoryboardTool', 'nonhuman-aesthetic-exempted', {
            character: c.name, chain: 'image', tokens: characterAestheticTokens,
          })
        }
        return `${c.name}永久外貌(年龄/脸型/发色/体型/服装,仅参考角色立绘,不重复 plot 道具/高潮动作):${look}${aesthetic.tokens ? '，' + aesthetic.tokens : ''}`
      }).join('；')

      // 场景参考图
      const sceneImgRef = scene?.imageUrl ? `参考图:场景[${scene.location} · ${scene.imageUrl}]，` : ''
      // H3 感知 hint
      const h3ImageHint = isH3
        ? '下游视频模型:H3 — 此图为分镜首/尾帧参考；构图需稳定单一主体+半身/全身景别+自然光影+与本集画风一致;避免极端运镜、动作模糊、文字水印、多余人物。'
        : ''
      const sceneLight = scene?.prompt
        ? `场景:${scene.location}${scene.time}，${scene.prompt}`
        : `地点:${sp.location}，时间:${sp.time}`
      // V3 治本 (PM msg-20261010-002): imagePrompt 拼接顺序 — 角色永久外貌 + 场景环境 +
      //   LLM 输出的 5 维 enum 结构化对象 (salvageImagePromptPermanent 清洗 enum 边界外的字符) +
      //   LLM 输出的 plot_state 段 (V2 free-text string) +
      //   V3 fallback 时 salvage 移到 plot_state 的内容 (拼到 llmPlotState 后面)
      const { imagePromptPermanent: cleanedPermanent, plotState: salvagePlotState } =
        salvageImagePromptPermanent(sp.image_prompt_permanent, { episodeId, shotNumber: sp.shot_number })
      const llmPermanentText = cleanedPermanent ? permanentToText(cleanedPermanent) : ''
      const llmPlotState = `${sp.image_prompt_plot_state?.trim() || ''}${salvagePlotState ? (sp.image_prompt_plot_state ? ' | ' : '') + salvagePlotState : ''}`
      const plotStateDedup = dedupePlotState(String(sp.description || ''), llmPlotState)
      const imagePrompt = `${charDesc}。${sceneImgRef}${sceneLight}。${llmPermanentText}${llmPermanentText ? '。' : ''}${sp.description}。${plotStateDedup}${plotStateDedup ? '。' : ''}${stylePreset.positiveShotTokens}，${sp.atmosphere || ''}，${h3ImageHint}no text, no watermark`
      if (!plotStateDedup && llmPlotState) {
        logTaskProgress('StoryboardTool', 'plot-state-deduped', {
          episodeId, shotNumber: sp.shot_number,
          hint: 'image_prompt 里 plot_state 与 description 重复 ⇒ 已跳过追加（防首帧被双重强调结果态）',
        })
      }

      // H3 三段式 video_prompt 构造(对齐 backend/src/agents/index.ts storyboard_breaker DEFAULT_PROMPTS):
      //   1) Integrated multimodal description + 5D(景别/焦距/运镜/景深/视角) + 时间戳 <n>X-Ys</n>(s 缩写)
      //   2) Overall soundscape — 无 diegetic 音效时显式 'none'
      //   3) Non-diegetic music — 缺省用 atmosphere 兜底,无则 'none'
      const escapeXml = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

      const shotTypeEn = H3_SHOT_TYPE_MAP[sp.shot_type] || 'MS'
      const movementEn = resolveMovementEn(sp.movement)
      const angleEn = H3_ANGLE_MAP[sp.angle] || 'eye-level'
      const focal = H3_FOCAL_BY_SHOT[shotTypeEn] || '50mm(中焦)'
      const depth = H3_DEPTH_BY_SHOT[shotTypeEn] || 'standard f/4'

      const durationSec = sp.duration || 10
      const segments = Math.ceil(durationSec / 3)
      const segs = Array.from({ length: segments }, (_, i) => {
        const start = i * 3
        const end = Math.min((i + 1) * 3, durationSec)
        return `<n>${start}-${end}s</n>`  // 修 commit 1f1b944 P1: 秒 → s 缩写
      }).join('')


      const dialogueInline = sp.dialogue ? ` 开口:'${escapeXml(sp.dialogue)}'` : ''
      const resultInline = sp.result ? ` Ends with ${sp.result}.` : ''
      // 角色 6 维外貌注入 — 对齐 planner prompt 5 规则「video_prompt 中提到角色时必须复制 6 维描述」,
      //   之前只 imagePrompt 注入了 ${charDesc}, videoPrompt 漏了, H3 模型只能靠 first_frame 参考图保持一致性 → 换脸/换体型
      //   修复: integrated 段开头插入 charRoles (角色名 + 外貌), 让 H3 模型在动起来之前明确知道角色长什么样
      // 注意: 用 escapeXml 转义以防 character.appearance_permanent 里有 < / > / ' 等特殊字符 (V2 治本 msg-20261010-001)
      // QA ISSUE-003 (msg-20260920-006): charRefs 为空时 charRoles='', integrated 开头会变
      //   '延续上一镜末帧构图. . ${segs}...', 多一个 '. ', 格式丑但不崩.
      //   修复: 用 charRolesPrefix 判断, 空时不加这个 '. '
      // 2026-09-24 PM msg-20260924-002: 镜头图 videoPrompt 拼接 — 永久外貌 (PERMANENT) + 按 sp.intent_function 拼剧情态 (PLOT_STATE)
      //   字段优先级: appearancePermanent > appearance (deprecated 兼容) > description > personality
      //   plot_state JSON parse 失败 → fallback 只用 PERMANENT (不影响生图)
      // V2 治本 (PM msg-20261010-001): 跟 imagePrompt 同源 — 角色外观兜底只读 PERMANENT 列
      //   不再读 c.appearance / c.appearancePlotState (两列都已 DROP/RENAME)
      //   plot_state 来源改走 sp.video_prompt_plot_state (planner LLM 输出)
      const charRoles = charRefs.map(c => {
        const look = c.appearancePermanent || c.description || c.personality || '人物'
        // ★ msg-20261220-001: video 侧补上与 image 侧【同一个】非人豁免判定 (共用判定, AC3) ——
        //   改动前这条链路没有 isNonHuman 判断 ⇒ 非人角色在视频提示词里照样被注入人骨相 token。
        //   ★ escape 行为保持原样 (video 侧仍 escapeXml) —— 不与 image 侧统一 (AC4)。
        const aesthetic = decideCharacterAestheticTokens(characterAestheticTokens, c.isNonHuman, c.name)
        // ★ msg-20261220-001 AC6: 被豁免时留一行 flow-log (角色名 + 链路 + 被豁免的 token)。
        if (aesthetic.reason === 'character-marked-non-human' && characterAestheticTokens) {
          logTaskWarn('StoryboardTool', 'nonhuman-aesthetic-exempted', {
            character: c.name, chain: 'video', tokens: characterAestheticTokens,
          })
        }
        return `${escapeXml(c.name)}永久外貌(年龄/脸型/发色/体型/服装,仅参考立绘不重复 plot 道具/高潮动作):${escapeXml(look)}${aesthetic.tokens ? '，' + aesthetic.tokens : ''}`
      }).join('；')
      const charRolesPrefix = charRoles ? `${charRoles}. ` : ''
      // V2 治本: integrated 段在 permanent (LLM 决定) + plot_state (LLM 决定) 之间物理分隔
      const vidPermanent = sp.video_prompt_permanent?.trim() || ''
      const vidPlotState = sp.video_prompt_plot_state?.trim() || ''
      const integrated = positivizeVideoText(`延续上一镜末帧构图. ${charRolesPrefix}${segs}<location>${sp.location}</location>${sp.time}, ${shotTypeEn} ${focal}, ${angleEn}, ${movementEn}, ${depth}. ${vidPermanent}${vidPermanent ? '. ' : ''}${sp.action}${dialogueInline}.${vidPlotState}${vidPlotState ? '. ' : ''}${resultInline}`.replace(/\s+/g, ' ').trim()).text
      // H3 官方规范 (skills/storyboard_breaker/h3-official-prompt/fl2va.md):
      //   - Overall soundscape: 无环境音/音效时显式写 'N/A',不要 'none'
      //   - Non-diegetic music: 描述必须用配器/速度/节奏/动态变化,
      //     不能用抽象情绪词 (比如 '情绪铺垫') — atmosphere 不是音乐描述,
      //     H3 看到抽象词会自由发挥,产生不可控的随机音频
      // 2026-09-10 fix: 把 'none' 改成 'N/A' (H3 官方关键字),
      //   music 兜底只允许 'N/A',不允许拿 atmosphere 当音乐描述
      const soundscape = sp.sound_effect?.trim() || 'N/A'
      const music = sp.bgm_prompt?.trim() || 'N/A'

      const videoPrompt =
        `Integrated multimodal description:\n${integrated}\n\n` +
        `Overall soundscape:\n${soundscape}\n\n` +
        `Non-diegetic music:\n${music}`

      const cleanedImage = applyQualityChecklist(imagePrompt, 'image').cleaned
      const cleanedVideo = applyQualityChecklist(videoPrompt, 'video').cleaned
      // 2026-09-10: 只对 integrated 段做事件密度检查, 避免 soundscape/music 描述里的句号被算成事件
      const densityInput = cleanedVideo.split(/\n\n(?:Overall|non[\s_-]+diegetic)[\s_-]+(?:soundscape|music)[\s_-]*:/i)[0]
      const densityResult = validateEventDensity(densityInput)
      const safetyResult = checkPromptSafety(cleanedImage, 'image')

      const res = tx.insert(schema.storyboards).values({
        episodeId,
        storyboardNumber: sp.shot_number,
        title: `镜头#${sp.shot_number}`,
        shotType: sp.shot_type,
        angle: sp.angle,
        movement: sp.movement,
        location: sp.location,
        time: sp.time,
        action: sp.action,
        dialogue: autoFillSpeakerFromScript(sp.dialogue, scriptContent),
        description: sp.description,
        result: sp.result,
        atmosphere: sp.atmosphere,
        imagePrompt: safetyResult.cleaned,
        videoPrompt: cleanedVideo,
        // V2 治本 (msg-20261010-001): shot 瞬时剧情态单独存, 拼接源头已分 PERMANENT + PLOT_STATE 两段
        imagePromptPlotState: llmPlotState || null,
        videoPromptPlotState: vidPlotState || null,
        // V3 治本 (msg-20261010-002): image_prompt_permanent 列存结构化 5 维 enum JSON
        //   老 shot NULL 兼容 (V3 起的 shot 才写); 老 column imagePrompt 仍存拼好的 string 向后兼容
        imagePromptPermanent: cleanedPermanent ? JSON.stringify(cleanedPermanent) : null,
        bgmPrompt: music,
        soundEffect: soundscape,
        sceneId: sp.scene_id,
        startState: (sp as any).start_state || null,
        duration: sp.duration || 10,
        negativePrompt: autoNegativePrompt,
        eventDensity: densityResult.density,
        eventList: densityResult.events.length ? JSON.stringify(densityResult.events) : '',
        promptOriginal: safetyResult.flagged ? imagePrompt : '',
        safetyFlagged: safetyResult.flagged ? 1 : 0,
        safetyNotes: safetyResult.notes.length ? JSON.stringify(safetyResult.notes) : '',
        createdAt: ts, updatedAt: ts,
      }).run()
      syncStoryboardCharacters(Number(res.lastInsertRowid), sp.character_ids || [], tx)
      // V2 治本 (msg-20261010-001): shot prompt 拼接完成 log, hasPlotState 让 QA 排查 plot_state 污染
      logTaskProgress('StoryboardTool', 'shot-prompt-assembled', {
        episodeId,
        shotNumber: sp.shot_number,
        sceneId: sp.scene_id,
        characterIds: sp.character_ids || [],
        promptLength: imagePrompt.length,
        hasPlotState: !!llmPlotState,
      })
      onProgress?.({ shot: sp.shot_number, total: shot_plan.length, status: 'writing' })
      totalDuration += sp.duration || 10
      if (densityResult.suggestion) {
        densityWarnings.push({
          shot_number: sp.shot_number,
          density: densityResult.density,
          suggestion: densityResult.suggestion,
          events: densityResult.events,
        })
      }
      if (safetyResult.flagged) {
        safetyWarnings.push({
          shot_number: sp.shot_number,
          flagged: true,
          notes: safetyResult.notes,
        })
      }
    }
  })
  // Σ 收敛 (Phase 2 C): 当 Σ 超过 target × tolerance, 按比例缩放非钩子镜头
  //   注意: 钩子镜 (idx=0, idx=last 且 cliffhanger) 保留时长不被压
  // ★ Sprint 47 T5 (PM msg-20261115-188): 每镜台词 floor (硬下界) —— 缩放不得把某镜压到装不下台词
  const dialogueFloors = shot_plan.map((sp: any) => computeEffectiveDialogueFloor(countDialogueChars(sp.dialogue)))
  const convergedDurations = convergeShotDurations(
    shot_plan.map(sp => sp.duration),
    episodeTargetSeconds,
    (idx) => isCliffhangerScene(shot_plan[idx].scene_id, sceneMap as any),
    dialogueFloors,
  )
  // 把 converged 值写回 shot_plan, 同时重算 totalDuration
  let convergedTotal = 0
  shot_plan.forEach((sp, i) => {
    sp.duration = convergedDurations[i]
    convergedTotal += sp.duration
  })

  db.update(schema.episodes)
    .set({ duration: Math.ceil(convergedTotal / 60), updatedAt: ts })
    .where(eq(schema.episodes.id, episodeId)).run()

  // ★ Sprint 47 T5 (PM msg-20261115-188): 目标时长对齐实际 Σ
  //   (台词 floor 挡住压缩时整集会变长 —— PM D2: target 允许跟着台词涨, 不压台词)
  alignEpisodeTargetDuration(episodeId, convergedTotal, episodeTargetSeconds, dialogueFloors)

  logTaskSuccess('StoryboardTool', 'generate-shot-prompts-complete', {
    episodeId, count: shot_plan.length, totalDuration: convergedTotal, converged: convergedTotal !== shot_plan.reduce((a, sp) => a + sp.duration, 0),
    densityWarnings: densityWarnings.length, safetyWarnings: safetyWarnings.length,
  })
  // total_duration 返回收敛后的 Σ (用户看到的应该是 Σ 收敛后值, 不是循环累加中间值)
  return { count: shot_plan.length, total_duration: convergedTotal, density_warnings: densityWarnings.length, safety_warnings: safetyWarnings.length }
}
