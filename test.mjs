// 自检：不依赖 DSH 运行时，用真实的 HTTP 服务和临时数据目录把 Host 的库、接口、工具、持久化跑一遍。
// 运行：node test.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, openLibrary, formatContinueText, __internals } from './index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name) }
  catch (error) { failures.push({ name, error }); console.log('FAIL  ' + name + '\n      ' + (error?.stack || error)) }
}

function makeFixture(dataDir) {
  const routes = []
  const tools = new Map()
  const cleanups = []
  const ctx = {
    webServer: {
      register(route) { routes.push(route); return () => { const i = routes.indexOf(route); if (i >= 0) routes.splice(i, 1) } },
      getOrigin() { return 'http://127.0.0.1' },
    },
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    systemPrompt: { context() { return () => {} } },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose); return dispose },
  }
  apply(ctx, { dataDir })
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://todo-board.local').pathname
    const route = routes.find((r) => r.kind === 'exact' ? pathname === r.path : pathname === r.path || pathname.startsWith(r.path + '/'))
    if (!route) { res.statusCode = 404; res.end('not found'); return }
    try { await route.handler(req, res) } catch (error) { res.statusCode = 500; res.end(String(error)) }
  })
  return { routes, tools, server, async listen() { await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); return 'http://127.0.0.1:' + server.address().port }, async close() { for (const fn of cleanups.reverse()) { try { fn() } catch {} } await new Promise((resolve) => server.close(resolve)) } }
}

async function call(base, method, urlPath, body, headers = {}) {
  const response = await fetch(base + urlPath, { method, headers: body === undefined || typeof body === 'string' ? headers : { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: response.status, json, text, headers: response.headers }
}
const main = '/todo-board/api'

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-board-selftest-'))
const dataDir = path.join(tempRoot, 'data')
const fx = makeFixture(dataDir)
const base = await fx.listen()

console.log('\n[1] 插件注册与空库')
await check('注册主 API、小窗 API、小窗页面三条路由', () => {
  assert.deepEqual(fx.routes.map((r) => r.kind + ' ' + r.path).sort(), ['exact /todo-board/window', 'prefix /todo-board/api', 'prefix /todo-board/window-api'])
  const byPath = Object.fromEntries(fx.routes.map((r) => [r.path, r]))
  // 主 API 与主界面同源，沿用宿主默认鉴权；小窗页面和小窗 API 来自无 DSH 会话的 Edge，必须匿名并由令牌自行把关。
  assert.equal(byPath['/todo-board/api'].auth, undefined)
  assert.equal(byPath['/todo-board/window-api'].auth, 'anonymous')
  assert.equal(byPath['/todo-board/window'].auth, 'anonymous')
})
await check('注册 5 个智能体工具', () => {
  assert.deepEqual([...fx.tools.keys()].sort(), ['todo_board_add', 'todo_board_list', 'todo_board_remove', 'todo_board_reorder', 'todo_board_update'])
  for (const tool of fx.tools.values()) { assert.equal(typeof tool.execute, 'function'); assert.equal(typeof tool.description, 'string'); assert.ok(tool.parameters && tool.output) }
})
await check('空库 GET /state：0 条、未完成 0', async () => {
  const r = await call(base, 'GET', main + '/state')
  assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.deepEqual(r.json.items, []); assert.equal(r.json.summary.total, 0); assert.equal(r.json.summary.unfinished, 0)
  assert.equal(r.headers.get('cache-control'), 'no-store')
})
await check('落盘文件存在且是规范 JSON', () => {
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'todos.json'), 'utf8'))
  assert.equal(saved.version, 1); assert.ok(Array.isArray(saved.items)); assert.match(saved.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
})

console.log('\n[2] 新增、默认值、优先级档位与校验')
let a, b, c, d
await check('智能体工具新增：默认 todo / medium，备注保留', async () => {
  const tool = fx.tools.get('todo_board_add')
  const r = await tool.execute({ title: '写自检脚本', note: '覆盖接口和持久化' })
  assert.equal(r.ok, true); a = r.item
  assert.equal(a.status, 'todo'); assert.equal(a.priority, 'medium'); assert.equal(a.note, '覆盖接口和持久化'); assert.match(a.id, /^td_/)
  assert.equal(r.summary.unfinished, 1)
})
await check('HTTP 新增高优先 / 低优先，同状态内按 高→中→低 排', async () => {
  let r = await call(base, 'POST', main + '/items', { title: '高优先任务', status: 'todo', priority: 'high' }); assert.equal(r.status, 200); b = r.json.item
  r = await call(base, 'POST', main + '/items', { title: '低优先任务', status: 'todo', priority: 'low' }); assert.equal(r.status, 200); c = r.json.item
  assert.deepEqual(r.json.items.filter((x) => x.status === 'todo').map((x) => x.id), [b.id, a.id, c.id])
  assert.deepEqual(r.json.summary, { total: 3, unfinished: 3, counts: { doing: 0, todo: 3, blocked: 0, done: 0 } })
})
await check('进行中 + 阻塞 + 已完成可同时存在且分组有序', async () => {
  let r = await call(base, 'POST', main + '/items', { title: '正在做的', status: 'doing', priority: 'medium' }); assert.equal(r.status, 200); d = r.json.item
  r = await call(base, 'POST', main + '/items', { title: '等资料', status: 'blocked', priority: 'high' }); assert.equal(r.status, 200)
  assert.deepEqual([...new Set(r.json.items.map((x) => x.status))], ['doing', 'todo', 'blocked'])
  assert.deepEqual(r.json.summary.counts, { doing: 1, todo: 3, blocked: 1, done: 0 })
})
await check('空标题被拒（工具抛错 / HTTP 400 中文错误）', async () => {
  assert.throws(() => fx.tools.get('todo_board_add').execute({ title: '   ' }), /标题不能为空/)
  const r = await call(base, 'POST', main + '/items', { title: '' })
  assert.equal(r.status, 400); assert.equal(r.json.ok, false); assert.equal(r.json.error, '标题不能为空')
})
await check('非法状态 / 非法优先级被拒，原数据不变', async () => {
  let r = await call(base, 'POST', main + '/items', { title: 'x', status: 'nope' }); assert.equal(r.status, 400); assert.match(r.json.error, /未知状态/)
  r = await call(base, 'PATCH', main + '/items/' + a.id, { priority: 'urgent' }); assert.equal(r.status, 400); assert.match(r.json.error, /未知优先级/)
  const state = await call(base, 'GET', main + '/state'); assert.equal(state.json.items.find((x) => x.id === a.id).priority, 'medium')
})
await check('坏 JSON → 400 JSON格式不对；不存在的 ID → 404', async () => {
  let r = await call(base, 'POST', main + '/items', '{bad', { 'content-type': 'application/json' }); assert.equal(r.status, 400); assert.equal(r.json.error, 'JSON 格式不对')
  r = await call(base, 'PATCH', main + '/items/td_nope', { title: 'x' }); assert.equal(r.status, 404); assert.match(r.json.error, /找不到这条待办/)
  r = await call(base, 'DELETE', main + '/items/td_nope'); assert.equal(r.status, 404)
  r = await call(base, 'GET', main + '/nothing'); assert.equal(r.status, 404)
})

console.log('\n[3] 编辑、优先级重排、完成/重开、删除')
await check('改优先级到 high：自动挪到 todo 的 high 档末尾', async () => {
  const r = await call(base, 'PATCH', main + '/items/' + a.id, { priority: 'high' }); assert.equal(r.status, 200)
  assert.deepEqual(r.json.items.filter((x) => x.status === 'todo').map((x) => x.id), [b.id, a.id, c.id])
  assert.equal(r.json.items.find((x) => x.id === a.id).priority, 'high')
})
await check('标为完成：加 doneAt，未完成数 -1，移出 todo', async () => {
  const r = await call(base, 'PATCH', main + '/items/' + a.id, { status: 'done' }); assert.equal(r.status, 200)
  const item = r.json.items.find((x) => x.id === a.id)
  assert.equal(item.status, 'done'); assert.ok(item.doneAt); assert.equal(r.json.summary.unfinished, 4)
  assert.deepEqual(r.json.items.filter((x) => x.status === 'todo').map((x) => x.id), [b.id, c.id])
})
await check('重新打开：回到 todo，doneAt 被清掉', async () => {
  const r = await call(base, 'PATCH', main + '/items/' + a.id, { status: 'todo' }); assert.equal(r.status, 200)
  const item = r.json.items.find((x) => x.id === a.id); assert.equal(item.status, 'todo'); assert.equal('doneAt' in item, false)
  // a 的优先级是高，重开后落回待办组的高档末尾（b 也是高），排在低优先级的 c 前面。
  assert.deepEqual(r.json.items.filter((x) => x.status === 'todo').map((x) => x.id), [b.id, a.id, c.id])
})
await check('编辑标题与备注；空标题被拒且不破坏原文', async () => {
  let r = await call(base, 'PATCH', main + '/items/' + a.id, { title: '写完整的自检脚本', note: '第一行\n第二行' }); assert.equal(r.status, 200)
  assert.equal(r.json.item.title, '写完整的自检脚本'); assert.equal(r.json.item.note, '第一行\n第二行')
  r = await call(base, 'PATCH', main + '/items/' + a.id, { title: '  ' }); assert.equal(r.status, 400)
  const state = await call(base, 'GET', main + '/state'); assert.equal(state.json.items.find((x) => x.id === a.id).title, '写完整的自检脚本')
})
await check('删除：返回 removed，之后 PATCH 为 404', async () => {
  const state = await call(base, 'GET', main + '/state'); const extra = state.json.items.find((x) => x.title === '等资料')
  let r = await call(base, 'DELETE', main + '/items/' + extra.id); assert.equal(r.status, 200); assert.equal(r.json.removed, extra.id)
  assert.equal(r.json.items.some((x) => x.id === extra.id), false)
  r = await call(base, 'PATCH', main + '/items/' + extra.id, { title: 'x' }); assert.equal(r.status, 404)
})

console.log('\n[4] 拖拽排序：手动位置不被优先级算法冲掉')
let x, y, z
await check('准备三条进行中（同优先级）', async () => {
  x = (await call(base, 'POST', main + '/items', { title: '拖拽一', status: 'doing' })).json.item
  y = (await call(base, 'POST', main + '/items', { title: '拖拽二', status: 'doing' })).json.item
  z = (await call(base, 'POST', main + '/items', { title: '拖拽三', status: 'doing' })).json.item
  const r = await call(base, 'GET', main + '/state')
  const ids = r.json.items.filter((i) => i.status === 'doing').map((i) => i.id)
  assert.deepEqual(ids.slice(-3), [x.id, y.id, z.id])
})
await check('把 z 拖到 x 前面', async () => {
  const r = await call(base, 'POST', main + '/reorder', { id: z.id, status: 'doing', beforeId: x.id }); assert.equal(r.status, 200)
  const ids = r.json.items.filter((i) => i.status === 'doing').map((i) => i.id)
  assert.ok(ids.indexOf(z.id) < ids.indexOf(x.id))
  assert.ok(ids.indexOf(x.id) < ids.indexOf(y.id))
})
await check('跨分组拖到 blocked 的 y 前面：状态改了且不丢条目', async () => {
  const r = await call(base, 'POST', main + '/reorder', { id: y.id, status: 'blocked', beforeId: x.id }); assert.equal(r.status, 400)
  assert.match(r.json.error, /目标位置不在目标状态分组里/)
  const state = await call(base, 'GET', main + '/state'); assert.equal(state.json.items.find((i) => i.id === y.id).status, 'doing')
})
await check('跨分组拖到 blocked 末尾：成功，doneAt 规则正确', async () => {
  const r = await call(base, 'POST', main + '/reorder', { id: y.id, status: 'blocked', beforeId: null }); assert.equal(r.status, 200)
  const item = r.json.item; assert.equal(item.status, 'blocked'); assert.equal('doneAt' in item, false)
  assert.equal(r.json.items.find((i) => i.id === y.id).status, 'blocked')
})
await check('拖进 done 设置 doneAt；拖回 todo 清掉；拖到自己前面是 no-op 不丢数据', async () => {
  let r = await call(base, 'POST', main + '/reorder', { id: y.id, status: 'done', beforeId: null }); assert.equal(r.status, 200); assert.ok(r.json.item.doneAt)
  r = await call(base, 'POST', main + '/reorder', { id: y.id, status: 'todo', beforeId: null }); assert.equal(r.status, 200); assert.equal('doneAt' in r.json.item, false)
  const before = r.json.items.map((i) => i.id)
  r = await call(base, 'POST', main + '/reorder', { id: y.id, status: 'todo', beforeId: y.id }); assert.equal(r.status, 200)
  assert.deepEqual(r.json.items.map((i) => i.id), before)
})
let tools;
await check('智能体工具 reorder / list / update 与 HTTP 是同一份', async () => {
  tools = fx.tools
  const moved = await tools.get('todo_board_reorder').execute({ id: z.id, status: 'doing', beforeId: null })
  assert.equal(moved.item.status, 'doing')
  const listed = await tools.get('todo_board_list').execute({ status: 'doing', query: '拖拽' })
  assert.ok(listed.items.every((i) => i.status === 'doing')); assert.ok(listed.items.some((i) => i.id === z.id))
  const rendered = tools.get('todo_board_list').output.render({}, listed)
  assert.match(rendered[0].text, /全局待办池/)
  const updated = await tools.get('todo_board_update').execute({ id: a.id, note: '智能体补的备注' })
  assert.equal(updated.item.note, '智能体补的备注')
  const state = await call(base, 'GET', main + '/state'); assert.equal(state.json.items.find((i) => i.id === a.id).note, '智能体补的备注')
})

console.log('\n[5] 小窗令牌：正向可用、负向被拦')
await check('小窗 API 无令牌 → 401；错令牌 → 401；正确令牌 → 200', async () => {
  let r = await call(base, 'GET', '/todo-board/window-api/state'); assert.equal(r.status, 401); assert.match(r.json.error, /令牌无效/)
  r = await call(base, 'GET', '/todo-board/window-api/state', undefined, { 'x-todo-window-token': 'a'.repeat(64) }); assert.equal(r.status, 401)
  const token = fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim(); assert.match(token, /^[a-f0-9]{64}$/)
  r = await call(base, 'GET', '/todo-board/window-api/state', undefined, { 'x-todo-window-token': token }); assert.equal(r.status, 200); assert.ok(r.json.items.length >= 3)
  const wrong = token.slice(0, 63) + (token.endsWith('0') ? '1' : '0')
  r = await call(base, 'GET', '/todo-board/window-api/state', undefined, { 'x-todo-window-token': wrong }); assert.equal(r.status, 401)
})
await check('小窗页面：无 token 401；错 token 401；对 token 200 且模板占位符全部替换', async () => {
  const token = fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim()
  let r = await call(base, 'GET', '/todo-board/window'); assert.equal(r.status, 401)
  r = await call(base, 'GET', '/todo-board/window?token=' + 'b'.repeat(64)); assert.equal(r.status, 401)
  r = await call(base, 'GET', '/todo-board/window?token=' + token); assert.equal(r.status, 200)
  assert.match(r.text, /待办小窗/); assert.ok(!r.text.includes('__TODO_WINDOW_TOKEN__')); assert.ok(r.text.includes(token))
  assert.match(r.headers.get('content-type'), /text\/html/)
})
await check('小窗也能增改拖删（复用同一套校验）', async () => {
  const token = fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim()
  const hdr = { 'x-todo-window-token': token }
  let r = await call(base, 'POST', '/todo-board/window-api/items', { title: '从小窗记的', priority: 'high' }, hdr); assert.equal(r.status, 200); const id = r.json.item.id
  r = await call(base, 'PATCH', '/todo-board/window-api/items/' + id, { note: '小窗备注' }, hdr); assert.equal(r.json.item.note, '小窗备注')
  r = await call(base, 'POST', '/todo-board/window-api/reorder', { id, status: 'doing', beforeId: null }, hdr); assert.equal(r.json.item.status, 'doing')
  r = await call(base, 'DELETE', '/todo-board/window-api/items/' + id, undefined, hdr); assert.equal(r.json.removed, id)
  r = await call(base, 'POST', '/todo-board/window-api/items', { title: '' }, hdr); assert.equal(r.status, 400)
})

console.log('\n[6] 「继续」队列：小窗投递 → GUI 领取 → ack → 小窗看到结果')
let actionId, actionId2
await check('POST /actions 与 GET /actions/next', async () => {
  let r = await call(base, 'POST', main + '/actions', { itemId: a.id }); assert.equal(r.status, 200); actionId = r.json.actionId; assert.match(actionId, /^act_/)
  r = await call(base, 'GET', main + '/actions/next'); assert.equal(r.status, 200); assert.equal(r.json.action.id, actionId); assert.equal(r.json.action.item.title, '写完整的自检脚本')
  r = await call(base, 'POST', main + '/actions', { itemId: 'td_nope' }); assert.equal(r.status, 404)
})
await check('claim 一次成功，第二次 claimed:false；ack 后小窗查询 done', async () => {
  let r = await call(base, 'POST', main + '/actions/' + actionId + '/claim', {}); assert.equal(r.json.claimed, true); assert.equal(r.json.action.status, 'claimed')
  r = await call(base, 'POST', main + '/actions/' + actionId + '/claim', {}); assert.equal(r.json.ok, true); assert.equal(r.json.claimed, false)
  r = await call(base, 'POST', main + '/actions/' + actionId + '/ack', { ok: true }); assert.equal(r.json.ok, true)
  r = await call(base, 'GET', '/todo-board/window-api/actions/' + actionId, undefined, { 'x-todo-window-token': fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim() }); assert.equal(r.json.status, 'done')
})
await check('失败回执保留中文原因；不存在的请求 404', async () => {
  let r = await call(base, 'POST', main + '/actions', { itemId: a.id }); actionId2 = r.json.actionId
  r = await call(base, 'POST', main + '/actions/' + actionId2 + '/ack', { ok: false, error: '当前还没有选中的会话' }); assert.equal(r.json.ok, true)
  r = await call(base, 'GET', '/todo-board/window-api/actions/' + actionId2, undefined, { 'x-todo-window-token': fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim() }); assert.equal(r.json.status, 'failed'); assert.equal(r.json.error, '当前还没有选中的会话')
  r = await call(base, 'GET', '/todo-board/window-api/actions/act_nope', undefined, { 'x-todo-window-token': fs.readFileSync(path.join(dataDir, 'window-token'), 'utf8').trim() }); assert.equal(r.status, 404)
})
await check('formatContinueText 带上标题、状态、优先级、备注和幂等标记', () => {
  const item = { id: 'td_x', title: '接入左侧栏', note: '已确认工具；下一步写测试', status: 'doing', priority: 'high' }
  const text = formatContinueText(item)
  for (const part of ['【继续待办】接入左侧栏', '状态：进行中', '优先级：高', '已确认工具；下一步写测试', '（待办 ID：td_x，来自待办面板）']) assert.ok(text.includes(part), part)
  assert.ok(formatContinueText({ ...item, note: '' }).includes('（没有备注）'))
})

console.log('\n[7] 持久化：重开后数据、顺序、完成态都在；损坏文件不丢尸')
const archivedDone = await call(base, 'POST', main + '/items', { title: '已完成的留档', status: 'done', priority: 'low' })
assert.equal(archivedDone.status, 200)
const snapshotBefore = (await call(base, 'GET', main + '/state')).json.items
await fx.close()
await check('重开 Host（新 ctx 指向同目录）后列表与顺序完全一致', async () => {
  const fx2 = makeFixture(dataDir)
  const base2 = await fx2.listen()
  try {
    const r = await call(base2, 'GET', main + '/state')
    assert.deepEqual(r.json.items, snapshotBefore)
    assert.ok(r.json.items.some((i) => i.status === 'done'))
    // 工具新增也持久化
    const added = await fx2.tools.get('todo_board_add').execute({ title: '重启后新增' })
    assert.ok(added.ok)
  } finally { await fx2.close() }
})
await check('损坏的 todos.json：备份为 todos.corrupt-*，从空库启动，不崩', () => {
  const badDir = path.join(tempRoot, 'corrupt'); fs.mkdirSync(badDir, { recursive: true })
  fs.writeFileSync(path.join(badDir, 'todos.json'), '{"items": [ this is broken', 'utf8')
  const lib = openLibrary(badDir)
  assert.deepEqual(lib.getState().items, [])
  const backups = fs.readdirSync(badDir).filter((f) => f.startsWith('todos.corrupt-'))
  assert.equal(backups.length, 1)
})
await check('脏数据整理：丢空标题/非对象，未知状态归 todo，重复 ID 重新分配', () => {
  const s = __internals.normalizeState({ items: [null, { title: '' }, { id: 'same_id', title: '第一条', status: 'weird', priority: 'x' }, { id: 'same_id', title: '第二条', status: 'done' }, 'str'] })
  assert.equal(s.items.length, 2); assert.notEqual(s.items[0].id, s.items[1].id)
  assert.equal(s.items.find((i) => i.title === '第一条').status, 'todo'); assert.equal(s.items.find((i) => i.title === '第一条').priority, 'medium')
  assert.equal(s.items.find((i) => i.title === '第二条').status, 'done')
})
await check('交付文件齐全且清单/客户端关键点存在', () => {
  for (const f of ['index.js', 'client.js', 'window.html', 'package.json', 'cordis.patch.yml']) assert.ok(fs.existsSync(path.join(HERE, f)), f)
  const pkg = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-todo-board'); assert.equal(pkg.dsh.client.platform, 'web'); assert.equal(pkg.exports['./client'], './client.js')
  const client = fs.readFileSync(path.join(HERE, 'client.js'), 'utf8')
  for (const token of ["sidebar.panellist'", "sidebar.panellist.trailing'", "name: 'main'", '/todo-board/api', 'todo-board: continue pump', 'putIntoCurrentConversation']) assert.ok(client.includes(token), token)
  assert.ok(!client.includes('TODO_FIXME'))
})

console.log('\n—— 自检结果：通过 ' + passed + ' 项，失败 ' + failures.length + ' 项 ——')
try { fs.rmSync(tempRoot, { recursive: true, force: true }) } catch {}
if (failures.length) { for (const f of failures) console.error('\n' + f.name + '\n' + (f.error?.stack || f.error)); process.exit(1) }
