/**
 * AI 音色管理
 * GET  /api/v1/ai-voices       - 获取音色列表
 * POST /api/v1/ai-voices/sync  - 从 MiniMax 同步音色
 */
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest, now } from '../utils/response.js'
import { joinProviderUrl } from '../services/adapters/url.js'
// ★ [piweb] msg-20261221-002: 补种音色时留日志（方便排查「新音色为什么没出现」）
import { logTaskProgress } from '../utils/task-logger.js'

const app = new Hono()

// ★ Claude: 百炼 Token Plan 实测可用音色 (qwen-audio-3.0-tts-plus, 2026-12-03 实测)
//   token plan 下官方文档列的 14 个系统音色里只有这 4 个能跑, 其余 10 个全部 411 (已逐一实测)。
//   注意: longanhuan 必须带 _v3.6 后缀才生效; 其余 3 个不带后缀。
//   百炼没有 get_voice 接口 (不像 minimax), 所以这 4 个是写死的固定集合, 不做"同步"。
const BAILIAN_AUDIO_VOICES = [
  { voiceId: 'longanlingxin', voiceName: '龙安灵心', description: ['知心温暖音', '女', '中文普通话'], language: '中文' },
  { voiceId: 'longanlufeng', voiceName: '龙安鲁风', description: ['明亮开朗音', '男', '中文普通话'], language: '中文' },
  { voiceId: 'longanlingxi', voiceName: '龙安灵希', description: ['可爱甜美音', '女', '中文普通话'], language: '中文' },
  { voiceId: 'longanhuan_v3.6', voiceName: '龙安欢', description: ['温暖音', '女', '中文普通话'], language: '中文' },
  // ★ [piweb] msg-20261221-002: 补一个【男声】—— 2026-12-21 实测：原来 4 个音色里只有 longanlufeng 是男声，
  //   同一集出现 2+ 个男角色时必然撞声（drama37 的老陈/铁门后的声音/兽医 全被配成同一个）。
  //   这条是重新探测出来的可用音色（官方清单 qwen-audio-3.0-tts-plus 段只列了 2 个，
  //   但实测 longanzhi / longanqian / longanlingxi / longanhuan_v3.6 也能跑；longanzhi 性别/特质有官方文档佐证）。
  //   探测方法见 claude-memory/projects/huobao-drama-voice-tts-chain.md。
  { voiceId: 'longanzhi', voiceName: '龙安智', description: ['睿智轻熟男', '男', '中文普通话'], language: '中文' },
  // ★ [piweb] msg-20261221-003: 「qwen-audio-3.0-tts-plus 基础音色」批量接入（用户提供的官方 Excel，共 597 个，男178/女418）。
  //   ★ voice 参数格式：**必须带模型前缀** `qwen-audio-3.0-tts-plus-<音色名>`（裸名会是 411 / 400，实测确认）。
  //   ★ 这里只精选 21 个：覆盖 男/女 × 老(60-72)/中(40-55)/青(30-39)/壮(20-29)/童(5-15) + 特质去重。
  //     全 597 个塞进 list_voices 会让 agent 提示词膨胀 ~40KB（成本/稳定性双输）⇒ 需要更多时按同一格式手动追加即可。
  { voiceId: 'qwen-audio-3.0-tts-plus-longxianshuohui', voiceName: '龙弦朔晖', description: ['激昂朗诵音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longlingzhixing', voiceName: '龙岭芷杏', description: ['浑厚沉稳音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longliannirong', voiceName: '龙涟霓蓉', description: ['平稳陈述音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyuzhihe', voiceName: '龙羽芷荷', description: ['客观冷静音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyingsongliu', voiceName: '龙莹松柳', description: ['爽朗利落音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longzhengyaohe', voiceName: '龙筝瑶鹤', description: ['亢奋激昂音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longlanyufu', voiceName: '龙岚煜芙', description: ['温柔亲和音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longnixiulian', voiceName: '龙霓岫涟', description: ['内敛含蓄音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longxilingxuan', voiceName: '龙溪凌璇', description: ['不满犀利音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyanchelin', voiceName: '龙焱澈琳', description: ['激动振奋音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longxuanyixiao', voiceName: '龙暄漪霄', description: ['二次元活力音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyuhongche', voiceName: '龙羽鸿澈', description: ['神秘术士音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longhongfuxiu', voiceName: '龙鸿芙岫', description: ['标准播音音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longxinzhenghe', voiceName: '龙昕筝荷', description: ['温柔坚韧音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longlinjinying', voiceName: '龙琳瑾樱', description: ['耐心温和音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyixuanjun', voiceName: '龙漪暄珺', description: ['成熟沉稳音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longcanzhuyue', voiceName: '龙璨竹月', description: ['平实质朴音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longrongzhihe', voiceName: '龙蓉芷荷', description: ['电台质感音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longfengyueyao', voiceName: '龙风月瑶', description: ['直爽利落音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longjufuhe', voiceName: '龙菊芙荷', description: ['呆萌软糯音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longzhiluyan', voiceName: '龙芷露妍', description: ['直播带货音', '女', '中文'], language: '中文' },
  // ★ [piweb] msg-20261221-005: 按角色类型补强（反派/御姐/老人/动漫/活泼）—— 同样是官方基础音色
  { voiceId: 'qwen-audio-3.0-tts-plus-longyanhuilu', voiceName: '龙燕辉露', description: ['客观冷静音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longmohuiling', voiceName: '龙沫晖翎', description: ['御姐成熟音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longyiqinghui', voiceName: '龙漪晴晦', description: ['慈祥祖母音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longluanxiche', voiceName: '龙鸾曦澈', description: ['不屑倨傲音', '男', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longzhuquanwang', voiceName: '龙竹泉望', description: ['撒娇甜蜜音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longlanghongmo', voiceName: '龙朗虹沫', description: ['温柔亲和音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longtongxuxian', voiceName: '龙彤旭弦', description: ['活泼灵动音', '女', '中文'], language: '中文' },
  { voiceId: 'qwen-audio-3.0-tts-plus-longshuohuimei', voiceName: '龙朔辉梅', description: ['轻松闲聊音', '男', '中文'], language: '中文' },
]

/**
 * ★ Claude: 百炼音色固定 4 个 (无 get_voice 接口), 库里没有就幂等补种。
 * 幂等: 只要已有任意 provider=bailian 行就跳过, 不会重复插入。
 */
function ensureBailianVoices() {
  // ★ [piweb] msg-20261221-002: 原来是「库里已有任意 bailian 行就整体跳过」⇒ 以后往固定集合里加音色，
  //   老库永远拿不到（要么手工 SQL，要么删表重种）。改成【按 voice_id 补缺失】，幂等且能自动升级。
  const existing = db.select({ voiceId: schema.aiVoices.voiceId }).from(schema.aiVoices)
    .where(eq(schema.aiVoices.provider, 'bailian')).all()
  const have = new Set(existing.map(r => String(r.voiceId)))
  const missing = BAILIAN_AUDIO_VOICES.filter(v => !have.has(v.voiceId))
  if (!missing.length) return
  const ts = now()
  db.insert(schema.aiVoices).values(missing.map(v => ({
    voiceId: v.voiceId,
    voiceName: v.voiceName,
    description: JSON.stringify(v.description),
    language: v.language,
    provider: 'bailian',
    createdAt: ts,
  }))).run()
  logTaskProgress('AIVoices', 'bailian-voices-seeded', {
    added: missing.map(v => `${v.voiceName}(${v.voiceId})`),
    hint: '按 voice_id 补缺失（新加的音色无需删表/手工 SQL）',
  })
}

// GET /ai-voices?provider=minimax
app.get('/', async (c) => {
  const provider = c.req.query('provider') || 'minimax'
  // ★ Claude: 百炼音色惰性入库 — 库里没有就补种这 4 个, 保证前端/agent 能列出来
  if (provider === 'bailian') ensureBailianVoices()
  const rows = db.select().from(schema.aiVoices)
    .where(eq(schema.aiVoices.provider, provider))
    .all()

  const parsed = rows.map(r => ({
    voice_id: r.voiceId,
    voice_name: r.voiceName,
    description: r.description ? JSON.parse(r.description) : [],
    language: r.language,
    provider: r.provider,
  }))

  return success(c, parsed)
})

// POST /ai-voices/sync
app.post('/sync', async (c) => {
  // 从数据库获取 minimax 的音频配置
  const rows = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, 'audio'))
    .all()
    .filter(r => r.isActive && r.provider === 'minimax')

  if (rows.length === 0) {
    return badRequest(c, 'No active minimax audio config found')
  }

  const config = rows[0]
  if (!config.apiKey) {
    return badRequest(c, 'MiniMax API key not configured')
  }

  // 调用 MiniMax get_voice API
  const resp = await fetch(joinProviderUrl(config.baseUrl, '/v1', '/get_voice'), {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ voice_type: 'all' }),
  })

  if (!resp.ok) {
    return badRequest(c, `MiniMax API error: ${resp.status}`)
  }

  const result = await resp.json() as any
  if (result.base_resp?.status_code !== 0) {
    return badRequest(c, result.base_resp?.status_msg || 'Failed to fetch voices')
  }

  const voices = (result.system_voice || []).filter((v: any) => shouldKeepVoice(v))
  const ts = now()

  // 先清空旧数据
  db.delete(schema.aiVoices).where(eq(schema.aiVoices.provider, 'minimax')).run()

  // 批量插入新数据
  const insertRows = voices.map((v: any) => ({
    voiceId: v.voice_id,
    voiceName: v.voice_name,
    description: JSON.stringify(v.description || []),
    language: extractLanguage(v.voice_id, v.voice_name),
    provider: 'minimax',
    createdAt: ts,
  }))

  if (insertRows.length > 0) {
    db.insert(schema.aiVoices).values(insertRows).run()
  }

  return success(c, { count: insertRows.length, message: `Synced ${insertRows.length} voices` })
})

/**
 * 从 voice_id 或 voice_name 推断语言
 */
function extractLanguage(voiceId: string, voiceName: string): string {
  const text = `${voiceId} ${voiceName}`.toLowerCase()
  if (text.includes('cantonese') || text.includes('粤')) return '粤语'
  if (text.includes('english') || text.includes('aussie')) return '英语'
  if (text.includes('japanese') || text.includes('日语')) return '日语'
  if (text.includes('korean') || text.includes('韩')) return '韩语'
  if (text.includes('spanish')) return '西班牙语'
  if (text.includes('portuguese')) return '葡萄牙语'
  if (text.includes('french')) return '法语'
  if (text.includes('indonesian')) return '印尼语'
  if (text.includes('german')) return '德语'
  if (text.includes('russian')) return '俄语'
  if (text.includes('italian')) return '意大利语'
  if (text.includes('arabic')) return '阿拉伯语'
  if (text.includes('turkish')) return '土耳其语'
  if (text.includes('ukrainian')) return '乌克兰语'
  if (text.includes('dutch')) return '荷兰语'
  if (text.includes('vietnamese')) return '越南语'
  if (text.includes('chinese') || text.includes('mandarin') || text.includes('中文')) return '中文'
  return '其他'
}

function shouldKeepVoice(voice: { voice_id: string, voice_name: string }) {
  const language = extractLanguage(voice.voice_id, voice.voice_name)
  if (language !== '中文' && language !== '粤语') return false

  const text = `${voice.voice_id} ${voice.voice_name}`.toLowerCase()

  const excludedPatterns = [
    'jingpin',
    '-beta',
    'cartoon_pig',
    'cute_boy',
    'lovely_girl',
    'clever_boy',
    'robot_armor',
    'news_anchor',
    'male_announcer',
    'radio_host',
    'hk_flight_attendant',
  ]

  return !excludedPatterns.some(pattern => text.includes(pattern))
}

export default app
