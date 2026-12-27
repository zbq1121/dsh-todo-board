// 相关待办自动进系统上下文的自检：纯 Node，不依赖 DSH 运行时。
// 运行：node test-relevant.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, openLibrary, __internals } from './index.js'

const { normalizeState, cleanTags, tagInText, recentHumanMessages, rankRelevantTodos, formatRelevantContext, rememberClaimedMessage } = __internals
let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name) }
  catch (error) { failures.push({ name, error }); console.log('FAIL  ' + name + '\n      ' + (error?.stack || error)) }
}

function makeHost(dataDir) {
  const contexts = new Map()
  const handlers = new Map()
  const tools = new Map()
  const cleanups = []
  const ctx = {
    webServer: { register() { return () => {} }, getOrigin() { return 'http://127.0.0.1' } },
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    systemPrompt: { context(def) { contexts.set(def.name, def); return () => contexts.delete(def.name) } },
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name)?.delete(fn) },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose); return dispose },
  }
  apply(ctx, { dataDir })
  return { contexts, tools, emit(name, payload) { for (const fn of handlers.get(name) || []) fn(payload) } }
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-board-relevant-test-'))
const dataDir = path.join(tempRoot, 'data')
const host = makeHost(dataDir)
const tool = (name) => {
  const def = host.tools.get(name)
  assert.ok(def, '缺少工具 ' + name)
  return (args) => def.execute(args)
}

console.log('\n[1] 标签清理与旧数据兼容')
await check('旧条目不丢：没有 tags 的旧数据加载为 []，未知字段照旧丢弃', () => {
  const n = normalizeState({
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [{ id: 'td_old_001', title: '旧待办', note: '旧备注', status: 'todo', priority: 'medium', createdAt: 'c', updatedAt: 'u', unknown: 'drop-me' }],
  })
  assert.deepEqual(n.items[0].tags, [])
  assert.equal('unknown' in n.items[0], false)
  assert.equal(n.items[0].title, '旧待办')
})
await check('标签规范化：去 #、小写、压空白、去重、非字符串忽略、最多 20 个、每个最多 40 字', () => {
  assert.deepEqual(cleanTags([' #DSH-World ', '看课', '看课', '', 42, '  学习通  安全  ', '＃星图']), ['dsh-world', '看课', '学习通 安全', '星图'])
  assert.deepEqual(cleanTags('看课，学习通、看课;Sunlit'), ['看课', '学习通', 'sunlit'])
  assert.deepEqual(cleanTags(null), [])
  assert.deepEqual(cleanTags(123), [])
  assert.equal(cleanTags(Array.from({ length: 25 }, (_, i) => 'tag' + i)).length, 20)
  assert.equal(cleanTags(['x'.repeat(100)])[0].length, 40)
  const n = normalizeState({ items: [{ id: 'td_bad_tags', title: '脏标签', tags: '不是数组也没关系', status: 'todo' }] })
  assert.deepEqual(n.items[0].tags, [])
})

console.log('\n[2] 工具与落盘：加标签、改进展保留标签、清空标签')
const added = {}
await check('新增工具暴露 tags，落盘保留规范化后的标签', () => {
  const add = host.tools.get('todo_board_add')
  assert.ok(add.parameters.properties.tags, 'todo_board_add 缺少 tags 参数')
  assert.equal(add.parameters.properties.tags.type, 'array')
  assert.ok(add.description.includes('tags'))
  const r = tool('todo_board_add')({ title: '继续搞看课：Sunlit 自动看学习通', note: '进度 32/68；还不能自动切页签', status: 'todo', priority: 'medium', tags: [' #看课 ', '学习通', '看课', 'Sunlit'] })
  added.ke = r.item
  assert.deepEqual(r.item.tags, ['看课', '学习通', 'sunlit'])
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'todos.json'), 'utf8'))
  assert.deepEqual(saved.items.find((x) => x.id === r.item.id).tags, ['看课', '学习通', 'sunlit'])
})
await check('更新备注/状态不改标签；传 tags 才替换，传 [] 清空；再开库仍在', () => {
  const def = host.tools.get('todo_board_update')
  assert.ok(def.parameters.properties.tags, 'todo_board_update 缺少 tags 参数')
  const update = (args) => def.execute(args)
  let r = update({ id: added.ke.id, note: '进度 40/68；下一步实测 7.4' })
  assert.equal(r.item.note, '进度 40/68；下一步实测 7.4')
  assert.deepEqual(r.item.tags, ['看课', '学习通', 'sunlit'])
  const reopened = openLibrary(dataDir).getState().items.find((x) => x.id === added.ke.id)
  assert.deepEqual(reopened.tags, ['看课', '学习通', 'sunlit'])
  const stampAfterProgress = r.item.updatedAt
  r = update({ id: added.ke.id, tags: ['看课'] })
  assert.deepEqual(r.item.tags, ['看课'])
  assert.equal(r.item.updatedAt, stampAfterProgress, '只改标签不应冒充任务有新进展')
  r = update({ id: added.ke.id, tags: ['看课', '学习通'] })
  assert.deepEqual(r.item.tags, ['看课', '学习通'])
  assert.equal(r.item.updatedAt, stampAfterProgress)
})
await check('非法标签类型被拒且不破坏原数据', () => {
  assert.throws(() => tool('todo_board_add')({ title: '坏标签', tags: 123 }), /标签必须是字符串数组/)
  assert.throws(() => tool('todo_board_update')({ id: added.ke.id, tags: { a: 1 } }), /标签必须是字符串数组/)
  assert.deepEqual(openLibrary(dataDir).getState().items.find((x) => x.id === added.ke.id).tags, ['看课', '学习通'])
})
await check('list 的 query 能搜标签，渲染显示标签；不填 tags 的条目照样能记', () => {
  added.world = tool('todo_board_add')({ title: 'dsh-world 适配后验证', note: '等正式版验证星图', status: 'doing', priority: 'high', tags: ['dsh-world', '星图'] }).item
  added.book = tool('todo_board_add')({ title: '继续写《把游戏做出来》第 5 章', note: '写到第 4 章', status: 'blocked', priority: 'medium', tags: ['教学书', '把游戏做出来'] }).item
  added.free = tool('todo_board_add')({ title: '无标签的临时事', note: '不该被自动带出', status: 'todo' }).item
  assert.deepEqual(added.free.tags, [])
  const list = host.tools.get('todo_board_list')
  const byTag = list.execute({ query: '学习通' })
  assert.deepEqual(byTag.items.map((x) => x.id), [added.ke.id])
  const all = list.execute({})
  assert.equal(all.items.length, 4)
  assert.ok(list.output.render({}, all)[0].text.includes('标签：看课、学习通'))
})

console.log('\n[3] 相关性与格式：只挑带标签的未完成待办，最多 2 条')
const fixtures = [
  { id: 'td_world_new', title: 'world 新进展', status: 'todo', priority: 'high', tags: ['dsh-world', '星图'], updatedAt: '2026-12-17T10:00:00Z', note: 'world-note' },
  { id: 'td_world_old', title: 'world 旧进展', status: 'blocked', priority: 'low', tags: ['dsh-world'], updatedAt: '2026-12-01T10:00:00Z', note: 'old-note' },
  { id: 'td_ke', title: '看课', status: 'blocked', priority: 'medium', tags: ['看课', '学习通'], updatedAt: '2026-12-18T10:00:00Z', note: 'ke-note\n第二行' },
  { id: 'td_book', title: '写书', status: 'todo', priority: 'medium', tags: ['教学书'], updatedAt: '2026-12-16T10:00:00Z', note: 'book-note' },
  { id: 'td_done', title: '已完成的 world', status: 'done', priority: 'high', tags: ['dsh-world', '看课'], updatedAt: '2026-12-19T10:00:00Z', note: 'done-note' },
  { id: 'td_untagged', title: '没有标签的 world 看课', status: 'todo', priority: 'high', tags: [], updatedAt: '2026-12-19T11:00:00Z', note: 'untagged-note' },
]
await check('ASCII 标签按词边界，中文标签按子串', () => {
  assert.equal(tagInText('please send mail', 'ai'), false)
  assert.equal(tagInText('用 ai 来做', 'ai'), true)
  assert.equal(tagInText('用AI来做', 'ai'), true)
  assert.equal(tagInText('d:/workspace/dsh-world', 'dsh-world'), true)
  assert.equal(tagInText('d:/workspace/dsh-world', 'world'), true)
  assert.equal(tagInText('继续搞看课吧', '看课'), true)
})
await check('项目路径命中优先于对话提及；同级按最近更新；已完成/无标签永不入选', () => {
  const byPath = rankRelevantTodos(fixtures, { cwd: 'D:\\workspace\\dsh-world', messages: [{ text: '继续搞看课' }] })
  assert.deepEqual(byPath.map((x) => x.item.id), ['td_world_new', 'td_world_old'])
  assert.deepEqual(byPath[0].matchedTags, ['dsh-world'])
  const byTalk = rankRelevantTodos(fixtures, { cwd: 'D:\\workspace', messages: [{ text: '继续搞看课，顺便看看 dsh-world' }] })
  assert.deepEqual(byTalk.map((x) => x.item.id), ['td_ke', 'td_world_new'])
  const one = rankRelevantTodos(fixtures, { cwd: 'D:\\workspace', messages: [{ text: '看课暂停一下' }] })
  assert.deepEqual(one.map((x) => x.item.id), ['td_ke'])
})
await check('同时聊到三条相关也只带最近更新的 2 条', () => {
  const hits = rankRelevantTodos(fixtures, { cwd: '', messages: [{ text: '看课、教学书和 dsh-world 都要弄' }] })
  assert.equal(hits.length, 2)
  assert.deepEqual(hits.map((x) => x.item.id), ['td_ke', 'td_world_new'])
})
await check('没有任何命中返回空串；有命中时带标题/ID/状态/命中标签/备注；超长备注截到 1600 字', () => {
  assert.equal(formatRelevantContext(rankRelevantTodos(fixtures, { cwd: '', messages: [{ text: '今天天气不错' }] })), '')
  const text = formatRelevantContext(rankRelevantTodos(fixtures, { cwd: '', messages: [{ text: '看课' }] }))
  assert.ok(text.includes('【待办面板 · 相关未完事项】'))
  assert.ok(text.includes('看课'))
  assert.ok(text.includes('td_ke'))
  assert.ok(text.includes('命中标签：看课'))
  assert.ok(text.includes('已阻塞/搁置'))
  assert.ok(text.includes('ke-note\n   第二行'))
  assert.equal(text.includes('td_done'), false)
  assert.equal(text.includes('untagged'), false)
  const long = [{ id: 'td_long', title: '长备注', status: 'todo', priority: 'medium', tags: ['测试'], updatedAt: '2026-12-20T00:00:00Z', note: '长'.repeat(2000) }]
  const longText = formatRelevantContext(rankRelevantTodos(long, { messages: [{ text: '测试' }] }))
  assert.ok(longText.includes('长'.repeat(1600) + '…'))
  assert.equal(longText.includes('长'.repeat(1601) + '…'), false)
})

console.log('\n[4] 只读真人消息；本轮尚未入库的用户消息也能赶上首轮')
await check('recentHumanMessages 只取 source.kind=user 的最后 N 条，忽略合成快照/助手/脚本', () => {
  const events = [
    { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '第一句' }] } },
    { type: 'user/message', data: { id: 'r1', source: { kind: 'runtime-context' }, content: 'Current runtime context...' } },
    { type: 'assistant/message', data: { id: 'a1', source: { kind: 'assistant' }, content: [{ type: 'text', text: '助手的话' }] } },
    { type: 'user/message', data: { id: 's1', source: { kind: 'script' }, content: '脚本输出' } },
    { type: 'user/message', data: { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: '第二句' }, { type: 'image', url: 'x' }] } },
    { type: 'user/message', data: { id: 'u3', source: { kind: 'user' }, content: '第三句' } },
    { type: 'user/message', data: { id: 'u4', source: { kind: 'user' }, content: '   ' } },
  ]
  const messages = recentHumanMessages({ snapshotEvents: () => events }, 2)
  assert.deepEqual(messages.map((x) => x.id), ['u2', 'u3'])
  assert.equal(messages[0].text, '第二句')
  assert.deepEqual(recentHumanMessages({ snapshotEvents: () => null }), [])
  assert.deepEqual(recentHumanMessages(null), [])
})
await check('inbox claimed：同一轮追加并去重、忽略非人类来源；新一轮替换', () => {
  const claimed = new WeakMap()
  const agent = {}
  rememberClaimedMessage(claimed, { agent, turn: 1, message: { id: 'm1', source: { kind: 'user' }, content: '看课' } })
  rememberClaimedMessage(claimed, { agent, turn: 1, message: { id: 'm2', source: { kind: 'user' }, content: '再提一句 dsh-world' } })
  rememberClaimedMessage(claimed, { agent, turn: 1, message: { id: 'm1', source: { kind: 'user' }, content: '看课' } })
  rememberClaimedMessage(claimed, { agent, turn: 1, message: { id: 'x', source: { kind: 'runtime-context' }, content: '忽略我' } })
  assert.deepEqual(claimed.get(agent).messages.map((x) => x.id), ['m1', 'm2'])
  rememberClaimedMessage(claimed, { agent, turn: 2, message: { id: 'm3', source: { kind: 'user' }, content: '新话题' } })
  assert.deepEqual(claimed.get(agent).messages.map((x) => x.id), ['m3'])
})

console.log('\n[5] 接入 systemPrompt.context：首轮/续写都带出，改完状态即时反映，出错不拖累对话')
const provider = host.contexts.get('todo-board:relevant')
await check('注册为 required 的隐藏运行时上下文', () => {
  assert.ok(provider, '没有注册 todo-board:relevant')
  assert.equal(provider.required, true)
  assert.equal(provider.interpolate, false)
  assert.equal(provider.order, 300)
  assert.equal(provider.text({}), '')
})
await check('新会话首轮：本轮用户话刚从 inbox 领走、尚未写进 session，也能带出相关待办并写进最近进展', () => {
  const agent = { session: { header: { cwd: 'D:\\workspace' }, snapshotEvents: () => [] } }
  host.emit('agent/inbox/claimed', { agent, turn: 1, message: { id: 'm-current', source: { kind: 'user' }, content: [{ type: 'text', text: '继续搞看课吧，今天接着弄' }] } })
  const text = provider.text({ agent })
  assert.ok(text.includes('继续搞看课'))
  assert.ok(text.includes('进度 40/68；下一步实测 7.4'))
  assert.ok(text.includes('命中标签：看课'))
  assert.equal(text.includes('dsh-world 适配后验证'), false)
  assert.equal(text.includes('无标签的临时事'), false)
  assert.equal(text.includes('继续写《把游戏做出来》'), false)
})
await check('续写已有会话：从 session 里的人话匹配 blocked 中的相关待办；助手/运行上下文文字不误触发', () => {
  const events = [
    { type: 'user/message', data: { id: 'h1', source: { kind: 'user' }, content: '今天先不聊那个' } },
    { type: 'user/message', data: { id: 'r1', source: { kind: 'runtime-context' }, content: '提到看课和 dsh-world 的合成文字' } },
    { type: 'assistant/message', data: { id: 'a1', source: { kind: 'assistant' }, content: [{ type: 'text', text: '刚才说了看课，也提过 dsh-world' }] } },
    { type: 'user/message', data: { id: 'h2', source: { kind: 'user' }, content: '继续写教学书吧，从第 5 章开始' } },
  ]
  const agent = { session: { header: { cwd: 'D:\\workspace' }, snapshotEvents: () => events } }
  const text = provider.text({ agent })
  assert.ok(text.includes('继续写《把游戏做出来》第 5 章'))
  assert.ok(text.includes('已阻塞/搁置'))
  assert.equal(text.includes('继续搞看课'), false)
  assert.equal(text.includes('dsh-world 适配后验证'), false)
})
await check('工具标完成后下一次取上下文立刻不再带出；改进展会反映新备注', () => {
  const update = tool('todo_board_update')
  const agent = { session: { header: { cwd: 'D:\\workspace\\dsh-world' }, snapshotEvents: () => [] } }
  host.emit('agent/inbox/claimed', { agent, turn: 1, message: { id: 'm-world', source: { kind: 'user' }, content: 'world 搞定了，继续测星图' } })
  let text = provider.text({ agent })
  assert.ok(text.includes('dsh-world 适配后验证'))
  update({ id: added.world.id, note: '已在 0.9.2 上跑过星图，下一步验证 QQ' })
  text = provider.text({ agent })
  assert.ok(text.includes('已在 0.9.2 上跑过星图'))
  assert.equal(text.includes('等正式版验证星图'), false)
  update({ id: added.world.id, status: 'done' })
  text = provider.text({ agent })
  assert.equal(text, '')
})
await check('上下文求值出错只返回空串并只警告一次，不影响正常对话', () => {
  const broken = { session: { header: { cwd: 'D:\\workspace' }, snapshotEvents() { throw new Error('模拟读取会话失败') } } }
  const oldWarn = console.warn
  const warnings = []
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    assert.equal(provider.text({ agent: broken }), '')
    assert.equal(provider.text({ agent: broken }), '')
  } finally { console.warn = oldWarn }
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0].includes('相关待办上下文暂不可用'))
})

fs.rmSync(tempRoot, { recursive: true, force: true })
console.log(`\n—— 相关待办自检结果：通过 ${passed} 项，失败 ${failures.length} 项 ——`)
if (failures.length) process.exitCode = 1
