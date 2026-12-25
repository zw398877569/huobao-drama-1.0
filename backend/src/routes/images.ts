import { Hono } from 'hono'
import { eq, inArray, and, desc } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, now, badRequest } from '../utils/response.js'
import { generateImage, findReusableRemoteImage, materializeRemoteImage } from '../services/image-generation.js'
// ★ [piweb] msg-20261221-014: 僵尸生图任务对账
import { reconcileStaleImageTasks } from '../services/image-task-reconcile.js'
// ★ msg-20261207-027: 负面词组装 (按画风 preset + 灵异/猎奇追加拦截词) —— 只作用图片链路
import { buildNegativePrompt } from '../services/negative-prompt-presets.js'
import { parseConfigIdWithModel } from '../services/ai.js'
import { sanitizeImagePrompt } from '../utils/prompt-sanitizer.js'
// ★ Sprint 31 追加 (PM msg-20261102-137): 画面内文字保护 (引号内容 → <screen_text>)
import { wrapQuotedAsScreenText, maskScreenText, restoreScreenText } from '../utils/screen-text.js'
// ★ Sprint 36 追加 (T3/T4, PM msg-20261107-159): 本镜【显式关联道具】的表面文字 → 注进帧 prompt
import { buildPropScreenTextInjection, SCREEN_TEXT_VERBATIM_SUFFIX } from '../utils/screen-text.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
// ★ msg-20261203-003 (AC4): 过渡镜的尾帧 = 后一镜首帧 (自动桥接) → 不为过渡镜单独生成尾帧
import { isTransitionTailShot } from '../services/transition-tail-frame.js'
// ★ msg-20261207-023: 剧集画风 —— 镜头图的画风 token / 固定尾巴按 drama.style 走
import { lookupDramaIdByStoryboardId } from '../utils/drama-aspect.js'
// ★ msg-20261207-024 组 D③ (1.5): 镜头图的角色外貌块要吃 drama.characterAesthetic (角色立绘一直吃, 镜头图没吃)
// ★ msg-20261208-029: 镜头图的角色美学注入闸门 —— 非人角色豁免 + 无人镜不注入 (不再追加独立外貌块)
import { injectAestheticIntoShotPrompt, ensureAestheticTokensInShotPrompt } from '../utils/character-aesthetic-gate.js'
// ★ msg-20261208-029: 取角色美学正向 token (east-asian / western 那串)
import { getCharacterAestheticTokens } from '../constants/character-aesthetics.js'
// ★ msg-20261224-006: 角色美学注入的【事实源查询】(本镜角色 / 剧集档位) —— 生图侧与生视频侧共用一处
import { resolveCharactersByName, resolveDramaAestheticBundle, resolveDramaCharacterAestheticSlug, resolveShotAestheticCharacters } from '../utils/shot-aesthetic-characters.js'
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override (走角色 traits 通道; 不进剧集级族/修饰)
import { injectOverrideIntoAppearanceBlocks, ensureOverrideInPrompt, resolveShotAestheticOverrides } from '../utils/character-aesthetic-override.js'
// ★ msg-20261224-006: 从提示词里的『X外貌:』块反查角色 (关联表缺行时的兜底)
import { ensureAestheticNoteInPrompt, extractAppearanceBlockOwners } from '../utils/character-aesthetic-prompt-injection.js'
// ★ msg-20261224-009 (C 单): 角色美学实例图的 image_type + fixture 常量
import { AESTHETIC_THUMBNAIL_IMAGE_TYPE, excludeAestheticThumbnailRows } from '../constants/character-aesthetic-thumbnails.js'
// ★ msg-20261207-024 组 E: 画风样例图 —— 直接本地组提示词 (画风 token + 同风格尾), 不走 LLM 改写
import { composeFinalImagePrompt } from '../utils/visual-style-prompt.js'

const app = new Hono()

/** ★ msg-20261207-023: 取该图的剧集画风 (body.drama_id 优先, 否则按 storyboard 反查) */
function resolveDramaStyle(body: any): string | null {
  const dramaId = body?.drama_id ?? lookupDramaIdByStoryboardId(body?.storyboard_id) ?? null
  if (!dramaId) return null
  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, dramaId)).all()
  return drama?.style ?? null
}

/** ★ msg-20261207-024 组 D③ (1.5): 取该图的剧集角色美学 (镜头图的角色外貌块要吃它) */
function resolveDramaCharacterAesthetic(body: any): string | null {
  const dramaId = body?.drama_id ?? lookupDramaIdByStoryboardId(body?.storyboard_id) ?? null
  // ★ msg-20261224-006: 取值口径一个字没动 (仍是 dramas.character_aesthetic), 只是查询挪到共用模块
  //   —— 生视频侧要取同一份档位, 两边各写一份查询迟早走偏。
  return resolveDramaCharacterAestheticSlug(dramaId)
}

// ★ msg-20261208-029 / msg-20261224-006: 取该镜【确实出现】的角色 + 各自的非人标记。
//   来源 = storyboard_characters 关联表 (拆解期写入) ⇒ 无人镜 ⇒ 空数组 ⇒ 一律不注入角色美学。
//   ★ 查询挪到 utils/shot-aesthetic-characters.ts —— 生视频侧要取同一份事实源 (msg-20261224-006)。

/**
 * ★ msg-20261207-023: 取本镜的【风格位】(image_prompt_permanent.scene_aesthetic)。
 *   ★ 只读, 不改库; 解析失败/老数据没有 → 返回 null (不剥任何词, 行为同改动前)。
 */
function resolveStoryboardStyleSlot(storyboardId: number): string[] | null {
  if (!storyboardId || Number.isNaN(storyboardId)) return null
  const [sb] = db.select({ permanent: schema.storyboards.imagePromptPermanent })
    .from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
  const raw = sb?.permanent
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    const arr = parsed?.scene_aesthetic
    if (!Array.isArray(arr) || !arr.length) return null
    const entries = arr.map((x: any) => String(x ?? '').trim()).filter(Boolean)
    return entries.length ? entries : null
  } catch {
    return null
  }
}

// POST /images — Generate image
app.post('/', async (c) => {
  const body = await c.req.json()
  if (!body.prompt) return badRequest(c, 'prompt is required')

  try {
    // ★ msg-20261203-003 (AC4): 【为过渡镜生成尾帧】直接拒绝 ——
    //   过渡镜的尾帧 = 后一镜的首帧 (自动桥接), 它从不被单独生成/存储 (ep31 生产库实测) →
    //   这里必须【不调 provider、不扣费、不落库】→ 所以放在 sanitize / generateImage 之前直接返回。
    if (body.frame_type === 'last_frame' && body.storyboard_id) {
      const [sb] = db.select().from(schema.storyboards)
        .where(eq(schema.storyboards.id, Number(body.storyboard_id))).all()
      if (isTransitionTailShot(sb)) {
        logTaskWarn('ImageAPI', 'transition-tail-frame-rejected', {
          storyboardId: body.storyboard_id,
          dramaId: body.drama_id,
          hint: '过渡镜的尾帧 = 后一镜的首帧 (自动桥接) → 不单独生成尾帧 (未调 provider / 未落库)',
        })
        return badRequest(c, '过渡镜的尾帧＝后一镜首帧 (自动桥接), 不单独生成 —— 请先生成后一镜的首帧')
      }
    }

    // ★ [piweb] msg-20261221-010: 【上游已出图、本地没下下来】→ 重试只补下载, 不重新生成 (不重复扣费)。
    //   背景: 容器出网到 CDN 慢 (实测 118s/2MB) → 旧逻辑 60s×3 下载超时 → 整轮判 poll-timeout → 图白生成。
    if (body.storyboard_id && body.frame_type) {
      const reusable = findReusableRemoteImage(Number(body.storyboard_id), String(body.frame_type))
      if (reusable) {
        logTaskWarn('ImageAPI', 'reuse-remote-image', {
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          generationId: reusable.id,
          imageUrl: reusable.imageUrl,
          hint: '上一轮已生成成功但本地下载失败 → 本次只补下载, 未调 provider / 未扣费',
        })
        try {
          const record = await materializeRemoteImage(reusable.id)
          return created(c, record)
        } catch (e: any) {
          logTaskWarn('ImageAPI', 'reuse-remote-image-failed', { generationId: reusable.id, error: e?.message })
          // 补下载还是失败 → 落回正常生成流程 (用户至少能拿到一张新图)
        }
      }
    }

    // 防御性：兼容 "<configId>:<modelName>" 复合格式（多模型选择器）
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body.config_id)
    // 优先级: 用户弹窗显式选的 > episode 锁定的 image_config_id > getActiveConfig fallback
    let configId: number | undefined = explicitConfigId
    if (configId === undefined && body.storyboard_id) {
      const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, Number(body.storyboard_id))).all()
      if (sb) {
        const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId)).all()
        if (ep?.imageConfigId != null) configId = ep.imageConfigId
      }
    }

    logTaskStart('ImageAPI', 'generate', {
      storyboardId: body.storyboard_id,
      sceneId: body.scene_id,
      characterId: body.character_id,
      dramaId: body.drama_id,
      frameType: body.frame_type,
    })
    logTaskPayload('ImageAPI', 'request body', body)
    // ★ Sprint 28 fix_2 (PM msg-20261028-129): 参考图超限被丢弃的清单 → 进 flow-log。
    //   原来只有前端 console 直打 stdout, 用户在页面上完全看不到自己哪张角色图被挤掉了。
    if (Array.isArray(body.dropped_references) && body.dropped_references.length) {
      const droppedChars = body.dropped_references.filter((d: any) => d?.kind === 'character')
      logTaskWarn('ImageAPI', 'reference-dropped', {
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        frameType: body.frame_type,
        droppedCount: body.dropped_references.length,
        droppedCharacterCount: droppedChars.length,
        dropped: body.dropped_references,
        hint: droppedChars.length
          ? '本镜的参考图超过上限, 这些被挤掉了 —— 含角色形象图, 脸可能对不上'
          : '本镜的参考图超过上限, 这些被挤掉了',
      })
    }
    // ★ Sprint 28 fix_2: 本次用的接力图 (上一镜的末帧) —— 也进 flow-log, 不用看前端 console
    if (body.relay_shot_number != null) {
      logTaskProgress('ImageAPI', 'relay-reference', {
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        frameType: body.frame_type,
        relayShotNumber: body.relay_shot_number,
        hint: '本次首帧的参考图里含上一镜的末帧 (接力)',
      })
    }
    // 所有 image 生成路径都过 sanitize(角色/场景/分镜/grid 共用)
    // Sprint 21 (QA msg-20261025-085): 按 body 里的 id 推断 kind ——
    //   storyboard_id → 镜头图 (本路由当前唯一的调用方就是镜头图; 优先判断, 免得将来
    //                    镜头图请求里带了 scene_id 被误判成"空场景" → 镜头里的人被剥掉)
    //   character_id  → 角色设定稿 (中性背景约束) / scene_id → 场景 (空场景约束)
    const imageKind = body.storyboard_id ? 'shot'
      : (body.character_id ? 'character' : (body.scene_id ? 'scene' : 'shot'))
    // ★ Sprint 31 追加 (PM msg-20261102-137): 首尾帧 prompt 里【引号包的内容】是画面里要显示的文字
    //   (订单备注 / 门牌号), 生图链路的两道 LLM 工序 (rule F 改写 + 英文翻译) 会把它翻成英文
    //   → 手机屏上的中文线索读不出来。用 <screen_text> 包住 → 两道工序都绕开它。
    //   ★ 只对首尾帧生效 —— 角色图 / 场景图 的引号内容不是画面文字, 不动 (零回归)。
    const isShotFrame = body.frame_type === 'first_frame' || body.frame_type === 'last_frame'

    // ★ Sprint 36 追加 (T3, PM msg-20261107-159): 本镜【显式关联】的道具 → 把道具表面文字注进帧 prompt。
    //   道具图上印着的字 (例: 手机订单备注『501，王阿姨…』) 是剧情关键线索, 不在任何一句台词里
    //   → 只能靠画面承载; 不点出来的话模型只会把屏幕画成一块糊 (线索彻底丢)。
    //   ★ 只取 storyboard_props 里【显式关联】的道具, 不取本集所有道具。
    //   ★ 走的是下面那条现成的 <screen_text> 通路 (mask → sanitize → restore) → 不另写一套。
    let promptInput = body.prompt
    let injectedPropTexts: { name: string; texts: string[] }[] = []
    // ★ msg-20261207-024 组 D③ (1.5): 镜头图的角色外貌块补上角色美学 token (只对镜头图, 只【补】不砍)
    const dramaAesthetic = isShotFrame ? resolveDramaCharacterAesthetic(body) : null
    // ★ msg-20261224-006: 本镜所属剧集 (日志字段 + 关联表缺行时按角色名反查用)
    const shotDramaId = isShotFrame
      ? (body?.drama_id ?? lookupDramaIdByStoryboardId(body?.storyboard_id) ?? null)
      : null
    // ★ msg-20261224-007 (AC5/AC7/AC8): 生效档位 (v2 → 旧列 → neutral) + 【降权后】的档位 token
    //   + 生效的 note (译文)。★ 落库的 prompt 一个字不动 —— 全部在生成期注入。
    const aestheticBundle = isShotFrame ? resolveDramaAestheticBundle(shotDramaId) : null
    const aestheticTokens = aestheticBundle?.tokens ?? getCharacterAestheticTokens(dramaAesthetic)
    const aestheticNote = aestheticBundle?.note ?? null
    // ★ msg-20261208-029: 该镜【确实出现】的角色 (无人镜 ⇒ 空数组 ⇒ 一律不注入, 也不追加独立外貌块)
    let shotAestheticCharacters = isShotFrame && body.storyboard_id
      ? resolveShotAestheticCharacters(Number(body.storyboard_id)) : []
    // ★ msg-20261224-006 (AC1): 关联表缺行时的兜底 ——
    //   提示词自己写了『王生外貌:…』⇒ 这个角色就在画面里 (prompt 自己说的) ⇒
    //   不该因为关联表缺一行就整镜不注入 (那正是"设了角色美学却看不到效果"的一类原因)。
    //   ★ 只【补缺】不覆盖关联表的判定 ⇒ 非人角色的豁免照样生效 (按名字查到 is_non_human)。
    if (isShotFrame && !shotAestheticCharacters.length) {
      const owners = extractAppearanceBlockOwners(promptInput)
      if (owners.length) {
        const byName = resolveCharactersByName(shotDramaId, owners)
        if (byName.length) {
          shotAestheticCharacters = byName
          logTaskProgress('ImageAPI', 'character-aesthetic-characters-by-name', {
            dramaId: shotDramaId,
            storyboardId: body.storyboard_id,
            frameType: body.frame_type,
            characters: byName.map(c => ({ name: c.name, isNonHuman: !!c.isNonHuman })),
            hint: '本镜 storyboard_characters 缺行 ⇒ 按提示词里的『X外貌:』块反查角色 (prompt 说他在画面里) ⇒ 继续注入角色美学 token',
          })
        }
      }
    }
    if (dramaAesthetic) {
      const injected = injectAestheticIntoShotPrompt(promptInput, aestheticTokens, shotAestheticCharacters)
      if (injected.injected) {
        promptInput = injected.text
        logTaskProgress('ImageAPI', 'character-aesthetic-injected', {
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: injected.reason,
          aesthetic: dramaAesthetic,
          injectedCharacters: injected.injectedCharacters,
          hint: '镜头图的角色外貌块补了 drama.characterAesthetic 的正向 token (角色立绘一直有, 镜头图之前没有)',
        })
      } else if (injected.reason === 'all-characters-non-human') {
        logTaskProgress('ImageAPI', 'character-aesthetic-skipped', {
          stage: 'structured-injection',
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: injected.reason,
          skippedNonHuman: injected.skippedNonHuman,
          hint: '本镜角色被标记为非人 ⇒ 不注入角色美学正向 token',
        })
      } else if (injected.reason === 'no-characters-in-shot') {
        // ★ msg-20261224-006 (AC4): 无人镜 ⇒ 按 029 口径【本来就不该注】⇒ 记 INFO 不记告警 (空镜很常见, 别刷屏)
        logTaskProgress('ImageAPI', 'character-aesthetic-skipped', {
          stage: 'structured-injection',
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: injected.reason,
          hint: '本镜没有关联到角色 (无人镜) ⇒ 按 029 口径不注入角色美学正向 token',
        })
      } else if (injected.reason === 'no-appearance-block') {
        // ★ msg-20261224-006 (AC2): 找不到可注入的外貌块 ⇒ 不再静默跳过, 记一条告警。
        //   告警里能看出是哪个剧 / 哪个角色 / 哪一镜没注进去 (之前这一路只有一条 progress 日志)。
        logTaskWarn('ImageAPI', 'character-aesthetic-not-injected', {
          stage: 'structured-injection',
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: injected.reason,
          aesthetic: dramaAesthetic,
          characters: shotAestheticCharacters.map(c => c.name),
          hint: '本镜有角色, 但提示词里没有『X外貌:』块 ⇒ 结构化注入没注进去 (尾部兜底仍会补一句); 抽帧 prompt 的角色外貌段格式变了先查这里',
        })
      }
    }
    if (isShotFrame && body.storyboard_id) {
      const sbId = Number(body.storyboard_id)
      const links = db.select({ propId: schema.storyboardProps.propId })
        .from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, sbId)).all()
      const propIds = links.map(l => l.propId).filter(Boolean)
      if (propIds.length) {
        const propRows = db.select({ name: schema.props.name, description: schema.props.description })
          .from(schema.props).where(inArray(schema.props.id, propIds)).all()
        const { block, injected } = buildPropScreenTextInjection(propRows)
        if (block) {
          injectedPropTexts = injected
          // ★ 用 promptInput (不是 body.prompt) —— 角色美学 token 不能被道具文字那步覆盖掉
          promptInput = `${promptInput}, ${block}`
          logTaskProgress('ImageAPI', 'prop-screen-text-injected', {
            storyboardId: sbId,
            dramaId: body.drama_id,
            frameType: body.frame_type,
            props: injected.map(x => ({ name: x.name, texts: x.texts })),
            hint: '本镜显式关联道具的表面文字已注进帧 prompt (走 <screen_text> 保护, 两道 LLM 工序都不翻译不改写)',
          })
        }
      }
    }

    //   ★ 用【占位符】而不是标签去过 sanitizer —— LLM 改写时保住一个短 ASCII token
    //     比保住整个 <screen_text>…</screen_text> 块稳得多; 改写完再还原成标签存库。
    // ★ msg-20261207-023: 画风层 ——
    //   · dramaStyle   —— 剧集画风 (决定画风 token + 固定尾巴 + 相冲词)
    //   · styleSlot    —— 本镜的风格位 (image_prompt_permanent.scene_aesthetic)
    //                    只有这一段会被剥相冲的画风词, 主体/场景/台词一字不动 (AC4②)
    // ★ msg-20261207-024 组 E: 画风样例图 —— image_type='style_thumbnail' 时【显式指定画风 slug】,
    //   并且【不走 LLM 改写】(样例图不烧 LLM token; 提示词本地按画风层组好: token 前置 + 同风格尾)。
    //   ★ 只对样例图生效 —— 普通资产(角色/场景/道具/镜头)的画风来源一个字不变。
    const isStyleThumbnail = String(body?.image_type || '') === 'style_thumbnail'
    // ★ msg-20261224-009: 角色美学实例图 —— 提示词【原样】使用 (fixture 已组好: 主体 + 档位 token + 光位)
    //   ⇒ 不走 LLM 改写、不叠画风、不做风格位剥离 ⇒ 8 张之间唯一的变量就是档位 token。
    const isAestheticThumbnail = String(body?.image_type || '') === AESTHETIC_THUMBNAIL_IMAGE_TYPE
    const aestheticTierSlug = isAestheticThumbnail ? String(body?.aesthetic_tier || body?.style || '') : ''
    const styleOverride = isStyleThumbnail && body?.style ? String(body.style) : null
    const dramaStyle = styleOverride ?? resolveDramaStyle(body)
    const styleSlot = body.storyboard_id ? resolveStoryboardStyleSlot(Number(body.storyboard_id)) : null

    let safePrompt: string
    if (isAestheticThumbnail) {
      // ★ msg-20261224-009: 实例图提示词原样透传 (零 LLM 调用 ⇒ 零 LLM 成本)
      safePrompt = promptInput
    } else if (isStyleThumbnail) {
      // ★ 组 E 样例图: 本地组提示词, 零 LLM 调用 (画风 token 前置 + 该风格自己声明的尾)
      safePrompt = composeFinalImagePrompt({
        style: dramaStyle,
        assetKind: 'shot',
        subject: promptInput,
      }).prompt
    } else if (isShotFrame) {
      const masked = maskScreenText(wrapQuotedAsScreenText(promptInput))
      const sanitized = await sanitizeImagePrompt(masked.text, { kind: imageKind, style: dramaStyle, styleSlot })
      safePrompt = restoreScreenText(sanitized, masked.items)
    } else {
      safePrompt = await sanitizeImagePrompt(promptInput, { kind: imageKind, style: dramaStyle, styleSlot })
    }
    // ★ Sprint 36 追加 (T4): 注入过道具文字 → 在 prompt【尾部】追加肯定式覆盖句, 压住拆解阶段写的禁令
    //   (例: 『不出现可辨识文字』)。用追加不用删除 —— 禁令句措辞千变万化, 匹配删除很脆。
    //   ★ 只在真的注入了时才追加 (没注入不加, 免得给无关镜加一句废话)。
    if (injectedPropTexts.length) {
      safePrompt = `${safePrompt}, ${SCREEN_TEXT_VERBATIM_SUFFIX}`
    }
    // ★ msg-20261207-024 组 D③ (1.5): 兜底 —— 两道 LLM 工序可能把 token 改写掉 ⇒ 补一句保证送到 provider 的提示词里有它
    if (dramaAesthetic) {
      // ★ msg-20261208-029: 兜底同样受闸门约束 (无人镜 / 全非人 ⇒ 不补, 不凭空塞人脸描述)
      // ★ msg-20261224-007 (AC7): note (剧级) 跟档位 token 一起补 —— 整条 prompt 只拼一次, 且在档位 token 之后
      const ensured = ensureAestheticTokensInShotPrompt(safePrompt, aestheticTokens, shotAestheticCharacters, aestheticNote)
      if (ensured.injected) {
        safePrompt = ensured.text
        logTaskProgress('ImageAPI', 'character-aesthetic-token-appended', {
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: ensured.reason,
          aesthetic: dramaAesthetic,
          injectedCharacters: ensured.injectedCharacters,
          hint: '两道 LLM 工序 (改写 + 翻译) 把 token 洗掉了 ⇒ 尾部补一句保证送到 provider 的提示词里有它',
        })
      } else if (ensured.reason !== 'already-present' && ensured.reason !== 'no-aesthetic-tokens') {
        // ★ msg-20261224-006 (AC4): 兜底也没补上 ⇒ 只剩两种"本来就不该注"的情况
        //   (无人镜 / 全非人角色 —— 029 的口径) ⇒ 记 INFO 不记告警 (空镜很常见, 别刷屏)。
        logTaskProgress('ImageAPI', 'character-aesthetic-skipped', {
          stage: 'tail-fallback',
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: ensured.reason,
          aesthetic: dramaAesthetic,
          characters: shotAestheticCharacters.map(c => c.name),
          hint: '尾部兜底也没补上 ⇒ 本镜没有可注入的角色 (无人镜 / 全非人角色 ⇒ 按 029 口径不该注)',
        })
      }
    }
    // ★ msg-20261224-007 (AC7): 中性档 (档位 token 为空) + 用户写了 note ⇒ note 单独补一次
    //   (档位 token 为空时上面那道闸门会直接放行 ⇒ 不补 note ⇒ 微调被静默丢掉)
    if (aestheticNote && !aestheticTokens) {
      const noted = ensureAestheticNoteInPrompt(safePrompt, shotAestheticCharacters, aestheticNote)
      if (noted.injected) {
        safePrompt = noted.text
        logTaskProgress('ImageAPI', 'character-aesthetic-note-appended', {
          dramaId: shotDramaId,
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          reason: noted.reason,
          hint: '剧级 note (译好的) 已补进最终镜头图 prompt (档位为中性 ⇒ 没有档位 token)',
        })
      }
    }
    // ★ msg-20261225-019 (AC3): 角色级【异化观感】override —— 走【角色 traits】通道,
    //   逐角色定位到该角色自己的外貌块; ★ 不受 029 非人豁免约束 (非人角色正是它的目标用户),
    //   ★ 也不进剧集级的族/修饰 (两套通道互不干扰)。
    if (isShotFrame && body.storyboard_id) {
      const shotOverrides = resolveShotAestheticOverrides(Number(body.storyboard_id))
      if (shotOverrides.length) {
        const injectedOverride = injectOverrideIntoAppearanceBlocks(safePrompt, shotOverrides)
        if (injectedOverride.injected) {
          safePrompt = injectedOverride.text
          logTaskProgress('ImageAPI', 'character-aesthetic-override-injected', {
            dramaId: shotDramaId,
            storyboardId: body.storyboard_id,
            frameType: body.frame_type,
            reason: injectedOverride.reason,
            injectedCharacters: injectedOverride.injectedCharacters,
            hint: '角色级异化观感 override 已注进该角色自己的外貌块 (traits 通道; 不进剧集级族/修饰)',
          })
        } else {
          // ★ 没定位到外貌块 (H3 新格式 / 无外貌块) ⇒ 尾部兜底补一句 (带角色名)
          let text = safePrompt
          const injectedNames: string[] = []
          for (const ov of shotOverrides) {
            const ens = ensureOverrideInPrompt(text, ov.token, ov.name)
            if (ens.injected) { text = ens.text; injectedNames.push(ov.name) }
          }
          if (injectedNames.length) {
            safePrompt = text
            logTaskProgress('ImageAPI', 'character-aesthetic-override-appended', {
              dramaId: shotDramaId,
              storyboardId: body.storyboard_id,
              frameType: body.frame_type,
              injectedCharacters: injectedNames,
              hint: '提示词里定位不到该角色的外貌块 ⇒ 尾部补一句带角色名的异化描述',
            })
          }
        }
      }
    }
    // ★ [piweb] msg-20261222-018: 【幂等】同一镜同一帧正在生成中 ⇒ 直接复用那条记录, 不再提交 provider。
    //   实测 2026-12-23『打斗』: 前端等 4 分钟判"超时"→ 用户点重试 → 同一帧被生成两次(1174 processing / 1175 completed)
    //   ⇒ 重复扣费。这里在服务端兜住（别的标签页/旧页面点重试也一样挡得住）。
    if (body.storyboard_id && body.frame_type) {
      const inflight = db.select().from(schema.imageGenerations)
        .where(and(
          eq(schema.imageGenerations.storyboardId, Number(body.storyboard_id)),
          eq(schema.imageGenerations.frameType, String(body.frame_type)),
          eq(schema.imageGenerations.status, 'processing'),
        ))
        .orderBy(desc(schema.imageGenerations.id))
        .limit(1)
        .all()[0]
      const fresh = inflight?.updatedAt ? (Date.now() - Date.parse(String(inflight.updatedAt))) < 15 * 60 * 1000 : false
      if (inflight && fresh) {
        logTaskWarn('ImageAPI', 'generate-idempotent-reuse', {
          storyboardId: body.storyboard_id,
          frameType: body.frame_type,
          generationId: inflight.id,
          hint: '同帧已有在跑的任务(≤15min) ⇒ 复用, 未调 provider / 未扣费',
        })
        return created(c, inflight)
      }
    }

    const id = await generateImage({
      storyboardId: body.storyboard_id,
      dramaId: body.drama_id,
      sceneId: body.scene_id,
      characterId: body.character_id,
      prompt: safePrompt,
      // ★ msg-20261207-027: 负面词通道 —— 按剧集画风取 negative preset + 灵异/猎奇追加拦截词。
      //   ★ provider 不支持这个字段时服务端会【静默忽略】(照常出图), 不会报错。
      negativePrompt: buildNegativePrompt(dramaStyle),
      model: body.model || explicitModel,
      size: body.size,
      referenceImages: body.reference_images,
      frameType: body.frame_type,
      // ★ msg-20261207-024 组 E: 样例图的 image_type / style 落进【现有两列】(全库原本为空 ⇒ 零 schema 变更)
      // ★ msg-20261224-009: 实例图同理 —— image_type='aesthetic_thumbnail' + style=档位 slug + frame_type=主体标识 + seed
      imageType: isStyleThumbnail ? 'style_thumbnail' : (isAestheticThumbnail ? AESTHETIC_THUMBNAIL_IMAGE_TYPE : null),
      style: styleOverride ?? (isAestheticThumbnail ? (aestheticTierSlug || null) : null),
      // ★ msg-20261224-009 (AC5): 固定 seed 落库 (既有列)
      seed: body?.seed != null ? Number(body.seed) : null,
      configId,
    })

    const [record] = db.select().from(schema.imageGenerations)
      .where(eq(schema.imageGenerations.id, id)).all()
    logTaskSuccess('ImageAPI', 'generate', { generationId: id, provider: record?.provider })
    return created(c, record)
  } catch (err: any) {
    logTaskError('ImageAPI', 'generate', { error: err.message })
    return badRequest(c, err.message)
  }
})

// ★ [piweb] msg-20261221-010: POST /images/:id/redownload —— 图已生成但本地缺文件时, 只补下载
app.post('/:id/redownload', async (c) => {
  const id = Number(c.req.param('id'))
  try {
    const record = await materializeRemoteImage(id)
    return success(c, record)
  } catch (err: any) {
    logTaskError('ImageAPI', 'redownload', { id, error: err.message })
    return badRequest(c, err.message)
  }
})

// GET /images/:id
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = db.select().from(schema.imageGenerations)
    .where(eq(schema.imageGenerations.id, id)).all()
  return success(c, row || null)
})

// GET /images — List by storyboard_id, drama_id, or episode_id
app.get('/', async (c) => {
  // ★ [piweb] msg-20261221-014: 惰性对账 —— 陈旧 processing 落 failed（否则界面永远"生成中"）
  const reconciled = reconcileStaleImageTasks({
    episodeId: c.req.query('episode_id') ? Number(c.req.query('episode_id')) : null,
    dramaId: c.req.query('drama_id') ? Number(c.req.query('drama_id')) : null,
  })
  if (reconciled > 0) {
    logTaskWarn('ImageAPI', 'stale-task-reconciled', {
      count: reconciled,
      episodeId: c.req.query('episode_id') || null,
      hint: '这些生图任务超过 30 分钟没更新 ⇒ 判为中断, 已落 failed (可重试)',
    })
  }

  const storyboardId = c.req.query('storyboard_id')
  const dramaId = c.req.query('drama_id')
  const episodeId = c.req.query('episode_id')
  // ★ msg-20261207-024 组 E: 按画风 slug / 按 image_type 查 (画风样例图: image_type='style_thumbnail' + style='<slug>')
  const styleSlug = c.req.query('style')
  const imageType = c.req.query('image_type')

  let rows = db.select().from(schema.imageGenerations).all()

  if (storyboardId) rows = rows.filter(r => r.storyboardId === Number(storyboardId))
  if (dramaId) rows = rows.filter(r => r.dramaId === Number(dramaId))
  if (styleSlug) rows = rows.filter(r => r.style === styleSlug)
  if (imageType) rows = rows.filter(r => r.imageType === imageType)
  // ★ msg-20261224-009 (AC3): 默认视图排除角色美学实例图 (否则混进素材库 / 剧集素材列表)
  //   ★ 显式带 image_type=aesthetic_thumbnail 时仍取得到 (纯函数: 显式请求 ⇒ 放行)
  rows = excludeAestheticThumbnailRows(rows, imageType)
  // episode_id: 通过 storyboards 表关联过滤，避免跨集宫格历史混在一起
  if (episodeId) {
    const episodeStoryboardIds = db.select({ id: schema.storyboards.id })
      .from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, Number(episodeId)))
      .all()
      .map(r => r.id)
    rows = rows.filter(r => r.dramaId === Number(dramaId) && (r.storyboardId == null || episodeStoryboardIds.includes(r.storyboardId)))
  }

  return success(c, rows)
})

// DELETE /images/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  db.delete(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).run()
  return success(c)
})

export default app
