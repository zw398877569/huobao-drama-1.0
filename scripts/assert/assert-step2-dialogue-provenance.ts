// ★ msg-20261202-008 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-dialogue-provenance.ts
//   ★ 全部是纯函数断言, 不连数据库 / 不调 LLM
/**
 * ★ msg-20261202-008 离线断言组: step2 台词【出处】校验 (画面描述混进 dialogue)
 *   A ep31 真实样本: 镜#25 的 dialogue = 第 13 镜画面描述 → 必须被抓到 + 文案要说清位置   → AC1/AC2/AC3
 *   B 阈值与时长闸门同一把尺子 (不改既有阈值)                                        → AC9
 *   C 既有成功样本 (ep25 49 镜 / ep21 21 镜) 不误伤                                   → AC7
 *   D 角色名单为空 → 整个判定不生效 (不误伤)                                        → AC3
 *   E 改写过的台词 (qa-20261130-002 形态) 不被本单抢走                                 → do_not_touch
 *   F 剧本标注「(无台词)」的块: 抄描述就抓 (任何长度)                                 → AC6
 *   G 时长闸门回喂的 mustUseLines 不含剧本画面描述                                   → AC4
 *   H 台词【太长】的老文案一个字没动                                                  → AC3/AC9
 *
 * ★ fixture 全部是 2026-12-02 实测真实样本 (drama 28 / ep31《别数床》、drama 23 / ep25、drama 20 / ep21)
 */
import {
  buildScriptProvenance,
  findDescriptionLeaks,
  formatDescriptionLeakError,
  sameText,
  MIN_PROVENANCE_MATCH_CHARS,
} from '../../backend/src/services/dialogue-provenance.ts'
import { planStep2DurationLocalRetry } from '../../backend/src/services/step2-duration-local-retry.ts'
import { buildStep2DurationGateError } from '../../backend/src/services/step2-duration-error-message.ts'
import {
  VIDEO_MAX_DURATION, CHINESE_SPEECH_RATE, computeDialogueFloor,
} from '../../backend/src/constants/shot-type-baseline.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

// ★ 闸门阈值: floor > 15s ⟺ 字数 > 63 (与时长闸门同一把尺子)
const TOO_LONG = Math.round((VIDEO_MAX_DURATION - 1) * CHINESE_SPEECH_RATE)

// ── 真实样本 fixture ───────────────────────────────────────────────────────
const EP31_CHARS = ['小宁', '阿芬', '白大褂背影', '夜班护工群', '医院广播']
const EP31_SCRIPT = "第1镜 护士站走廊（夜，俯拍特写，手电光）\n一排金属床号牌从画面上沿斜着掠过，光柱贴着牌面横扫，把每一块都照亮一下又甩开。手电光最后停住——停在「42」那一块上。牌角贴着一小张手写便签，边角已经翘起来。画面里没有人，只有牌子和光。\n**阿芬（画外）**：又是你值夜班？那本手册你看一眼就行——别数床。\n\n第2镜 护士站走廊尽头（夜，仰拍中景）\n走廊尽头一扇关着的门，门牌在画面右上角。门缝下面没有光——走廊的灯照到门口就被那道黑截断了。门的漆是旧的，下沿有一圈磨白的痕迹。没有人出镜。\n**医院广播（画外）**：本院不承认 42 号病人，请护士核对人数。\n**小宁（画外音）**：不承认。\n\n第3镜 护士站台前（夜，特写，胸前）\n一张塑封工牌挂在制服胸口，卡面朝外，边角有一道磨白的折痕。一只手伸进画面，把工牌翻了过去——卡面朝内，只剩背面和别针。背景是虚化的台面和一角白板。\n**小宁（画外音）**：四十一。\n\n第4镜 护士站台面（夜，俯拍中近景）\n台面俯拍。左边一块白板，上面一栏写着一个数字，底下是空的。右边一张摊开的表格，纸面分栏，最上面一栏也有一个数字。两个数字不一样。一只手从画面右下伸进来，把一支笔拍在右侧表格的一行上，笔杆在台面上弹了一下。\n**阿芬（画外）**：签 42。那一格是咱们的。\n\n第5镜 护士站交接台（夜，俯拍中近景）\n台面俯拍。下半画面是一张摊开的表格，纸面分栏。上半画面是台面纵深方向排开的一排手臂，从画面上沿伸进来，每只手握着笔：袖口各不相同——深蓝工装袖、洗得发白的灰袖、起球的针织袖、袖口磨破的冲锋衣。一只签完把笔放下，下一只立刻拿起来签第二张。画面再往上，隐约是几个人的上半身轮廓，被景深压得极虚，没有一张脸是清楚的，也没有任何一张脸朝镜头。台面右侧摞着一小摞同样的表格。\n**医院广播（画外）**：夜班交接开始。请各位护工在交接表上签字。\n**小宁（画外音）**：……都签 42 号？\n\n第6镜 护士站走廊（夜，中景，背影）\n一个穿浅色短褂的背影从画面左侧走进，横穿到右侧。全程只有背影：后脑、肩膀、白大褂的下摆、一双平底鞋，没有脸，连侧脸都不给。右手平端一个翻盖的记录夹。他走得很慢，走过镜头前时，夹子被稍稍抬起，用夹口在夹面的某一横格上划了一下，然后继续走。\n**小宁（画外音）**：他划到四十一就停了。\n\n第7镜 护士站走廊（夜，俯拍特写，手电光）\n与第1镜同一个机位、同一排牌，但这次光不再横扫。光柱从一端一格一格地挪过去，每停一下就在牌面上停住。挪到「41」那一块时，光停住了，不再往前挪。牌列在光柱尽头继续向前延伸进黑里，但那一段没有光。没有人出镜。\n（无台词）\n\n第8镜 护士站交接台（夜，特写，笔尖）\n一支笔的笔尖落在表格纸面上，压住一行，停顿了一下，笔尖在纸上留下一个慢慢洇开的墨点，然后落笔，一笔写下去。画面左下角压着几张已经签好的表格——只看得见栏框和几处签名的墨迹，看不清写的是什么。笔写完抬起，一只手把表格往画面中央推正了一下。\n**小宁（画外音）**：四十二。\n\n第9镜 护士站（夜，特写，手册内页）\n一本边角卷起的小册子摊在膝上。一页一页被翻过去，每一页都印着密密麻麻的横格。最后一页翻过去时，册子的夹层里露出半张比别的纸更薄的纸——是另一张纸，被夹在层与层之间。纸的上半露在外面。一只手把那张薄纸抽出来一半。\n（无台词）\n\n第10镜 护士站交接台（夜，中景，台面）\n小宁把那张签好的表格双手推过台面推向画面左侧，阿芬的手接过去——只给到台面和两只手，两人都只有身体的下半段在画面里。接过去的表格被阿芬的手在台面上翻了一下，对齐了边角，压在台面上一摞表格的最上面。\n**医院广播（画外）**：夜班补贴按四十二张床结算。\n**阿芬（画外）**：拿好。别数。\n\n第11镜 护士站走廊尽头（夜，中景，门）\n与第2镜同一扇门、同一机位，但这次门牌边角压着的那张手写便签被看得更清楚——与第1镜是同一张纸。门仍然关着，门缝下面依然没有光。一只手从画面右下伸过来，按住门把手往下压——门开了，开得很顺，没有锁。门缝里透出来的不是灯光，是更深的黑。\n**小宁（画外音）**：空的。\n\n第12镜 42号房内（夜，特写，门缝与手）\n门开着一条约两指宽的缝。一只手从缝里伸进去，手背朝下，贴到了一床被子的被面上——停住了，没有缩回来。被面是压出褶皱的旧棉布，在极弱的余光下能看见布纹和一道阴影。手背上什么都没有——没有夹子、没有病历牌、没有任何标识。画面其余部分全是黑。\n**小宁（画外音）**：……温的。\n\n第13镜 42号房门口（夜，中景转特写）\n前景：门牌「42」，边角压着那张手写便签「空床」——与第1镜、第11镜是同一张纸。画面下缘：一只手捏着一张表格的一角，只有纸面最下两栏可见，手一直捏着，没有放下。走廊深处：一个完全虚化的背影从那头走过来，看不清脸、看不清是谁，但右手清楚拿着一支笔。他朝画面走来。门缝仍是两指宽的一条黑，没有光从里面透出来。\n**医院广播（画外）**：夜班补贴按四十二张床结算。"
const EP31_SHOT25_DIALOGUE = "前景：门牌「42」，边角压着那张手写便签「空床」——与第1镜、第11镜是同一张纸。画面下缘：一只手捏着一张表格的一角，只有纸面最下两栏可见，手一直捏着，没有放下。走廊深处：一个完全虚化的背影从那头走过来，看不清脸、看不清是谁，但右手清楚拿着一支笔。他朝画面走来。门缝仍是两指宽的一条黑，没有光从里面透出来。"

const EP25_CHARS = ['陈守义', '房东儿子', '房东', '老顾客', '团餐负责人', '员工', '同事']
const EP25_SCRIPT = "第1镜 老陈面馆门口（清晨，蒸笼白气往上冒，招牌掉了漆）\n竖构图：陈守义站在画面中上部的蒸笼后，白气从下方升上来。门口已经排了六个人，队尾在画面下方。\n**陈守义**：别急，一人一碗，汤管够。\n**老顾客**：陈哥，我在这吃了十七年，搬家了还回来。\n**陈守义**：回来就对了，这口汤，别处没有。\n\n第2镜 面馆内（早上七点，油烟机嗡嗡响，墙上挂着泛黄的营业执照）\n陈守义在灶台前下面，动作很快。一个穿西装的男人推门进来，文件夹夹在腋下。镜头落在两人之间，灶台和文件夹都在画面中段。\n**房东**：老陈，合同到期了，明年房租两万。\n**陈守义**：两万？我这店一年净利也就这个数。\n**房东**：人家抢着租，我不是来跟你商量的。\n\n第3镜 柜台前（上午，阳光斜进玻璃门，桌面有一层薄油光）\n陈守义把手在围裙上擦了擦，低头看那张纸。他的手和纸在画面中上部，陈守义的脸微微抬起。\n**陈守义**：二十二年前，这铺子还是空的，是我一锅一锅熬出来的。\n**房东**：那是你的事。有人出这个价。\n**陈守义**：我加一千，行不行？\n**房东**：老陈，别让我为难。\n\n第4镜 面馆门口（中午，街上人多，对面墙上贴着崭新的大红招牌）\n房东儿子带着三个年轻人站在门口指指点点，人站在画面中上部，脚下是斑驳的台阶。陈守义在门槛内侧，只露半个身子。\n**房东儿子**：这地段，装修一下，做网红店，一个月回本。\n**陈守义**：小周，这铺子有老主顾。\n**房东儿子**：老主顾？他们吃的是便宜，不是你的手艺。\n\n第5镜 后厨（傍晚，灶火只剩一点红，锅里的汤在轻轻响）\n陈守义一个人坐在矮板凳上，面前是最后一锅汤。他舀起一勺，尝了一口。人偏低，但脸在画面中部，蒸汽在他上方散开。\n**陈守义**：汤没变，人变了。\n\n第6镜 巷口（夜，路灯昏黄，几个老街坊围着他）\n街坊们站在巷口，没人先说话。陈守义背光站着，脸在画面中上部的光里。\n**老顾客**：陈哥，你要是走了，我们上哪吃这一口？\n**陈守义**：不走。巷子深处还有个旧铺子，小一点。\n**老顾客**：小点没事，你在哪我们在哪。\n\n第7镜 巷子深处小铺（清晨，窄巷，墙皮斑驳，门口一口老灶）\n陈守义自己刷墙、自己抬桌子。旧木板钉的招牌歪着挂上去，四个字：老陈面馆。招牌在画面上方，人在下方仰头。\n**陈守义**：地方小了，炉子还是那口炉子。\n\n第8镜 新店门口（早上，巷子被晨光切开，队伍排到了拐角）\n开业第一天，队伍从画面中部一直延伸到下方巷尾。老顾客带着几个生面孔过来。\n**老顾客**：我把同事都带来了，说这汤你喝一次就懂。\n**同事**：排这么长，真有那么好？\n**老顾客**：你喝完再说。\n\n第9镜 老铺子（中午，装修精致，门口摆着花篮，店里大半空着）\n房东儿子的网红店开业。花篮簇新，门口摆着打卡牌，店里只坐了几桌。招牌在画面上方，空椅子在下方。\n**房东儿子**：拍，先拍够素材，味道后面再说。\n**员工**：哥，后厨还没收拾好。\n**房东儿子**：先把人拍进来。\n\n第10镜 网红店后厨（夜，灯很亮，地上堆着没拆的纸箱）\n一个员工蹲着拆箱，箱子里是一袋袋印着「复合调味包」的袋子。箱子在画面下方，员工抬头时脸在画面中部。\n**员工**：哥，这汤包冲出来，客人能喝出来吧？\n**房东儿子**：喝不出来，反正他们吃的是拍照。\n**员工**：那……回头客怎么办？\n**房东儿子**：回头客？我要的是这一波。\n\n第11镜 新店（一个月后，中午，墙上贴着一张手写菜单）\n一个穿工装的男人把名片放在柜台上。名片在画面中上部，两人隔着柜台对望。\n**团餐负责人**：我们厂三百人，试了你家一周，想签长期。\n**陈守义**：我这小店，能供得上吗？\n**团餐负责人**：供得上供不上，你先说想不想做。\n\n第12镜 老铺子门口（下午，招牌还亮着，店里没人，玻璃上贴了转让）\n房东一个人站在空铺子门口打电话，神情疲惫。空店在画面中部，招牌在上方压着他。\n**房东**：老陈，那铺子……空三个月了。你回来吧，租金好说。\n**陈守义**：（电话里）哦。\n\n第13镜 新店柜台（傍晚，暖光，灶上冒着热气）\n陈守义一边擦桌子一边接电话，没有抬头。他的脸在画面中上部，桌面和抹布在下方。\n**陈守义**：我这儿小，坐不下那么多人。\n**陈守义**：你要是想吃，排队。\n\n第14镜 新店门口（夜，灯笼亮着，巷子里坐满了人）\n陈守义把最后一碗面端上桌，直起腰，看着满巷子的人。灯笼在画面最上方，人坐在中下部，蒸汽把画面填满。\n**陈守义**：汤还是那个汤，路是自己走出来的。"
const EP25_SHOTS = [{"shot_number": 1, "duration": 12, "dialogue": "竖构图：陈守义站在画面中上部的蒸笼后，白气从下方升上来。门口已经排了六个人，队尾在画面下方。"}, {"shot_number": 2, "duration": 14, "dialogue": "**陈守义**：别急，一人一碗，汤管够。\n**老顾客**：陈哥，我在这吃了十七年，搬家了还回来。"}, {"shot_number": 3, "duration": 8, "dialogue": "**陈守义**：回来就对了，这口汤，别处没有。"}, {"shot_number": 4, "duration": 2, "dialogue": ""}, {"shot_number": 5, "duration": 10, "dialogue": "**房东**：老陈，合同到期了，明年房租两万。"}, {"shot_number": 6, "duration": 9, "dialogue": "**陈守义**：两万？我这店一年净利也就这个数。"}, {"shot_number": 7, "duration": 9, "dialogue": "**房东**：人家抢着租，我不是来跟你商量的。"}, {"shot_number": 8, "duration": 2, "dialogue": ""}, {"shot_number": 9, "duration": 12, "dialogue": "**陈守义**：二十二年前，这铺子还是空的，是我一锅一锅熬出来的。"}, {"shot_number": 10, "duration": 8, "dialogue": "**房东**：那是你的事。有人出这个价。"}, {"shot_number": 11, "duration": 6, "dialogue": "**陈守义**：我加一千，行不行？"}, {"shot_number": 12, "duration": 7, "dialogue": "**房东**：老陈，别让我为难。"}, {"shot_number": 13, "duration": 2, "dialogue": ""}, {"shot_number": 14, "duration": 11, "dialogue": "**房东儿子**：这地段，装修一下，做网红店，一个月回本。"}, {"shot_number": 15, "duration": 7, "dialogue": "**陈守义**：小周，这铺子有老主顾。"}, {"shot_number": 16, "duration": 10, "dialogue": "**房东儿子**：老主顾？他们吃的是便宜，不是你的手艺。"}, {"shot_number": 17, "duration": 2, "dialogue": ""}, {"shot_number": 18, "duration": 7, "dialogue": "**陈守义**：汤没变，人变了。"}, {"shot_number": 19, "duration": 2, "dialogue": ""}, {"shot_number": 20, "duration": 11, "dialogue": "**老顾客**：陈哥，你要是走了，我们上哪吃这一口？"}, {"shot_number": 21, "duration": 12, "dialogue": "**陈守义**：不走。巷子深处还有个旧铺子，小一点。"}, {"shot_number": 22, "duration": 10, "dialogue": "**老顾客**：小点没事，你在哪我们在哪。"}, {"shot_number": 23, "duration": 2, "dialogue": ""}, {"shot_number": 24, "duration": 10, "dialogue": "**陈守义**：地方小了，炉子还是那口炉子。"}, {"shot_number": 25, "duration": 2, "dialogue": ""}, {"shot_number": 26, "duration": 12, "dialogue": "**老顾客**：我把同事都带来了，说这汤你喝一次就懂。"}, {"shot_number": 27, "duration": 7, "dialogue": "**同事**：排这么长，真有那么好？"}, {"shot_number": 28, "duration": 6, "dialogue": "**老顾客**：你喝完再说。"}, {"shot_number": 29, "duration": 2, "dialogue": ""}, {"shot_number": 30, "duration": 10, "dialogue": "**房东儿子**：拍，先拍够素材，味道后面再说。"}, {"shot_number": 31, "duration": 7, "dialogue": "**员工**：哥，后厨还没收拾好。"}, {"shot_number": 32, "duration": 7, "dialogue": "**房东儿子**：先把人拍进来。"}, {"shot_number": 33, "duration": 2, "dialogue": ""}, {"shot_number": 34, "duration": 12, "dialogue": "**员工**：哥，这汤包冲出来，客人能喝出来吧？"}, {"shot_number": 35, "duration": 10, "dialogue": "**房东儿子**：喝不出来，反正他们吃的是拍照。"}, {"shot_number": 36, "duration": 8, "dialogue": "**员工**：那……回头客怎么办？"}, {"shot_number": 37, "duration": 8, "dialogue": "**房东儿子**：回头客？我要的是这一波。"}, {"shot_number": 38, "duration": 2, "dialogue": ""}, {"shot_number": 39, "duration": 11, "dialogue": "**团餐负责人**：我们厂三百人，试了你家一周，想签长期。"}, {"shot_number": 40, "duration": 7, "dialogue": "**陈守义**：我这小店，能供得上吗？"}, {"shot_number": 41, "duration": 9, "dialogue": "**团餐负责人**：供得上供不上，你先说想不想做。"}, {"shot_number": 42, "duration": 2, "dialogue": ""}, {"shot_number": 43, "duration": 11, "dialogue": "**房东**：老陈，那铺子……空三个月了。你回来吧，租金好说。"}, {"shot_number": 44, "duration": 4, "dialogue": "**陈守义**：哦。"}, {"shot_number": 45, "duration": 2, "dialogue": ""}, {"shot_number": 46, "duration": 9, "dialogue": "**陈守义**：我这儿小，坐不下那么多人。"}, {"shot_number": 47, "duration": 8, "dialogue": "**陈守义**：你要是想吃，排队。"}, {"shot_number": 48, "duration": 2, "dialogue": ""}, {"shot_number": 49, "duration": 10, "dialogue": "**陈守义**：汤还是那个汤，路是自己走出来的。"}]

const EP21_CHARS = ['祝英台', '梁山伯', '梁母', '家丁']
const EP21_SCRIPT = "## 人物\n\n| 角色 | 设定 |\n| --- | --- |\n| 祝英台 | 女，17 岁。富家千金女扮男装读书，聪慧刚烈。乌黑长发高束白玉簪，清瘦鹅蛋脸，身着青白素纹长衫外罩月白薄氅。外柔内刚，认定之事九死不改 |\n| 梁山伯 | 男，19 岁。同窗书生，憨厚执着。黑色长发束起戴深色纶巾，方正国字脸，身着靛蓝交领深衣。讷言厚道，认死理，对英台百依百顺 |\n| 梁母 | 女，45 岁。主持梁祝婚约。盘发戴赤金簪，保养得体，着暗红织金锦缎褙子。威严守礼，视门第规矩高于儿子心意 |\n| 家丁 | 梁府差人。奉命追回逃婚的英台，知情却不敢全说 |\n\n## 场景\n\n- **S1 雨夜书院书房** — 老旧木构书房，深色木案，案上一盏油灯与素色书卷，窗外芭蕉与雨帘，木格窗棂\n- **S2 书院回廊** — 木构回廊，深色木柱一路排开，檐下悬一排廊灯，雨幕在檐外成帘，一顶白纸伞\n- **S3 梁府正厅** — 暗红织金陈设，一处暖光门洞，厅内偏冷，案上红漆托盘摊开六折描金梅花纹聘书，旁置描金礼盒、红结与流苏\n- **S4 城外山道** — 狭窄土路两侧枯草坡，冷雾弥漫，远山翻涌深蓝暴风云，一顶红色花轿\n- **S5 坡顶墓前** — 坡顶一块风化灰色石碑，碑前新土与白幡，倒塌的一柄白纸伞\n\n## S1 | 内景 · 书院书房 | 夜\n\n祝英台：（合上书卷,抬眼）先生也在读梁祝？\n油灯被穿堂风晃了一下，案上书卷掀起一角，露出\"两情若是久长时\"那一行。门口的人没有回答，也没有进来。\n\n祝英台：（站起身）这书里的女子，宁可剪断喉咙，也不肯嫁别人。先生，你说她傻不傻？\n梁山伯：（推门进屋）傻。\n祝英台：（一怔,合上书）你也读了？\n梁山伯：（走到案前）读了两年。每回你读到这一句就停笔，我在窗外听了一年。\n祝英台：（攥紧书卷）那你告诉我，书里这两个人，后来怎么样了？\n梁山伯：（沉默片刻）一个死，一个殉了。\n祝英台：（低声）死了的那个，后悔过没有？\n梁山伯：（直视她）没后悔。英台，书里那女子肯死，是因为她除了死，再没有第二条路。\n祝英台：（转身背对他）你错了。这世上总有别的路。\n梁山伯：（按住案边）英台，马家的媒人前日已经上门。\n祝英台：（猛地回头）谁告诉你的？\n梁山伯：（不退）英台。你是梁家的女儿，我不能装作不知道。\n祝英台：（冷笑）那你还来听我读这个，是想劝我认命？\n梁山伯：（盯着那盏孤灯）我是来问你一句——明日轿子到了，你走还是不走？\n\n## S2 | 外景 · 书院回廊 | 夜\n\n雨点砸在回廊外的石板上。一顶白纸伞撑开，伞沿偏向英台这一侧，替她挡住斜雨。\n\n梁山伯：（收伞一半）走到哪一句了？\n祝英台：（拢紧氅领）两情若是久长时。\n梁山伯：（低声）后面还有半句，你没读。\n祝英台：（停步）你替我读了？\n梁山伯：（笑）\"不在朝朝暮暮\"。英台，你若真懂这一句，就不该在雨里站着跟我讲道理。\n祝英台：（盯着他）梁兄，我若是个女子，你还这样与我共伞走么？\n梁山伯：（愣住）……为何这样问。\n祝英台：（抽下白玉簪,长发落下）这一头青丝，你同窗两年都没认出来？\n梁山伯：（后退半步）……英台。\n祝英台：（弯腰捡簪）现在认得了？梁先生，你读的是\"两情若是久长时\"，连身边站着的是谁都不知道。\n梁山伯：（捡伞,手抖）两年前你替我抄书，抄到一半哭了。那天我就知道。\n祝英台：（怔住）那你为什么不说。\n梁山伯：（举伞遮她）因为一问你就要走。\n祝英台：（望着他）我不走。\n梁山伯：（取出玉佩）这个，替我收着。\n祝英台：（不接）收下就是定情。梁兄，你敢不敢？\n梁山伯：（塞进她手心）满城都在传你要嫁马家。我拿它当聘礼，自己送去。\n街口转过一队人，抬着红漆礼箱，箱上贴着描金喜字。\n祝英台：（低声）马家的人，进城了。\n\n## S3 | 内景 · 梁府正厅 | 黄昏\n\n红漆托盘上摊着一封六折聘书，描金梅花纹泛着微光。梁母立在暖光门洞正中，一手向下压住聘书。\n\n梁母：（推聘书）英台，马家的聘书到了。\n祝英台：（不动）我不嫁。\n梁母：（冷笑）三年前你女扮男装去书院，我由着你。今日你说不嫁就不嫁——梁家的门第规矩，就是给你这样的女儿立的？\n祝英台：（直视）娘，书房那盏灯我还没读完。\n梁母：（拍案）灯？你读的那本书，能替你挡轿子？\n祝英台：（攥紧袖中玉佩）马家给的聘金，够不够？\n梁母：（顿一顿）够你哥哥进京赶考，够你娘把这祖宅翻一遍。\n祝英台：（手指发抖）所以你拿我去换。\n梁母：（放缓语气）英台，娘把你许给书香门第，是你的福气。山伯那孩子，你敢想？他一个穷书生，连聘礼都拿不出。\n祝英台：（猛地抬眼）你都知道。\n梁母：（冷声）你在廊下同他走了一路，娘隔着窗都看见了。\n祝英台：（推向烛火）我不嫁马家。这一封，烧了。\n梁母：（按住聘书）你敢！这门亲事，你不嫁也得嫁。马家在城里有靠山，你今夜敢出梁府一步，我就把你送庙里做尼姑。\n祝英台：（冷笑）做尼姑？那就请母亲先把轿子备好。\n梁母：（拂袖）来人，把西院的门锁了。\n祝英台：（拦住）娘，我最后问一句——我爹知道么？\n梁母：（背身）你爹在堂上供着祖宗，祠堂的香火，比你一桩婚事要紧。\n\n## S4 | 外景 · 城外山道 | 清晨\n\n冷雾压在枯草坡上，一顶红花轿正被抬过山道，轿帘后空着。土路尽头，一道白衣身影翻过矮墙，落地时崴了一下。\n\n祝英台：（按着手腕）山伯，等我。\n身后火把亮起，梁府家丁提灯追上来。\n\n家丁：（喊）小姐！夫人有令，轿子必须上肩！\n祝英台：（后退）让开。\n家丁：（拦在前面）马家抬的是梁府的小姐，不是书院的书生！\n祝英台：（推他）我今晚谁也不是。\n家丁：（抓住她袖子）小姐！少爷他……他病了半月，听见马家递了聘书，硬撑着不肯进屋，在雨里站了三天！\n祝英台：（猛地停住）你说什么？\n家丁：（喘着）少爷就在坡顶那块碑后头，他不让我们告诉您。\n祝英台：（声音发抖）他怕什么？\n家丁：（低声）他怕误了您的婚事。\n祝英台：（转身就跑）\n家丁：（追着喊）小姐！您穿的是书生的衣裳，上不了马家的轿——马家的人午时就到！\n\n## S5 | 外景 · 坡顶墓前 | 黄昏\n\n山路走了整整一日。坡顶立着一块风化灰色石碑，碑前新土堆着白幡。英台跪倒在土堆前，伸手拨开白幡。碑后倒着一柄白纸伞，伞骨断了两根。\n\n祝英台：（手指触上碑文）山伯，我来晚了。\n祝英台：（环顾四周,扬声）梁兄！你在哪儿！\n祝英台：（捧起伞,声音发抖）伞……你把伞落在这儿做什么……\n一只白蝶从碑顶飞过，落在她手背上。\n\n祝英台：（僵住）山伯？\n山下火把连成一片，梁母被人簇拥着赶上坡顶。\n\n梁母（画外, 远处）：英台！山伯的坟是我给的，牌位是我立的！你敢死，我让他做没名字的孤魂！\n祝英台：（回头,笑）母亲，谢谢你。\n梁母（画外, 远处）：你谢什么！马家的轿子午时就进城，你死了，他们照样抬个牌位进门！\n祝英台：（拔下发簪）书上说，梁祝化蝶，后世传诵千年。\n祝英台：（簪尖抵住咽喉）那我就化给全城看。\n簪子刺下。血沿着碑文流下来，浸进\"梁山伯之墓\"四个字。两只白蝶从碑顶飞起，缠在一起，朝山下飞去。\n"
const EP21_SHOTS = [{"shot_number": 1, "duration": 6, "dialogue": ""}, {"shot_number": 2, "duration": 6, "dialogue": "祝英台：你说她傻不傻？"}, {"shot_number": 3, "duration": 6, "dialogue": "祝英台：那后来呢？\n梁山伯：一个殉情，一个死去。那女子已经没有第二条路了。"}, {"shot_number": 4, "duration": 5, "dialogue": "祝英台：我不信，我总还有别的路。\n梁山伯：马家媒人已经上门了。明日轿子到时，你走还是不走？"}, {"shot_number": 5, "duration": 2, "dialogue": ""}, {"shot_number": 6, "duration": 6, "dialogue": "祝英台：不在朝朝暮暮。\n梁山伯：你只读了前半句。别在雨里站着讲道理。"}, {"shot_number": 7, "duration": 6, "dialogue": "祝英台：若我真是女子，你还会与我共伞同行吗？\n梁山伯：我认得你。你就是祝英台。"}, {"shot_number": 8, "duration": 6, "dialogue": "祝英台：你读了两年梁祝，却不知身边站着谁。\n梁山伯：这不是普通信物，是我亲自要送去的聘礼。"}, {"shot_number": 9, "duration": 2, "dialogue": ""}, {"shot_number": 10, "duration": 6, "dialogue": "梁母：马家聘礼已经送到，你没有再犹豫的余地。\n祝英台：我不嫁。\n梁母：你女扮男装求学，以为自己就能逃过梁家的门第和规矩？今日这婚事，由不得你。"}, {"shot_number": 11, "duration": 6, "dialogue": "祝英台：母亲，你是要拿我换哥哥进京赶考的资格和梁府翻修的钱吗？\n梁母：嫁给书香门第是你的福气。梁山伯一介穷书生，连聘礼都拿不出。"}, {"shot_number": 12, "duration": 6, "dialogue": "祝英台：你早就看见我们在回廊里，对不对？\n祝英台：这份婚事，我偏要亲手毁掉！\n梁母：你不嫁也得嫁。马家在城中有靠山，你斗不过他们。"}, {"shot_number": 13, "duration": 6, "dialogue": "梁母：把西院门锁上，明日之前谁也不许出来。\n祝英台：母亲，父亲知道这件事吗？\n梁母：他只顾祠堂里的香火。把英台带离正厅。"}, {"shot_number": 14, "duration": 2, "dialogue": ""}, {"shot_number": 15, "duration": 6, "dialogue": "家丁：夫人命我拦住你。轿子里抬的是梁府小姐，不是书院书生。\n祝英台：今晚我谁也不是，只管往坡上走！"}, {"shot_number": 16, "duration": 6, "dialogue": "家丁：梁山伯已经病了半月。听说马家递了聘书，他在雨里站了三天。\n祝英台：他在哪里？山伯究竟在哪里？"}, {"shot_number": 17, "duration": 6, "dialogue": "家丁：少爷就在坡顶石碑后。他不让我们告诉你，怕耽误了你的婚事。\n家丁：午时马家的人就到了！小姐，快走！"}, {"shot_number": 18, "duration": 2, "dialogue": ""}, {"shot_number": 19, "duration": 6, "dialogue": "祝英台：山伯，我来晚了。\n祝英台：山伯，你为何把伞留在这里？"}, {"shot_number": 20, "duration": 6, "dialogue": "祝英台：山伯，是你吗？\n梁母：他的坟是我给的，牌位也是我立的！你休想化作孤魂跟他相随！"}, {"shot_number": 21, "duration": 6, "dialogue": "祝英台：我便效仿梁祝，化蝶给全城看！"}]

// ── A ep31 真实样本: 镜#25 的 dialogue = 第 13 镜画面描述 ───────────────────
group('A ep31 真实样本 (镜#25 的台词其实是第 13 镜画面描述)')
{
  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT,
    characterNames: EP31_CHARS,
    shots: [{ index: 24, shotNumber: 25, dialogue: EP31_SHOT25_DIALOGUE }],
    minChars: TOO_LONG,
  })
  check('抓到了 1 处泄漏', leaks.length === 1, leaks)
  const leak = leaks[0]
  check('镜号 = 25', leak?.shotNumber === 25, leak)
  check('出处说清是「第 13 镜画面描述」', String(leak?.sourceLabel).includes('第 13 镜画面描述'), leak?.sourceLabel)
  check('字数 = 153 (与闸门报错口径一致)', leak?.chars === 153, leak?.chars)

  const msg = formatDescriptionLeakError(leaks)
  console.log(`  → 实际消息: ${msg}`)
  check('文案里带镜号 #25', msg.includes('#25'), msg)
  check('文案里带出处「第 13 镜画面描述」', msg.includes('第 13 镜画面描述'), msg)
  check('文案说清"不是剧本台词"', msg.includes('不是剧本台词'), msg)
  check('文案指出"不用去改剧本的台词行"', msg.includes('不用去改剧本'), msg)
  check('★ 不与「台词太长」文案混用 (不含 装不进单镜上限)', !msg.includes('装不进单镜上限'), msg)
}

// ── B 阈值: 与时长闸门同一把尺子 (既有阈值一个没动) ─────────────────────────
group('B 阈值口径 (AC9: 与时长闸门同一把尺子)')
{
  check('闸门阈值 = 63 字', TOO_LONG === 63, TOO_LONG)
  check('153 字 → floor 35s > 15s (确实会触发闸门)', computeDialogueFloor(153) > VIDEO_MAX_DURATION, computeDialogueFloor(153))
  check('46 字 → floor 11s ≤ 15s (不会触发闸门 → 不拦)', computeDialogueFloor(46) <= VIDEO_MAX_DURATION, computeDialogueFloor(46))
  check('MIN_PROVENANCE_MATCH_CHARS = 15', MIN_PROVENANCE_MATCH_CHARS === 15, MIN_PROVENANCE_MATCH_CHARS)
}

// ── C 既有成功样本不误伤 (AC7) ─────────────────────────────────────────────
group('C 既有成功样本 (ep25 49 镜 / ep21 21 镜) 不误伤')
{
  const leaks25 = findDescriptionLeaks({
    script: EP25_SCRIPT, characterNames: EP25_CHARS,
    shots: EP25_SHOTS.map((s, i) => ({ index: i, shotNumber: s.shot_number, dialogue: s.dialogue })),
    minChars: TOO_LONG,
  })
  check('ep25: 0 处泄漏', leaks25.length === 0, leaks25.map((l) => `#${l.shotNumber}: ${l.got}`))

  const leaks21 = findDescriptionLeaks({
    script: EP21_SCRIPT, characterNames: EP21_CHARS,
    shots: EP21_SHOTS.map((s, i) => ({ index: i, shotNumber: s.shot_number, dialogue: s.dialogue })),
    minChars: TOO_LONG,
  })
  check('ep21: 0 处泄漏', leaks21.length === 0, leaks21.map((l) => `#${l.shotNumber}: ${l.got}`))

  // ★ 证明上一条不是"因为没匹配上"而假过: ep25 镜#1 的 dialogue 确实就是剧本第 1 镜的画面描述
  const prov25 = buildScriptProvenance(EP25_SCRIPT, EP25_CHARS)
  const desc1 = prov25.find((l) => l.label === '第 1 镜画面描述')
  const shot1 = EP25_SHOTS[0].dialogue
  check('ep25 镜#1 的 dialogue 确实是剧本画面描述 (46 字, 在闸门阈值以下)',
    !!desc1 && sameText(shot1, desc1.raw) && desc1.raw.replace(/\s/g, '').length === 46,
    { desc1: desc1?.raw, shot1 })
}

// ── C2 ep25 实测形态: 「画面描述 + 真台词」混在一镜 (整镜 67 字 > 闸门阈值) ──────
group('C2 「画面描述 + 真台词」混在一镜 (整镜超阈值 → 也要抓, 且文案说清是混进)')
{
  // 实测 (2026-12-02 基线跑, drama 23 / ep25, 旧代码): 模型把第 1 镜的画面描述
  // 与「陈守义：别急，一人一碗，汤管够。」一起塞进镜#1 → 整镜 66 字 → 时长闸门说"台词太长"
  const mixed = `${EP25_SHOTS[0].dialogue}\n**陈守义**：别急，一人一碗，汤管够。`
  const leaks = findDescriptionLeaks({
    script: EP25_SCRIPT, characterNames: EP25_CHARS,
    shots: [{ index: 0, shotNumber: 1, dialogue: mixed }],
    minChars: TOO_LONG,
  })
  check('整镜 66 字 (>63) 且含画面描述 → 抓到', leaks.length === 1, leaks)
  check('出处说清是「第 1 镜画面描述」', String(leaks[0]?.sourceLabel).includes('第 1 镜画面描述'), leaks[0]?.sourceLabel)
  check('文案说清是「混进了」而不是整段都是', leaks[0]?.wholeShot === false, leaks[0])
  const msg = formatDescriptionLeakError(leaks)
  console.log(`  → 实际消息: ${msg}`)
  check('文案带整镜字数 66', msg.includes('66 字'), msg)
  check('★ 不与「台词太长」文案混用', !msg.includes('装不进单镜上限'), msg)

  // ★ 对照: 同一段描述【单独成镜】(46 字, 整镜不超阈值) → 不报 (既有成功样本不许回归)
  const alone = findDescriptionLeaks({
    script: EP25_SCRIPT, characterNames: EP25_CHARS,
    shots: [{ index: 0, shotNumber: 1, dialogue: EP25_SHOTS[0].dialogue }],
    minChars: TOO_LONG,
  })
  check('同一段描述单独成镜 (46 字, 不超阈值) → 不报 (AC7 既有样本零回归)', alone.length === 0, alone)
}

// ── D 角色名单为空 → 判定不生效 (不误伤) ───────────────────────────────────
group('D 角色名单为空 → 整个判定不生效')
{
  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT, characterNames: [],
    shots: [{ index: 24, shotNumber: 25, dialogue: EP31_SHOT25_DIALOGUE }],
    minChars: TOO_LONG,
  })
  check('没有角色名单 → 0 处泄漏 (宁可放过也不误伤)', leaks.length === 0, leaks)
}

// ── E 改写过的台词不被本单抢走 (qa-20261130-002 那条链路保持 open) ──────────
group('E 改写过的台词 (qa-20261130-002 形态) 不被本单抢走')
{
  const rewritten = '**阿芬**：又是你值夜班？那本手册看一眼就行，别数床。'
  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT, characterNames: EP31_CHARS,
    shots: [{ index: 0, shotNumber: 1, dialogue: rewritten }],
    minChars: TOO_LONG,
  })
  check('改写过的台词 → 0 处泄漏 (走逐字校验的局部重试, 不走本单)', leaks.length === 0, leaks)
}

// ── F 剧本标注「(无台词)」的块 (AC6) ───────────────────────────────────────
group('F 剧本标注「(无台词)」的块: 抄了描述就抓 (任何长度)')
{
  const prov = buildScriptProvenance(EP31_SCRIPT, EP31_CHARS)
  const noDlgBlocks = new Set(prov.filter((l) => l.blockNoDialogue).map((l) => l.shotNumber))
  check('ep31 第 7 / 第 9 镜被认成「剧本标注无台词」的块', noDlgBlocks.has(7) && noDlgBlocks.has(9), [...noDlgBlocks])

  // 第 9 镜的画面描述被抄进 dialogue (只取 30 字, 低于闸门阈值 63 → 也要抓)
  const desc9 = prov.find((l) => l.blockNoDialogue && l.shotNumber === 9 && l.raw.length > 30)
  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT, characterNames: EP31_CHARS,
    shots: [{ index: 8, shotNumber: 9, dialogue: desc9 ? desc9.raw.slice(0, 30) : '' }],
    minChars: TOO_LONG,
  })
  check('抄「无台词」块的描述 → 抓到', leaks.length === 1, leaks)
  check('出处标注「剧本标注无台词」', String(leaks[0]?.sourceLabel).includes('剧本标注无台词'), leaks[0]?.sourceLabel)
}

// ── G 时长闸门回喂的 mustUseLines 不含画面描述 (AC4) ────────────────────────
group('G mustUseLines 不含剧本画面描述 (AC4)')
{
  const shots = [{ dialogue: EP31_SHOT25_DIALOGUE, shot_number: 25 }]
  const overflows = [{ index: 0, shotNumber: 25, chars: 153, duration: 15, floor: 35 }]
  const withNames = planStep2DurationLocalRetry({
    script: EP31_SCRIPT, shots, overflowIndices: [0], overflows: overflows as any,
    round: 1, maxDuration: VIDEO_MAX_DURATION, characterNames: EP31_CHARS,
  })
  const raws = withNames?.groups.flatMap((g) => g.mustUseLines) ?? []
  check('mustUseLines 里没有「第 13 镜画面描述」', !raws.some((r) => r.includes('门牌「42」')), raws)
  // ★ 真台词行不能被误滤: 造一句 72 字的真台词 → 必须仍然进 mustUseLines
  const longReal = '**甲**：' + '这是一句很长的真台词'.repeat(8)
  const scopeReal = planStep2DurationLocalRetry({
    script: `第1镜 测试场景\n${longReal}`,
    shots: [{ dialogue: longReal, shot_number: 1 }],
    overflowIndices: [0],
    overflows: [{ index: 0, shotNumber: 1, chars: longReal.length, duration: 15, floor: 30 }] as any,
    round: 1, maxDuration: VIDEO_MAX_DURATION, characterNames: ['甲'],
  })
  const rawsReal = scopeReal?.groups.flatMap((g) => g.mustUseLines) ?? []
  check('真台词行仍然进 mustUseLines (没被误滤)', rawsReal.includes(longReal), rawsReal)

  const withoutNames = planStep2DurationLocalRetry({
    script: EP31_SCRIPT, shots, overflowIndices: [0], overflows: overflows as any,
    round: 1, maxDuration: VIDEO_MAX_DURATION,
  })
  const rawsOld = withoutNames?.groups.flatMap((g) => g.mustUseLines) ?? []
  check('★ 不传角色名 = 老行为 (描述会进 mustUseLines) → 证明确实过滤掉了',
    rawsOld.some((r) => r.includes('门牌「42」')), rawsOld.length)
}

// ── H 台词【太长】的老文案一个字没动 (AC3/AC9) ─────────────────────────────
group('H 「台词太长」的老文案没被动 (与新文案不共用)')
{
  const oldMsg = buildStep2DurationGateError({
    overflowCount: 1, extraShotCount: 0,
    detail: '镜#25: 台词 153 字, 镜长 15s 装不下 (至少要 35s, 单镜上限 15s)',
    extras: [],
    maxDuration: VIDEO_MAX_DURATION,
    reason: '已局部重试 2 轮仍装不下单镜上限',
    tooLongCharsLimit: TOO_LONG,
  })
  console.log(`  → 老文案: ${oldMsg}`)
  check('老文案仍含「装不进单镜上限」', oldMsg.includes('装不进单镜上限'), oldMsg)
  check('老文案仍含「需要改剧本」', oldMsg.includes('需要改剧本'), oldMsg)
  check('老文案不含「不是剧本台词」', !oldMsg.includes('不是剧本台词'), oldMsg)
}

console.log(`\n断言组 (msg-20261202-008 台词出处校验): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
