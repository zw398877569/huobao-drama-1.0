/**
 * ★ msg-20260729-026 —— 试听样本文本【按音色语种派生】（纯函数 · 可离线断言）
 *
 * 【为什么要有】
 *   用户 2026-12-30 现场反馈：「按韩语分配音色但试听还是中文」。
 *   根因（PM 已核实）：试听样本文本硬编码中文
 *   —— backend/src/services/tts-generation.ts 的 `你好，我是${characterName}。很高兴认识你，这是我的声音试听。`
 *   ⇒ 音色语种与样本文本语种【完全脱钩】：韩语音色念中文 ⇒ 用户听到的不是他要的那个语种。
 *
 * 【口径】（用户 2026-12-30 拍板，不得自行改）
 *   · 试听文本按【音色】的语种出（★ 不是按角色语种 —— 角色语种只管跨语种软提示）
 *   · 中文音色的样本文本【逐字不变】（改动前 = 改动后，AC3）
 *   · 音色语种判不出 ⇒ 回落成现状（中文样本 + 不报错），不许抛错打断试听
 *
 * 【为什么放独立文件】
 *   AC2 要求「语种 → 样本」是【纯函数 + 可离线断言】，不许写在请求处理里临时拼
 *   —— 独立文件 ⇒ 断言脚本可以直接 import，零 DB / 零请求 / 零扣费。
 */

/** 语种 → 试听样本模板（{name} = 角色名；★ 中文模板逐字 = 改动前的硬编码） */
export const VOICE_SAMPLE_TEXT_TEMPLATES: Record<string, string> = {
  // ★ 中文（改动前的原文，一个字不许动 —— AC3「中文音色逐字不变」）
  中文: '你好，我是{name}。很高兴认识你，这是我的声音试听。',
  // ★ 粤语：文本仍是中文（粤语音色用 Chinese,Yue 朗读中文文本 ⇒ 发音是粤语）
  粤语: '你好，我是{name}。很高兴认识你，这是我的声音试听。',
  英语: 'Hello, I am {name}. Nice to meet you, this is a sample of my voice.',
  日语: 'こんにちは、私は{name}です。お会いできてうれしいです。これは私の声のサンプルです。',
  韩语: '안녕하세요, 저는 {name}입니다. 만나서 반가워요. 이것은 제 목소리 샘플입니다.',
  俄语: 'Здравствуйте, я {name}. Рад познакомиться, это образец моего голоса.',
  西班牙语: 'Hola, soy {name}. Encantado de conocerte, esta es una muestra de mi voz.',
  法语: 'Bonjour, je suis {name}. Ravié de vous rencontrer, voici un échantillon de ma voix.',
  葡萄牙语: 'Olá, eu sou {name}. Prazer em conhecê-lo, esta é uma amostra da minha voz.',
  德语: 'Hallo, ich bin {name}. Schön, Sie kennenzulernen, dies ist eine Probe meiner Stimme.',
  意大利语: 'Ciao, sono {name}. Piacere di conoscerti, questo è un campione della mia voce.',
  土耳其语: 'Merhaba, ben {name}. Tanıştığımıza memnun oldum, bu benim sesimin bir örneği.',
  印尼语: 'Halo, saya {name}. Senang bertemu Anda, ini adalah contoh suara saya.',
  越南语: 'Xin chào, tôi là {name}. Rất vui được gặp bạn, đây là mẫu giọng nói của tôi.',
  阿拉伯语: 'مرحبا، أنا {name}. سعيد بلقائك، هذا نموذج صوتي.',
  印地语: 'नमस्ते, मैं {name} हूँ। आपसे मिलकर खुशी हुई, यह मेरी आवाज़ का नमूना है।',
  泰语: 'สวัสดีครับ ผมชื่อ{name} ยินดีที่ได้รู้จัก นี่คือตัวอย่างเสียงของผม',
  荷兰语: 'Hallo, ik ben {name}. Leuk u te ontmoeten, dit is een voorbeeld van mijn stem.',
  波兰语: 'Dzień dobry, jestem {name}. Cieszę się, że się poznajemy, to jest próbka mojego głosu.',
  罗马尼亚语: 'Bună ziua, sunt {name}. Mă bucur că v-am cunoscut, aceasta este o probă a vocii mele.',
  希腊语: 'Γεια σας, είμαι {name}. Χαίρω που σας γνώρισα, αυτό είναι ένα δείγμα της φωνής μου.',
  捷克语: 'Dobrý den, jsem {name}. Rád vás poznám, toto je ukázka mého hlasu.',
  芬兰语: 'Hei, olen {name}. Mukava tavata, tämä on näyte äänestäni.',
  乌克兰语: 'Привіт, я {name}. Радий знайомству, це зразок мого голосу.',
  保加利亚语: 'Здравейте, аз съм {name}. Радвам се да се запознаем, това е моя пробен глас.',
  丹麦语: 'Hej, jeg er {name}. Rart at møde dig, dette er en prøve af min stemme.',
  希伯来语: 'שלום, אני {name}. נעים מאוד להכיר אותך, זהו דוגמה לקולי.',
  马来语: 'Salam, saya {name}. Senang bertemu anda, ini adalah contoh suara saya.',
  波斯语: 'سلام، من {name} هستم. از آشنایی با شما خوشحالم، این نمونه‌ای از صدای من است.',
  斯洛伐克语: 'Dobrý deň, som {name}. Rád vás spoznám, toto je ukážka môjho hlasu.',
  瑞典语: 'Hej, jag är {name}. Trevligt att träffa dig, det här är ett exempel på min röst.',
  克罗地亚语: 'Bok, ja sam {name}. Drago mi je upoznati vas, ovo je uzorak mog glasa.',
  菲律宾语: 'Kumusta, ako si {name}. Maligaya kong makasigilat kayo, ito ang sampula ng aking boses.',
  匈牙利语: 'Szia, {name} vagyok. Örülök, hogy megismerkedhünk, ez a hangom mintája.',
  挪威语: 'Hei, jeg er {name}. Hyggelig å treffe deg, dette er et eksempel på stemmen min.',
  斯洛文尼亚语: 'Pozdravljen, sem {name}. Veseli me, da se spoznava, to je vzorec mojega glasu.',
  加泰罗尼亚语: 'Hola, soc {name}. És un plaer conèixer-te, aquesta és una mostra de la meva veu.',
  新挪威语: 'Hei, eg er {name}. Lett å møte deg, dette er eit døme på stemmen min.',
  泰米尔语: 'வணக்கம், நான் {name}. உங்களைச் சந்தித்து மகிழ்ச்சி, இது என் குரலின் மாதிரி.',
  南非荷兰语: "Hallo, ek is {name}. Baie vreug om jou te ontmoet, dit is 'n monstersampie van my stem.",
}

/** 判不出语种时的回落语种（★ = 改动前的中文样本 ⇒ 行为与改动前一致） */
export const SAMPLE_TEXT_FALLBACK_LANGUAGE = '中文'

/** 已登记样本模板的语种清单（可离线断言用） */
export function listSampleTextLanguages(): string[] {
  return Object.keys(VOICE_SAMPLE_TEXT_TEMPLATES)
}

/**
 * 试听样本文本（纯函数）
 * @param characterName 角色名（原样嵌入样本）
 * @param language      音色语种（来自 resolveVoiceLanguage；判不出 / 未登记 ⇒ 回落中文）
 * @returns 该音色语种的样本文本
 */
export function voiceSampleText(characterName: string, language?: string | null): string {
  const name = String(characterName ?? '').trim() || '角色'
  const lang = String(language ?? '').trim()
  const tpl = VOICE_SAMPLE_TEXT_TEMPLATES[lang] ?? VOICE_SAMPLE_TEXT_TEMPLATES[SAMPLE_TEXT_FALLBACK_LANGUAGE]
  return tpl.replace('{name}', name)
}

/** 该音色语种是否有专属样本（判据：不是回落到中文） */
export function hasDedicatedSampleText(language?: string | null): boolean {
  const lang = String(language ?? '').trim()
  return !!lang && !!VOICE_SAMPLE_TEXT_TEMPLATES[lang] && lang !== SAMPLE_TEXT_FALLBACK_LANGUAGE
}
