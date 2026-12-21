/**
 * ★ [piweb] msg-20261221-006 — 前端版「剧本有没有可识别台词行」判定（与后端 parseScriptDialogue 同口径）
 *
 * 为什么前端也要有一份: 拆解前的二次确认要在浏览器里做（后端 409 是最后一道闸门）。
 * 口径: 每行 `角色名：台词`（说话人 ≤12 字，冒号后要有内容）。叙述句里的「他说：…」不算
 * （说话人是"他"这种代词，后端 parseScriptDialogue 也会把它当描述）。
 */
const DIALOGUE_LINE = /^[^：:\n]{1,12}[：:]\s*\S/
const PRONOUN_SPEAKER = /^(?:他|她|它|他们|她们|它们|我|你|您|你们|有人|对方|那人|此人|声音|那个声音|旁白)$/

export function countScriptDialogueLines(script: string | null | undefined): number {
  return String(script || '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => {
      const m = DIALOGUE_LINE.exec(l)
      if (!m) return false
      const speaker = l.slice(0, l.search(/[：:]/)).trim()
      return !!speaker && !PRONOUN_SPEAKER.test(speaker) && !speaker.startsWith('待确认')
    })
    .length
}

export function hasScriptDialogueLines(script: string | null | undefined): boolean {
  return countScriptDialogueLines(script) > 0
}
