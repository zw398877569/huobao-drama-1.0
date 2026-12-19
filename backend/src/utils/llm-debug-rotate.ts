/**
 * ★ msg-20261219-001 —— llm-debug-* 的【按天切】写入器 (持有 fd 的那一侧做轮转)
 *
 * 【★ 坑 (PM 写进 AC2 的实现提示, 别踩)】
 *   不能在外部进程里 rename 一个【正被后端持有】的文件:
 *   POSIX 下写入会继续落进被改名的 inode ⇒ 当前文件变空、历史文件一直在长 ⇒ 轮转等于没做。
 *   ⇒ 轮转必须由持有该 fd 的那侧做 (关 fd → 改名 → 重开), 或用【不丢行的等价做法】。
 *
 * 【本实现走的是等价做法 —— 直接按天写 dated 文件】
 *   每个自然日写自己的文件: llm-debug-body.2026-12-19.log
 *   换日时: 关掉旧流 (旧流里没写完的行会 flush 完) → 开新日期的文件
 *   ⇒ ① 不需要 rename (没有 inode 陷阱) ② 不丢行 (每次 write 都整块写进同一个流)
 *   ③ 保留期由用户在 Intel 上手动跑 cleanup-data-dir.sh (只删 7 天前的 dated 文件)
 *
 * ★ 遗留的【无日期】文件 (llm-debug-body.log, born 11-17) 在新代码上线后不再被写入,
 *   但仍被旧进程持有 fd 时不能外部删 (删了也释放不了空间) ⇒ 清理脚本只【报】不【删】, 由用户重启后端后自行处理。
 */
import fs from 'fs'
import path from 'path'
import { localDateStr, datedLogPath } from './data-retention.js'

export class RotatingDailyFile {
  private stream: fs.WriteStream | null = null
  private dateStr = ''

  /** nowFn 可注入 ⇒ 断言台能模拟【换日】(生产用默认时钟) */
  constructor(private readonly basePath: string, private readonly nowFn: () => Date = () => new Date()) {}

  /** 当前这一轮用的文件路径 (没写过 ⇒ '') */
  currentPath(): string {
    return this.dateStr ? datedLogPath(this.basePath, this.dateStr) : ''
  }

  private ensureStream(): fs.WriteStream | null {
    const today = localDateStr(this.nowFn())
    if (this.stream && this.dateStr === today) return this.stream
    // ★ 换日: 关旧 fd (缓冲会 flush 完 ⇒ 不丢行) → 开新日期的文件
    const old = this.stream
    this.stream = null
    if (old) { try { old.end() } catch { /* 忽略: 关不掉也不能挡写入 */ } }
    const target = datedLogPath(this.basePath, today)
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      this.stream = fs.createWriteStream(target, { flags: 'a' })
    } catch {
      this.stream = null
    }
    this.dateStr = today
    return this.stream
  }

  write(chunk: string): void {
    const s = this.ensureStream()
    if (!s) return
    try { s.write(chunk) } catch { /* 日志写失败不许拖垮请求 */ }
  }

  close(): void {
    try { this.stream?.end() } catch { /* ignore */ }
    this.stream = null
  }
}
