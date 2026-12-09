/**
 * ★ qa-20261209-001: 剧集制作页【按数据进度定位步骤】的纯函数口径。
 *
 * 【为什么抽成纯模块】
 *   原来的定位逻辑内联在 `refresh()` 里, 而且是【无条件执行】的 ——
 *   于是任何一次数据刷新 (顶栏『刷新』/ 批量生图轮询 / 保存 / 应用画风 / 配音完成 / 角色试听完成 …)
 *   都会把用户从当前步骤拽走 (已拆解的集 ⇒ 每次刷新都落回『分镜』4)。
 *   现在拆成:
 *     · 本模块 (零 import 纯函数) —— 只回答『按数据进度应该落在第几步』;
 *     · 页面里的 locateStepByProgress() —— 只在【首次加载】时调用它。
 *   ⇒ 离线断言可以直接 import 本模块, 把 5 档定位逐条验死 (零 HTTP / 零 DB)。
 *
 * 【语义 (与改动前逐字一致)】
 *   0 原始内容 / 1 AI 改写 / 2 提取角色与场景 / 3 分配音色 / 4 分镜列表
 *   有分镜 ⇒ 4; 否则有剧本且有角色配了音色 ⇒ 3; 否则有剧本且有角色 ⇒ 2;
 *   否则有剧本或有内容 ⇒ 1; 否则 ⇒ 0。
 */

export interface EpisodeStepProgress {
  /** 剧集有原始内容 (content) */
  hasContent: boolean
  /** 剧集有剧本 (script_content) */
  hasScript: boolean
  /** 本集已抽取出角色 */
  hasChars: boolean
  /** 本集至少一个角色已分配音色 */
  hasVoicedChar: boolean
  /** 本集已拆出分镜 */
  hasStoryboards: boolean
}

export const EPISODE_STEP_RAW = 0
export const EPISODE_STEP_REWRITE = 1
export const EPISODE_STEP_EXTRACT = 2
export const EPISODE_STEP_VOICE = 3
export const EPISODE_STEP_STORYBOARD = 4

/**
 * 按数据进度定位剧集制作页的当前步骤 (0~4)。
 * ★ 只在【首次加载】时使用 —— 自动数据刷新不得改写用户当前步骤 (qa-20261209-001)。
 */
export function locateEpisodeStepByProgress(p: EpisodeStepProgress): number {
  if (p.hasStoryboards) return EPISODE_STEP_STORYBOARD
  if (p.hasScript && p.hasVoicedChar) return EPISODE_STEP_VOICE
  if (p.hasScript && p.hasChars) return EPISODE_STEP_EXTRACT
  if (p.hasScript || p.hasContent) return EPISODE_STEP_REWRITE
  return EPISODE_STEP_RAW
}
