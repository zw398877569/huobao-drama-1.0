/**
 * ★ qa-20261209-003 断言 —— 道具图『用途描述』剥离必须打在【route 真实输入】上 (prop.prompt 优先)
 *
 *   cd backend && npx tsx ../scripts/assert/assert-prop-prompt-usage-strip-en-20261209-003.ts
 *
 * 【为什么单独一张断言】
 *   040 单的断言用的是 props.description (中文) 做样本, 而 route 的优先级是
 *   prompt 优先 (现网 113/113 条 props 的 prompt 都非空 ⇒ 全部走 prompt)
 *   ⇒ 断言绿、线上没修 (假绿)。本单把『route 真实输入』抽成共享纯函数
 *   resolvePropImageSource(), route 与断言共用 ⇒ 结构上杜绝再犯。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求 (纯函数断言)。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  stripPropUsageDescription,
  stripHumanSurfaceFromEnglish,
  resolvePropImageSource,
  PROP_HUMAN_SURFACE_TERMS,
} from '../../backend/src/utils/image-negative-phrases.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const propsRouteSrc = read('backend/src/routes/props.ts')
const imagesRouteSrc = read('backend/src/routes/images.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')

/* ── props id=108 的 prop.prompt 原文 (route 真实输入, 英文) ─────────────── */
const PROP_108_PROMPT = `A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly, extreme close-up, shallow depth of field, warm amber oil-lamp lighting, cinematic period horror realism, 35mm film grain`

/* ── props id=108 的 description 原文 (兜底路径) ───────────────────────── */
const PROP_108_DESC = `一支细长的羊毫毛笔，笔杆色泽沉暗，笔尖蘸有未干的墨与一点红。用它一笔一笔在摊平的人皮上描出眉、眼、唇，是画皮女完成画像的核心工具；结尾仍被她握在指尖转过半圈，笔尖朝外指向窗外。`

/* 正常道具 (没有用途描述) —— 逐字不变的对照 */
const NORMAL_PROP = 'a slender brass key with a toothed bit, worn patina, lying on a wooden table, warm side light, shallow depth of field, cinematic still'

const FORBIDDEN = ['human skin', 'stretched human skin', 'skin', 'brow', 'brows', 'eyes', 'lips', 'face', 'facial features']

/* ── 生产库全部 113 条 props.prompt 原文 (2026-12-09 只读拉取, 逐字) ─────────
   ★ qa-20261209-003 追加项: 断言必须用【生产真实 props prompt】做样本 ——
     合成样本会漏掉真实措辞的多样性 (上一版就是这么漏的: 断言绿 / 线上没修)。
   ★ 这一整份样本集把 QA 的复算【固化成断言】: 跑一遍, 只有 id=108 被剥, 其余 112 条逐字不变。 */
const PROPS_REAL: Array<{ id: number; name: string; prompt: string }> = [
  { id: 1, name: "琥珀色的酒", prompt: "A small half-filled glass of amber-colored liquor on a dark wooden bar counter, glowing warmly under a dim yellow overhead light, dust particles floating in the beam, the glass bottle with faded label on the shelf behind, vintage 1980s aesthetic, moody noir lighting, ultra-realistic still life photography." },
  { id: 2, name: "老式镜子", prompt: "An antique standing mirror with a tarnished wooden frame at a dim bar counter, surface misted with steam and water droplets, dim warm yellow light glowing from above, faint reflection visible through the fog, vintage 1980s bar atmosphere, moody and slightly surreal, ultra-realistic photography, shallow depth of field." },
  { id: 3, name: "泛黄的便签纸", prompt: "A small aged yellow sticky note with delicate feminine handwriting, slightly curled edges, pinned on a wall covered with hundreds of similar notes in a windowless dim bar, warm dim yellow light illuminating the paper, vintage handwritten Chinese characters visible, moody nostalgic atmosphere, ultra-realistic close-up photography." },
  { id: 4, name: "戒指", prompt: "A simple silver wedding-style ring placed on a dark wooden bar counter, dim warm yellow spotlight from above, subtle reflections on the metal surface, vintage bar atmosphere, melancholic mood, ultra-realistic still life macro photography, shallow depth of field." },
  { id: 5, name: "红色按钮", prompt: "a small round red button device the size of palm, glossy smooth surface like polished red jade or coral, vivid bright red color, slightly convex shape with subtle golden rim, mystical ominous aura, floating in divine golden light, photorealistic 3D render style, dark stone temple background, dramatic spotlight, cinematic close-up, ultra detailed texture" },
  { id: 6, name: "按钮", prompt: "小型圆形金属按钮, 约一元硬币大小, 古铜色金属质感略带磨损划痕, 边缘隐约可见细微符文纹路, 悬浮于云端时散发微弱金色辉光, 整体写实细节质感, 可被狗爪扒开叼起, 惊悚奇幻风格" },
  { id: 7, name: "深蓝色保温箱", prompt: "A dark navy blue hard-shell insulated delivery box, rectangular with rounded corners, scuffed matte surface with light scratches and worn edges, a black plastic carry handle on top, a slightly ajar lid revealing the corner of a cardboard food container, on a wet concrete floor, cinematic close-up product shot, cool dim indoor light, realistic, no people" },
  { id: 8, name: "黑色雨衣", prompt: "A black hooded long raincoat made of glossy waterproof fabric, water droplets beading and running down the hem and shoulders, wet reflective folds, suspended droplets dripping off the bottom edge, hanging in dim cold corridor light, cinematic close-up detail shot, desaturated grey-green tones, realistic, no people visible" },
  { id: 9, name: "手机（订单备注屏）", prompt: "Close-up of a smartphone screen held in a hand, rain droplets on the glass, a delivery order app interface with a note field displaying Chinese text, dark mode UI with orange accent buttons, blurred wet stairwell background, screen glow as the light source, cinematic macro shot, high detail, no face visible" },
  { id: 10, name: "501暗红门牌", prompt: "A small dark-red metal apartment number plate reading 501, mounted on a rusted steel door, one corner chipped exposing bare metal, dim cold fluorescent light raking across the scratched surface, corridor concrete wall behind, cinematic detail shot, shallow depth of field, realistic, no people" },
  { id: 11, name: "门铃按钮", prompt: "A small round brass doorbell button on a worn metal door frame, a tiny red indicator LED glowing softly, scratched metal surround, cold dim corridor light, shallow depth of field macro detail, realistic cinematic still, no people" },
  { id: 12, name: "一碗面", prompt: "A ceramic bowl of hot noodles on a worn dark-wood table, visible steam curling upward, a pair of wooden chopsticks resting across the bowl, warm yellow bulb light pooling on the tabletop, dim aged apartment interior softly out of focus behind, cinematic close-up, warm amber tones, realistic, no people" },
  { id: 13, name: "深蓝色外卖保温箱", prompt: "Square dark navy blue insulated delivery food box, hard plastic body with scuffed edges and scratches, black shoulder strap, silver latch clasp on the lid, subtle water droplets on the surface, realistic product photography style, soft neutral lighting, plain grey background, no people" },
  { id: 14, name: "手机（订单备注屏）", prompt: "Modern smartphone with slightly worn bezel, screen displaying a food delivery order page with a note field containing Chinese text, wet fingerprint smudges on the glass, screen glowing cool white in dim surroundings, realistic close-up macro shot, shallow depth of field, no people" },
  { id: 15, name: "501室铁门与门牌", prompt: "Old grey steel security door with peephole, chipped dark red enamel number plate reading white digits 501 with one corner paint loss exposing bare metal, small round doorbell button with a red indicator light, worn hallway background, realistic detail shot, low warm-cool mixed lighting, no people" },
  { id: 16, name: "一碗冒热气的面", prompt: "Single bowl of steaming handmade noodles in a white ceramic bowl with a chipped rim, topped with a few green vegetable leaves and a slice of meat, white steam rising, on a scratched dark wooden table, warm amber tungsten lighting, realistic food photography with soft backlight on the steam, no people" },
  { id: 17, name: "深蓝色保温箱", prompt: "Hard rectangular delivery insulated box for food couriers, deep navy blue plastic shell with molded lid and latch clips, worn white thermal-liner sticker peeling on the side, silver reflective inner lining, water droplets on the surface, studio product shot on neutral gray background, soft even lighting, realistic detail" },
  { id: 18, name: "501门牌", prompt: "Small rectangular metal apartment door plate reading '501', dark red painted metal with chipped paint peeling off one corner revealing the base metal, faded white numerals, mounted on a worn dark steel door, close-up macro shot, dim corridor light, realistic cinematic detail" },
  { id: 19, name: "门铃按钮", prompt: "Round metal doorbell push button on a dark steel door frame, oxidized dull surface with fingerprints and worn polish, tiny red indicator light glowing faintly, extreme close-up, dark rainy corridor background bokeh, moody cinematic lighting, realistic" },
  { id: 20, name: "手机订单备注", prompt: "Black smartphone held in one hand, screen showing a food delivery order page with a customer note field containing Chinese text, cool blue screen glow illuminating fingers, rainy dark background, extreme close-up over-the-shoulder shot, realistic cinematic detail, high screen readability" },
  { id: 21, name: "一碗热气面", prompt: "Large white porcelain bowl of clear broth noodles on an old wooden table, noodles coiled in the soup, a few greens and two chunks of braised pork floating on top, white steam rising, warm amber tungsten light from above, dark worn background, realistic cinematic food close-up, shallow depth of field" },
  { id: 22, name: "老旧木桌", prompt: "Old dark brown wooden dining table, deep scratches and oil stains on the surface, worn frayed edges, thick sturdy legs, an old floral tablecloth half covering it, warm amber lamp light from above, dim apartment interior background, realistic cinematic detail" },
  { id: 23, name: "深蓝色保温箱", prompt: "A deep navy blue rectangular delivery thermal food box, hard shell with matte plastic texture, black latch clips on the lid, slightly scuffed edges, faded courier logo sticker on the side, standing upright on wet concrete, rain droplets on the surface, isolated on neutral grey background, product photo, no people" },
  { id: 24, name: "手机", prompt: "A black smartphone held in one hand, screen glowing with a bright food-delivery order page, white text order remarks visible in a note field, cool white screen light reflecting on fingertips, dim rain-dark background, close-up macro detail shot, no faces, no people" },
  { id: 25, name: "一碗热气升腾的面", prompt: "A white ceramic bowl of plain noodles with white steam rising, chopped green scallions floating on the broth surface, a pair of wooden chopsticks resting across the bowl rim, placed on a scratched old wooden table, warm amber lamp light from the side, steam curling into the light, shallow depth of field, no people" },
  { id: 26, name: "501室铁门与门牌", prompt: "An old dark red metal apartment door in a weathered corridor, a small chipped red doorplate marked with the number 501, one corner of paint peeled off, a round doorbell button beside the frame with a tiny glowing indicator lamp, thin warm yellow light leaking through the door crack, damp concrete wall, cinematic detail shot, no people" },
  { id: 27, name: "白玉簪", prompt: "A single translucent white jade hairpin with a ruyi-shaped carved head, warm ivory luster, lying on dark wooden desk surface, soft side lighting, macro product shot, ancient Chinese accessory, no people" },
  { id: 28, name: "白纸伞", prompt: "An old off-white paper umbrella with bamboo ribs, two ribs snapped and bent, lying collapsed on dry grass beside a weathered grey stone tablet, dusk golden backlight, cinematic still life, ancient Chinese prop, no people" },
  { id: 29, name: "玉佩", prompt: "A small plain celadon jade pendant on a dark cord, smooth polished surface with subtle cloud texture, resting on an open palm of a hand in a scholar's sleeve, warm indoor candlelight, close-up, ancient Chinese token, no full figure" },
  { id: 30, name: "六折描金梅花纹聘书", prompt: "A six-folded red paper betrothal letter with gold-leaf plum blossom pattern, partially unfolded on a red lacquer tray, faint gold shimmer, candlelight, macro detail shot, ancient Chinese wedding document, no people" },
  { id: 31, name: "描金礼盒与红结流苏", prompt: "A red lacquer gift box with gold filigree, tied with a large crimson silk knot and dangling gold tassels, resting on a dark wooden table beside a lacquer tray, warm dim interior light, detail shot, ancient Chinese wedding props, no people" },
  { id: 32, name: "红漆描金喜字礼箱", prompt: "A row of red lacquered gift boxes carried through a rainy night street, each box pasted with a gold-embossed double happiness character, torch light reflecting on wet stone road, motion blur background, cinematic night scene prop, no people" },
  { id: 33, name: "红花轿", prompt: "A traditional Chinese red wedding sedan chair with embroidered floral canopy, red tassel fringe, curtain slightly open and empty, carried along a misty narrow dirt mountain path at dawn, cold blue storm clouds behind, cinematic wide shot, no people visible inside" },
  { id: 34, name: "灰色石碑", prompt: "A weathered cracked grey stone tablet with four carved Chinese characters reading a grave name, faint dark crimson staining running down the carved strokes, fresh earth mound and white mourning banners at its base, dusk golden side light, cinematic, no people" },
  { id: 35, name: "祭奠白幡", prompt: "Plain white mourning banners on thin bamboo poles stuck in a fresh earth mound, fabric fluttering in the wind, blurred grey stone tablet behind, dusk warm backlight, sparse melancholic composition, no people" },
  { id: 36, name: "梁祝书卷", prompt: "An old handwritten Chinese book scroll partially unrolled on a dark wooden desk, ink characters visible on aged paper, corner lifted by a draft, single oil lamp casting warm light, macro shot, literary prop, no people" },
  { id: 37, name: "油灯", prompt: "A small plain ceramic oil lamp on a dark wooden desk, flickering amber flame slightly disturbed by wind, warm pool of light on surrounding wood grain, deep shadows, night interior, cinematic still life, no people" },
  { id: 38, name: "六折描金梅花纹聘书", prompt: "A hexagonal folded red marriage letter scroll with gilded plum blossom pattern on the cover, glossy lacquer-like surface catching warm light, slightly crumpled fold edges, traditional Chinese betrothal document, isolated on dark background, photorealistic prop photography, warm rim light, 8K." },
  { id: 39, name: "红漆描金托盘", prompt: "Red lacquer ceremonial tray with gold-painted plum blossom pattern and raised gilded rim, holding a folded red letter and a small gift box, placed on a dark wood table, photorealistic, warm side light, glossy highlights, 8K." },
  { id: 40, name: "描金礼盒红结", prompt: "Small square gift box with gold-leaf pattern and a red silk ribbon tied in a bow on top, sitting on a red lacquer tray, warm candlelight highlight on the gold leaf, traditional Chinese betrothal gift, photorealistic prop still life, 8K." },
  { id: 41, name: "铜烛台", prompt: "Antique bronze candlestick holder with melted wax pooled in its round drip pan, a short burnt-down candle stub, warm flickering flame, dark background, patina metal texture, photorealistic, cinematic warm key light, 8K." },
  { id: 42, name: "烧焦的聘书一角", prompt: "A small torn triangular corner of a red hexagonal letter with gilded plum blossom pattern, edges blackened and burnt, curled and brittle, held in a woman's silk sleeve, photorealistic macro detail, warm dim light, 8K." },
  { id: 43, name: "西院门锁", prompt: "Heavy iron padlock and ring on a weathered wooden gate door of an old Chinese courtyard, rust patina, iron bolts, dim night lighting, photorealistic detail, cold blue shadows with distant warm light, 8K." },
  { id: 44, name: "《梁祝》书卷", prompt: "A traditional Chinese hand-bound book scroll of Liang Shanbo and Zhu Yingtai, thread-bound pages slightly curled and water-stained, faded blue-grey cover, one page visibly missing from the middle of the rolled section, damp sheen and dripping edges, soft neutral background, soft diffused studio light, ultra detailed object photography, no people" },
  { id: 45, name: "素白油纸伞", prompt: "A plain white Chinese oil-paper parasol, bamboo ribs, blank unprinted oiled paper stretched taut, slightly translucent surface revealing fine rib shadows, water droplets beading and running along the edge, damp sheen, soft neutral background, soft diffused studio light, ultra detailed object photography, no people" },
  { id: 46, name: "老陈面馆旧木招牌", prompt: "Weathered handmade wooden signboard with four hand-painted Chinese characters, chipped faded paint, slightly crooked on a rusted iron bracket, isolated product shot on plain background" },
  { id: 47, name: "老灶汤锅", prompt: "Seasoned cast-iron soup pot on a worn brick stove, dark crusted oil ring on the rim, blackened metal handles, steam haze, isolated shot on plain background" },
  { id: 48, name: "竹蒸笼", prompt: "Tall stack of woven bamboo steamer baskets with bamboo lids, faint wisps of white steam rising, weathered rattan texture, isolated product shot on plain background" },
  { id: 49, name: "泛黄营业执照", prompt: "Yellowed business licence document in a cracked plastic frame, faded red official stamp, hung on an oil-stained wall, isolated close-up" },
  { id: 50, name: "合同文件夹", prompt: "Black leather document folder with printed lease contract pages fanned out, a pen clipped to the edge, isolated product shot on plain background" },
  { id: 51, name: "开业花篮与打卡牌", prompt: "Fresh flower baskets with glossy red ribbons beside a printed photo check-in sign board, brand new retail finish, isolated product shot on plain background" },
  { id: 52, name: "复合调味包", prompt: "Industrial foil seasoning sachets printed with bold Chinese characters, stacked in an open cardboard box, clinical factory packaging, isolated product shot on plain background" },
  { id: 53, name: "手写菜单", prompt: "Handwritten menu on a yellowed paper sheet taped to a rough plaster wall, uneven brush characters, curling tape corners, isolated close-up" },
  { id: 54, name: "团餐名片", prompt: "Simple white business card with printed company name and contact lines lying on a worn wooden counter, shallow depth of field, isolated close-up" },
  { id: 55, name: "转让告示", prompt: "Red paper transfer notice handwritten in black marker taped on a dusty glass door, wrinkled curling edges, faint reflection, isolated close-up" },
  { id: 56, name: "红纸灯笼", prompt: "Row of glowing red paper lanterns strung on a wire, warm internal light, faint smoke haze, ribbed paper texture, night ambience, isolated shot on plain background" },
  { id: 57, name: "「42」金属床号牌", prompt: "Close-up of a small brushed metal hospital bed number plate engraved with the number 42, mounted on a worn pale green corridor wall, a tiny handwritten paper slip taped to the corner with its edges lifting, a cold flashlight beam grazing the metal surface, macro detail, shallow depth of field, no people, cinematic realism, muted grey-green palette." },
  { id: 58, name: "手写便签「空床」", prompt: "Macro close-up of a small rough handwritten paper slip with two handwritten Chinese characters for empty bed, its corners lifted and curling, tucked under the corner of a metal number plate on a pale green hospital wall, cold directional light, shallow depth of field, visible paper fibers and creases, no people, cinematic realism." },
  { id: 59, name: "塑封工牌", prompt: "Close-up of a laminated plastic hospital staff ID badge pinned to a white nurse uniform chest, card face outward with a worn whitened crease across one corner, then flipped so only the blank back and the metal pin remain, blurred counter surface and edge of a whiteboard behind, cool fluorescent light, macro detail, shallow depth of field, no people visible." },
  { id: 60, name: "夜班交接表格", prompt: "Close-up of a ruled hospital night-shift handover form on a white counter, paper divided into printed grid columns, one column holding a single handwritten digit, a signature inked in one row, several identical forms stacked neatly at the side, one black pen resting on a line, cool overhead fluorescent light, macro detail, shallow depth of field, no people, muted white-grey palette, realistic." },
  { id: 61, name: "黑色签字笔", prompt: "Macro close-up of a black ballpoint pen tip pressed onto a ruled hospital handover form, the tip paused and a slow dark ink blot blooming on the paper before a single stroke is written, a few already-signed forms blurred at the lower left, cool fluorescent light, extreme close detail, shallow depth of field, no people, cinematic realism, muted palette." },
  { id: 62, name: "翻盖记录夹", prompt: "Close-up of a worn dark clipboard with a metal spring clip held at waist height, inside a dense grid of printed horizontal rows, the clip edge lifted as if just dragged across one row, dim corridor backlight, macro detail, muted grey-green palette, no face visible, cinematic realism." },
  { id: 63, name: "夜班手册与夹层薄纸", prompt: "Macro close-up of a small worn paperback duty manual with curled page corners held open, dense ruled grid pages, the last page flipped to reveal a thinner sheet of paper half exposed between laminated layers, faint warm yellow desk lamp glow mixed with cool fluorescent light, shallow depth of field, no people, realistic, muted yellow-green palette." },
  { id: 64, name: "42号房门", prompt: "Close-up of an old hospital room door at night with a small metal plate reading 42 at the upper right, paint worn white along the bottom edge, a worn brass handle pressed down, the door opening to reveal not light but absolute blackness inside, no light under the door, cold overhead corridor light raking across the wood grain, high contrast, no people, cinematic realism, muted grey palette." },
  { id: 65, name: "旧棉被", prompt: "Extreme close-up of an old cotton hospital blanket on a narrow bed, visible woven fabric texture and pressed folds, a bare hand resting palm-down flat on the surface in extremely low residual light, everything around swallowed by blackness, chiaroscuro lighting, minimal detail, cinematic realism, no face, ominous." },
  { id: 66, name: "交接白板", prompt: "Close-up of a small whiteboard standing on a hospital nurse station counter with one vertical column of handwritten entries and a single digit written at the top, the rest of the column left blank, a ruled paper form lying beside it, cool fluorescent overhead light with slight glare on the glossy board surface, macro detail, shallow depth of field, no people, realistic, muted white-grey palette." },
  { id: 67, name: "007工牌", prompt: "Close-up of a rectangular employee ID badge on a dark wood-grain laminate desk, deep brown wood-textured frame, blank slot for a printed job number, badge turned face-up with the number slot still empty, black fabric lanyard coiled nearby, a hand pushing it aside from the edge of frame, cool screen glow spilling from the side, realistic cinematic product shot, no people" },
  { id: 68, name: "客服耳麦", prompt: "Macro close-up of a white narrow-headband call headset on a dark wood-grain desk, single scuffed whitish scratch across one earcup, soft rubber ear pad, a hand pushing the earcup toward the side of the head, cool blue-white screen light, shallow depth of field, realistic cinematic detail shot, no people" },
  { id: 69, name: "话务屏", prompt: "Close-up of a modern business call-handling monitor, an incoming-call bar on the ninth call with a running timer at one minute twelve seconds, a fully greyed-out keycap with a blank key name, a small caption beside it indicating it could jump back to the previous call, two side-by-side yes-or-no option boxes, an assessment question numbered seven with an empty prompt line and a thirty-second countdown, cool pale blue-white screen glow, realistic cinematic screen close-up, no people" },
  { id: 70, name: "队列屏", prompt: "Full-frame shot of a tall vertical queue display board above a service counter, three columns of job numbers, elapsed wait-time counters and status flags, the bottom row left as a dark empty slot reserved for the tenth call that later lights up with the caller-number field reading 0108, cool white screen glow, teal-slate office darkness around it, realistic cinematic, no people" },
  { id: 71, name: "排班屏", prompt: "Close-up of a small angled desk monitor showing a shift-schedule spreadsheet, one row per job number with names in each cell, the 007 cell conspicuously blank and left white, identical framing to a previous shot, cool neutral screen light, dark wood desk and blurred queue board behind, realistic cinematic, no people" },
  { id: 72, name: "折角手册", prompt: "Close-up of a thin paper manual lying open beside a keyboard, one page corner folded over, that folded page left deliberately blank with only a line of space left, aged off-white paper, dark wood desk, warm desk lamp edge light, realistic cinematic detail shot, no people" },
  { id: 73, name: "方章", prompt: "Extreme close-up of a small square office stamp lying beside a new ID badge on a dark wood desk, stamp face turned away from camera and hidden, metal edge catching a warm lamp highlight, realistic cinematic macro, no people" },
  { id: 74, name: "转接键与升级键", prompt: "Macro close-up of a keyboard corner with three adjacent keys, one keycap fully greyed out and dull with zero specular highlight and an empty key name, a fingertip stopping one inch above it, cool dark key tones and pale screen edge light, realistic cinematic macro, no people" },
  { id: 75, name: "工单列表屏", prompt: "Close-up of a ticket-list panel on a business monitor, three columns for pending callback, overtime and escalated tickets, ticket id A008 sitting in the escalated column with its status cell conspicuously empty and stalled, cool pale screen glow, realistic cinematic, no people" },
  { id: 76, name: "质检屏", prompt: "Full-frame shot of a quality-inspection monitor showing three rows, job number, handling result and a score row reading minus two, cool neutral screen light on a dark desk, realistic cinematic, no people" },
  { id: 77, name: "A007工单小票", prompt: "Close-up of a small paper ticket slip on a dark wood-grain desk with a square stamp pressed onto it, faint printed ticket id A007, corner slightly curled, cool screen glow raking across the paper, realistic cinematic detail shot, no people" },
  { id: 78, name: "转接计数区", prompt: "Macro close-up of a transfer counter panel on a call-handling monitor, a numerator over a denominator readout, digits stepping from one of three to four of three so the numerator exceeds the denominator, an adjacent greyed-out keycap with no highlight, cool pale blue-white screen glow, realistic cinematic screen detail, no people" },
  { id: 79, name: "黄色便利贴", prompt: "Close-up of a square yellow sticky note at the corner of a dark wood-grain laminate desk, one handwritten line reading a 14:30 callback time, one corner lifted and brittle white with age, a hand pressing the opposite edge flat, cool screen glow raking across the paper, realistic cinematic detail shot, no people" },
  { id: 80, name: "A008倒计时格", prompt: "Close-up of a standalone countdown cell on a business monitor, the value first frozen at three seconds and later dropped past zero to minus two and still descending, a hand hovering just above the cell, identical framing between the two shots, cool pale screen glow on a dark desk, realistic cinematic screen detail, no people" },
  { id: 81, name: "录音波形", prompt: "Macro close-up of a solid-block audio waveform strip on a quality-inspection screen, one continuous band of uneven solid blocks with a small perfectly flat empty segment in the middle, a thin playhead needle resting on the flat segment, cool pale blue-white screen glow, dark blurred desk behind, realistic cinematic screen detail, no people" },
  { id: 82, name: "质检大屏", prompt: "Full-frame wall-mounted quality-inspection board in a dark night-shift office, three illuminated columns labeled sampled-today, deducted-points and ranking, the deducted-points column initially blank, later showing a single row of minus two, the ranking column bottom row reading 007, cool white screen glow against teal-slate darkness, realistic cinematic, no people" },
  { id: 83, name: "质检评分表", prompt: "Close-up of a quality score table on a monitor, three rows for speech standard, handling time and compliance, the compliance row score cell just flipped to minus two, thin grid lines, cool neutral screen light, realistic cinematic screen detail, no people" },
  { id: 84, name: "绩效表", prompt: "Close-up of a printed performance sheet with three rows for job number, monthly score and ranking, paper taped to a dark office wall beside a printed notice, aged off-white stock, warm desk lamp edge light raking across it, realistic cinematic detail shot, no people" },
  { id: 85, name: "转正名额告示", prompt: "Close-up of a plain printed paper notice taped to a dark office wall stating that one probation-confirmation slot is available this period, a fingertip resting at the paper edge, torn tape corners, cool screen glow and warm lamp edge light, realistic cinematic detail shot, no people" },
  { id: 86, name: "纸质回访单", prompt: "Close-up of a paper callback form on a dark wood-grain laminate desk, a printed header line, several blank body lines and a bottom column left for the visited work-order number, the sheet being pulled two inches toward the viewer by a hand, cool screen glow raking across the paper, realistic cinematic detail shot, no people" },
  { id: 87, name: "合着的手册", prompt: "Close-up of a closed thin paper manual pressed beside a keyboard, a single old crease line across its cover, worn off-white pages visible at the edge, a hand withdrawing from its surface, dark wood desk, warm lamp edge light, realistic cinematic detail shot, no people" },
  { id: 88, name: "考核题", prompt: "Close-up of an assessment question on a call-handling monitor, question number seven with a deliberately empty prompt line, a thirty-second countdown timer in the lower corner, two side-by-side option boxes later showing a single checkmark in one box and an empty box beside it, timer reading twenty-one seconds, cool pale blue-white screen glow, realistic cinematic screen detail, no people" },
  { id: 89, name: "新工牌0108", prompt: "Close-up of a new plastic employee ID badge lying face-up on a dark wood-grain desk, the number 0108 printed on the card face, a small empty slot left under the card face, different material and shape from the old wood-framed badge, a fingertip pressing down on the four digits, cool screen glow, realistic cinematic product shot, no people" },
  { id: 90, name: "死亡原因（本人陈述）表格", prompt: "Close-up of a single printed A4 bureaucratic form on a grey desk, header line reading a mandatory death-cause self-statement field, a small bold \"required\" imprint beside it, empty ruled box in the middle, faint repeated press indentations on the paper, tiny printed instruction block at the lower right corner, one corner slightly curled up, a small printed number A007 on the edge, clean white office paper under cold fluorescent light, shallow depth of field, no people, no hands." },
  { id: 91, name: "黑色签字笔", prompt: "Extreme close-up of a slim black ballpoint pen held between fingers, the tip hovering just above the edge of a white printed form, glossy black barrel catching a thin cold highlight, a faint ink bead at the tip, plain grey desk surface bokeh behind, cold white overhead light, macro photography, no people, no faces." },
  { id: 92, name: "红笔", prompt: "Extreme close-up of a red felt-tip marker drawing a circle around five handwritten Chinese characters on a white printed form, the stroke caught mid-way and tapering off, saturated crimson ink bleeding slightly into the paper fibers, cold white desk light, high contrast, macro photography, no people, no faces." },
  { id: 93, name: "排号屏", prompt: "Straight-on shot of a wall-mounted rectangular LED queue-number display board glowing in a dark institutional room, a single short alphanumeric number glowing cold cyan-white in the centre of the otherwise black screen, faint pixel grid and scanline texture visible, thin bezel and mounting bracket, cold ambient glow spilling onto the adjacent grey wall, cinematic, no people." },
  { id: 94, name: "考核结果单", prompt: "Close-up of a freshly printed A4 result slip on a grey desk, its edges still slightly curled and warm-looking, one line bearing a printed name followed by a stamped status, a lower row revealing a reviewer field filled in the same handwriting, fresh toner slightly grey on white paper, a faint warm rim of residual heat light against the cold desk, overhead fluorescent light, no people, no hands." },
  { id: 95, name: "翠面锯齿人皮", prompt: "A single human skin sheet laid flat, pale green iridescent surface, jagged saw-tooth torn edges, faint blood staining, eerie folk-horror prop, studio product shot on dark background, no people, no text." },
  { id: 96, name: "描画人皮的彩笔", prompt: "An old worn Chinese brush with fine tip dipped in dark red pigment, resting on a wooden plank bed, dim oil-lamp light, close-up prop shot, no people, no text." },
  { id: 97, name: "井台", prompt: "An old stone well platform at a narrow alley end, mossy worn rim, faint lamplight from a closed wooden door nearby, night atmosphere, empty scene, no people, no text." },
  { id: 98, name: "路边柳树", prompt: "A drooping old willow tree beside a dusty outskirts road, long hanging branches, golden dusk backlight, empty rural scene, no people, no text." },
  { id: 99, name: "三副碗筷", prompt: "Three sets of old chipped porcelain bowls and worn wooden chopsticks on a square wooden table, two oil lamps glowing beside them, dim rural hall interior, empty scene, no people, no text." },
  { id: 100, name: "墙根破瓦罐", prompt: "A cracked old clay jar with a chipped rim sitting in dirt at the base of a crumbling wall, weeds around it, cold blue night light, empty scene, no people, no text." },
  { id: 101, name: "粗木门闩", prompt: "A thick round wooden door bolt bar mounted on a rough plank door, dark old wood with iron staples, dawn light leaking through the door crack, close-up prop shot, no people, no text." },
  { id: 102, name: "羊毫彩笔", prompt: "A worn Chinese goat-hair calligraphy brush with a dark stained bamboo shaft and a wet pointed tip loaded with black ink and a trace of vermilion red, resting on folded white cloth, dramatic warm side lighting from an oil lamp, macro product still, plain dark blurred background, no people" },
  { id: 103, name: "人皮", prompt: "A single full human skin laid flat and spread open like an old garment, limbs stretched out symmetrically, uneven discolored surface with faint old scars, bold black painted eyebrows and eyes plus a red painted lip line, pale waxy translucent texture, dim amber oil-lamp lighting from one side, unsettling cinematic still life, blurred dark room background, no people" },
  { id: 104, name: "铜镜", prompt: "An antique bronze mirror with tarnished green patina and a darkened hazy reflective surface, set on a simple wooden stand on a dusty table, faint dim reflection of a paper window, warm amber lamplight, shallow depth of field close-up still life, Chinese period drama, no people" },
  { id: 105, name: "折扇", prompt: "A closed old Chinese folding fan with pale yellowed paper leaves and worn dark bamboo ribs, gripped slightly crumpled in a hand-like pose, soft warm lamplight from the side, shallow depth of field, blurred night alley background, period drama prop close-up, no people" },
  { id: 106, name: "更灯与梆子", prompt: "A traditional Chinese night watchman's round paper lantern glowing warm yellow on a long wooden pole beside a small round hardwood clapper, swinging gently, casting rippling light across wet grey stone alley floor, night atmosphere with faint mist, cinematic period detail shot, no people" },
  { id: 107, name: "褡裢", prompt: "A worn traditional Chinese dujian shoulder bag in faded indigo cloth with frayed edges, bulging slightly with brushes and small tools, resting against a shoulder, dim night alley lighting, side view close-up with shallow depth of field, period drama, no people" },
  { id: 108, name: "羊毫彩笔", prompt: "A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly, extreme close-up, shallow depth of field, warm amber oil-lamp lighting, cinematic period horror realism, 35mm film grain" },
  { id: 109, name: "人皮", prompt: "A full human skin sheet laid flat and stretched on an old wooden bed, limbs splayed out like a discarded garment, uneven mottled flesh-toned surface with old scars and yellowish stains along the edges, hairline and facial features being drawn on in black ink, sickly amber oil-lamp glow raking across the hide texture, cinematic period folk-horror realism, extreme close-up, heavy grain, unsettling stillness" },
  { id: 110, name: "铜镜", prompt: "An antique tarnished bronze hand mirror with mottled oxidized patina and darkened reflective surface, resting on a rough wooden table, angled toward a lattice window, dim amber oil-lamp reflections rippling across the metal, cinematic period folk-horror realism, shallow depth of field, warm low-key lighting, fine film grain" },
  { id: 111, name: "折扇", prompt: "A closed-fold Chinese scholar's fan with bamboo ribs and pale paper leaf, gripped tightly in a slender hand, dim alley lantern light catching the paper edge, cinematic period wuxia realism, 35mm, shallow focus, cool blue-grey ambient with warm amber accent, film grain" },
  { id: 112, name: "更灯", prompt: "An old-fashioned Chinese night-watch lantern with a wooden frame and translucent paper shade, lit by a small oil flame inside, swinging on a shoulder pole and casting a moving amber beam across wet flagstones, night alley with deep black shadows, cinematic period wuxia-horror realism, 35mm, atmospheric haze, warm amber key against cool blue-grey night" },
  { id: 113, name: "梆子", prompt: "A traditional Chinese wooden clapper (bangzi) held and struck, worn dark hardwood surface, suspended motion blur on the strike, dim night alley lantern glow, cinematic period wuxia-horror realism, 35mm, deep shadow, warm amber highlights, film grain" },
]

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A route 真实输入 (AC3 的核心) ─────────────────────────────────────
  group('A route 真实输入 (AC3)')
  const src = resolvePropImageSource({ prompt: PROP_108_PROMPT, description: PROP_108_DESC, name: '羊毫彩笔' })
  check('A route 真实输入 = prop.prompt (优先, 不是 description)', src === PROP_108_PROMPT, { src: src.slice(0, 60) })
  const fallback = resolvePropImageSource({ prompt: null, description: PROP_108_DESC, name: '羊毫彩笔' })
  check('A prop.prompt 为空时兜底走 description', fallback === PROP_108_DESC)
  check('A 两个字段都空时兜底走 name', resolvePropImageSource({ prompt: null, description: null, name: '铜镜' }) === '铜镜, product shot, high quality')
  check('A route 与断言【同源】(routes/props.ts 用 resolvePropImageSource, 不是自己再写一遍优先级)',
    propsRouteSrc.includes('resolvePropImageSource')
    && !/prop\.prompt\s*\|\|\s*prop\.description/.test(propsRouteSrc))
  check('A 优先级与改动前逐字一致 (prompt > description > name)',
    resolvePropImageSource({ prompt: ' P1 ', description: 'D1', name: 'N1' }) === 'P1'
    && resolvePropImageSource({ prompt: '   ', description: 'D1', name: 'N1' }) === 'D1')

  // ── B 英文 prop.prompt 的剥离结果 (AC1 / AC2) ─────────────────────────
  group('B 英文 prop.prompt 的剥离结果 (AC1 / AC2)')
  const en = stripPropUsageDescription(src)
  check('B 剥离后与原文不同', en.text !== src)
  for (const w of FORBIDDEN) {
    check(`B 输出不含 '${w}'`, !en.text.toLowerCase().includes(w), { text: en.text })
  }
  for (const frag of ['goat hair bristles', 'bamboo shaft', 'wet black ink', 'trace of red', 'ink glistening wetly', 'extreme close-up', 'shallow depth of field', 'warm amber oil-lamp lighting', 'cinematic period horror realism', '35mm film grain']) {
    check(`B 本体特征 / 摄影参数保留: '${frag}'`, en.text.toLowerCase().includes(frag.toLowerCase()), { text: en.text })
  }
  check('B 被剥掉的正是『搁在人皮上』那一句',
    en.stripped.length === 1 && en.stripped[0].includes('stretched human skin'), { stripped: en.stripped })
  check('B 剥离幂等', stripPropUsageDescription(en.text).text === en.text)
  check('B 英文本体与『搁在人皮上』在同一短语时, 只剥后半段 (本体特征不丢)',
    stripHumanSurfaceFromEnglish('a brush with goat hair bristles resting on a pale sheet of human skin').remainder.includes('goat hair bristles'),
    { r: stripHumanSurfaceFromEnglish('a brush with goat hair bristles resting on a pale sheet of human skin') })
  check('B 目标词表用词边界 ⇒ surface 不被 face 命中 / skinned 不被 skin 命中',
    !PROP_HUMAN_SURFACE_TERMS.some(re => re.test('a smooth surface'))
    && !PROP_HUMAN_SURFACE_TERMS.some(re => re.test('a skinned hide')))

  // ── C description 兜底路径 (040 的成果不丢) ───────────────────────────
  group('C description 兜底路径 (040 成果不丢)')
  const cn = stripPropUsageDescription(fallback)
  check('C description 路径: 剥离后与原文不同', cn.text !== fallback)
  check('C description 路径: 不含 人皮 / 眉 / 眼 / 唇',
    !cn.text.includes('人皮') && !cn.text.includes('眉') && !cn.text.includes('眼') && !cn.text.includes('唇'), { text: cn.text })
  check('C description 路径: 本体特征保留 (羊毫 / 笔杆 / 墨 / 一点红)',
    cn.text.includes('羊毫') && cn.text.includes('笔杆') && cn.text.includes('墨') && cn.text.includes('一点红'), { text: cn.text })

  // ── B2 生产库 113 条全量复算 (QA 追加项) ───────────────────────────────
  group('B2 生产库 113 条全量复算 (QA 追加项)')
  const strippedIds: number[] = []
  for (const p of PROPS_REAL) {
    const r = stripPropUsageDescription(p.prompt)
    if (r.text !== p.prompt) strippedIds.push(p.id)
  }
  check('B2 生产真实样本集就是 113 条', PROPS_REAL.length === 113, { n: PROPS_REAL.length })
  check('B2 ★ 全量复算: 只有 id=108 被剥, 其余 112 条逐字不变',
    strippedIds.length === 1 && strippedIds[0] === 108, { strippedIds })
  const real95 = PROPS_REAL.find(p => p.id === 95)!
  const real103 = PROPS_REAL.find(p => p.id === 103)!
  const real109 = PROPS_REAL.find(p => p.id === 109)!
  const real89 = PROPS_REAL.find(p => p.id === 89)!
  const real59 = PROPS_REAL.find(p => p.id === 59)!
  const real73 = PROPS_REAL.find(p => p.id === 73)!
  const real67 = PROPS_REAL.find(p => p.id === 67)!
  check('B2 人皮道具 id=95: prompt 里确实含 \'human skin\' (样本是真的)', /human skin/i.test(real95.prompt))
  check('B2 人皮道具 id=95: 整条逐字不变 (道具本体不许动)', stripPropUsageDescription(real95.prompt).text === real95.prompt)
  check('B2 人皮道具 id=103: 整条逐字不变 (含画上去的眉眼唇)', stripPropUsageDescription(real103.prompt).text === real103.prompt)
  check('B2 人皮道具 id=109: 整条逐字不变 (含黑墨画的发际线与五官)', stripPropUsageDescription(real109.prompt).text === real109.prompt)
  check('B2 人皮道具 103/109 的 \'human skin\' 与五官描述逐字仍在',
    real103.prompt.includes('human skin') && real109.prompt.includes('human skin')
    && /facial features/i.test(real109.prompt) && /eyes/i.test(real103.prompt))
  for (const [nm, p] of [['id=89 工牌', real89], ['id=59 塑封工牌', real59], ['id=73 方章', real73], ['id=67 007工牌', real67]] as const) {
    check(`B2 ${nm}: 整条逐字不变 (face 的物件用法不许动)`, stripPropUsageDescription(p.prompt).text === p.prompt)
  }
  check('B2 工牌/印章的 face 用法逐字仍在 (face-up / card face / stamp face)',
    /face-up/i.test(real89.prompt) && /face outward/i.test(real59.prompt)
    && /stamp face turned away/i.test(real73.prompt) && /face-up/i.test(real67.prompt))
  const real108 = PROPS_REAL.find(p => p.id === 108)!
  const r108 = stripPropUsageDescription(real108.prompt)
  check('B2 彩笔 id=108: 仍被剥 (目标修复不得回退)',
    r108.text !== real108.prompt && r108.stripped.some(x => x.includes('stretched human skin')), { stripped: r108.stripped })
  check('B2 彩笔 id=108: 九个禁用词零残留', FORBIDDEN.every(w => !r108.text.toLowerCase().includes(w)), { text: r108.text })
  check('B2 彩笔 id=108: 本体特征与摄影参数全留',
    ['goat hair bristles', 'bamboo shaft', 'wet black ink', 'trace of red', 'ink glistening wetly',
     'extreme close-up', 'shallow depth of field', '35mm film grain'].every(f => r108.text.toLowerCase().includes(f.toLowerCase())),
    { text: r108.text })
  check('B2 全量复算: 剥离幂等 (113 条逐条)',
    PROPS_REAL.every(p => stripPropUsageDescription(stripPropUsageDescription(p.prompt).text).text === stripPropUsageDescription(p.prompt).text))
  check('B2 ★ 收窄口径: 定位不到依附关系起点 ⇒ 一律保留 (不再整条剥)',
    stripHumanSurfaceFromEnglish('a single full human skin laid flat and spread open like an old garment').changed === false
    && stripHumanSurfaceFromEnglish('bold black painted eyebrows and eyes plus a red painted lip line').changed === false
    && stripHumanSurfaceFromEnglish('no face visible').changed === false)
  check('B2 ★ 收窄口径: 目标词必须在【依附关系之后】才剥 (道具本体不动)',
    stripHumanSurfaceFromEnglish('A full human skin sheet laid flat and stretched on an old wooden bed').changed === false
    && stripHumanSurfaceFromEnglish('a brush resting on a pale sheet of stretched human skin').changed === true)

  // ── D 只作用道具图入口 (AC4) ─────────────────────────────────────────
  group('D 只作用道具图入口 (AC4)')
  check('D 镜级链路 (routes/images.ts) 不含道具剥离调用',
    !imagesRouteSrc.includes('stripPropUsageDescription') && !imagesRouteSrc.includes('resolvePropImageSource'))
  check('D 其它 props (没有用途描述的) 组装结果逐字不变',
    stripPropUsageDescription(NORMAL_PROP).text === NORMAL_PROP, { text: stripPropUsageDescription(NORMAL_PROP).text })
  check('D 正常道具的英文短语也不被误剥',
    stripHumanSurfaceFromEnglish('a slender brass key with a toothed bit').changed === false)
  check('D 库里 props.prompt / props.description 原文零改写 (props 路由里没有写回)',
    !/update\(schema\.props\)/.test(propsRouteSrc) && !/description:\s*usageStrip/.test(propsRouteSrc))
  check('D 审核软化与受保护词一字未动 (037/039 不回退)',
    softenSrc.includes('HARD_PROTECTED_PROMPT_TERMS') && softenSrc.includes("'human skin'"))
  check('D 视频链路不含本单任何东西',
    !/image-negative-phrases|stripPropUsageDescription|resolvePropImageSource/.test(videoGenSrc))

  // ── E 回归 (AC5) ─────────────────────────────────────────────────────
  group('E 回归 (AC5)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-prop-prompt-usage-strip-en-20261209-003.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-prop-prompt-usage-strip-en-20261209-003.ts 的新增 commit) —— 无法做基线对比')
    console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
    process.exit(1)
  }
  const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
  const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
  const filesBetween = (path: string) =>
    execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const routeFilesAt = (rev: string) =>
    execSync(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const countEndpoints = (src: string) => (src.match(/app\.(get|post|put|patch|delete)\(/g) || []).length
  console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

  const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
  const epAfter = routeFilesAt(thisCommit).reduce((n, f) => n + countEndpoints(gitAt(thisCommit, f)), 0)
  check(`E 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('E 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('E 镜级路由一字未改 (routes/images.ts)', filesBetween('backend/src/routes/images.ts').length === 0)
  check('E 审核软化模块一字未改', filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0)
  check('E 画风 token 体系一字未改', filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('E prompt 模板 / 工作流 JSON / DB schema 一字未改',
    filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0
    && filesBetween('backend/src/db/schema.ts').length === 0)
  check('E 视频链路文件一字未改',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('E 本单只动了: 负词/用途剥离模块 + 道具路由 + 断言',
    filesBetween('backend/src/').filter(f => !f.includes('image-negative-phrases') && !f.includes('routes/props.ts')).length === 0
    && filesBetween('backend/src/routes/').filter(f => !f.includes('routes/props.ts')).length === 0)

  // ── F 自检 ────────────────────────────────────────────────────────────
  group('F 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── F 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
  const selfCode = selfBody.split('\n')
    .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
    .join('\n')
  check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
    !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
