/**
 * ★ qa-20261207-002: 后端统一响应壳 { code, data, message } 的取值
 *
 * 【背景】后端 success() 统一返回 { code: 200, data: <真正的内容>, message: 'success' }。
 *   直接读顶层 (res.candidates / res.ok) 永远是 undefined ⇒ 页面显示「没拿到候选」，
 *   而后端其实已经成功返回了 5 条 (qa-20261207-002 就是这么翻车的)。
 *   ★ useApi 的 api.get/post 已经剥过壳 (req() 返回 json.data ?? json) —— 别在那里再剥一次;
 *   只有【直接 $fetch】的调用点需要自己剥。
 *
 * 【口径】读不到 data 段时 shapeOk=false —— 用来区分
 *   「模型没给出候选」(后端 ok:true 但列表为空)  vs  「前端没接住」(响应形状不认识)。
 */
export function unwrapData(res: any): { data: any; shapeOk: boolean } {
  if (res && typeof res === 'object' && 'data' in res) {
    return { data: res.data, shapeOk: true }
  }
  return { data: res, shapeOk: false }
}
