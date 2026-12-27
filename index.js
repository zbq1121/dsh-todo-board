/**
 * dsh-todo-board —— Host 半边
 *
 * 一份保存在 DSH_HOME/todo-board/todos.json 的全局待办池：
 *   - HTTP API：主界面（同源带 DSH 鉴权）与 Edge 小窗（一次性窗口令牌）共用；
 *   - Agent 工具：todo_board_list / add / update / reorder / remove；
 *   - 小窗：用 Edge 的 --app 模式打开独立窗口，不需要改 DSH 本体。
 *
 * 这个文件不 import 任何 @deepseek-ai/* 包：本地插件目录没有 node_modules，
 * 所有定义都用普通 Node 内置模块和普通对象手写。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const name = 'todo-board'
export const inject = ['webServer', 'tools', 'systemPrompt']

const HERE = path.dirname(fileURLToPath(import.meta.url))
const STATUSES = ['doing', 'todo', 'blocked', 'done']
const PRIORITIES = ['high', 'medium', 'low']
const STATUS_LABEL = { doing: '进行中', todo: '待办', blocked: '已阻塞/搁置', done: '已完成' }
const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' }
const STATUS_RANK = { doing: 0, todo: 1, blocked: 2, done: 3 }
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 }
const MAX_BODY = 64 * 1024
const MAX_TAGS = 20
const MAX_TAG_LENGTH = 40
const RECENT_USER_TURNS = 6
const MAX_RELEVANT = 2
const MAX_RECALL_NOTE = 1600
const RELEVANT_CONTEXT_ORDER = 300

function nowIso() { return new Date().toISOString() }

function dshHome() {
  if (process.env.DSH_HOME && process.env.DSH_HOME.trim()) return process.env.DSH_HOME.trim()
  return path.join(os.homedir(), '.dsh')
}

function defaultDataDir() {
  if (process.env.TODO_BOARD_DATA_DIR && process.env.TODO_BOARD_DATA_DIR.trim()) return process.env.TODO_BOARD_DATA_DIR.trim()
  return path.join(dshHome(), 'todo-board')
}

function cleanTitle(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 300)
}

function cleanNote(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n/g, '\n').trim().slice(0, 4000)
}

/** 项目名/关键词标签：小写、去重、去前导 #；空值/非法类型一律当没有标签，绝不因脏标签丢待办。 */
function cleanTags(value) {
  let raw = value
  if (typeof raw === 'string') raw = raw.split(/[,，、;；\r\n]+/)
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const tag = entry.trim().replace(/^[#＃]+/, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_TAG_LENGTH).trim()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

function tagsFrom(value) {
  if (value === undefined || value === null) return []
  if (typeof value !== 'string' && !Array.isArray(value)) throw bad('标签必须是字符串数组')
  return cleanTags(value)
}

function bad(message) {
  const error = new Error(message)
  error.statusCode = 400
  return error
}

function newId() {
  return 'td_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex')
}

/** 把任意读入的对象整理成合法状态；坏条目丢弃，不因一条脏数据丢整个库。 */
function normalizeState(input) {
  const out = { version: 1, updatedAt: typeof input?.updatedAt === 'string' ? input.updatedAt : nowIso(), items: [] }
  const seen = new Set()
  const raw = Array.isArray(input?.items) ? input.items : []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const title = cleanTitle(row.title)
    if (!title) continue
    let id = typeof row.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(row.id) ? row.id : newId()
    if (seen.has(id)) id = newId()
    seen.add(id)
    const status = STATUSES.includes(row.status) ? row.status : 'todo'
    const priority = PRIORITIES.includes(row.priority) ? row.priority : 'medium'
    const created = typeof row.createdAt === 'string' ? row.createdAt : nowIso()
    out.items.push({
      id,
      title,
      note: cleanNote(row.note),
      status,
      priority,
      tags: cleanTags(Array.isArray(row.tags) ? row.tags : undefined),
      createdAt: created,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : created,
      ...(status === 'done' ? { doneAt: typeof row.doneAt === 'string' ? row.doneAt : nowIso() } : {}),
    })
  }
  // 规范顺序：状态分组顺序稳定，组内保留文件里的顺序（文件顺序就是用户拖出来的顺序）。
  out.items = groupItems(out.items)
  return out
}

function groupItems(items) {
  const sorted = [...items]
  sorted.sort((a, b) => {
    const d = STATUS_RANK[a.status] - STATUS_RANK[b.status]
    if (d !== 0) return d
    return items.indexOf(a) - items.indexOf(b)
  })
  return sorted
}

/** 同状态内，按优先级档位分带：高档在前，中档其次，低档最后。 */
function sortByPriority(items) {
  return [...items].sort((a, b) => {
    const d = STATUS_RANK[a.status] - STATUS_RANK[b.status]
    if (d !== 0) return d
    const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    if (p !== 0) return p
    return 0
  })
}

/** 在一个状态组的末尾（下一个状态组的开头之前）找到插入点。 */
function endOfStatusIndex(items, status) {
  const last = items.map((row) => row.status).lastIndexOf(status)
  if (last >= 0) return last + 1
  for (let i = 0; i < items.length; i++) {
    if (STATUS_RANK[items[i].status] > STATUS_RANK[status]) return i
  }
  return items.length
}

/** 放到某状态里「同优先级档」的末尾：跳过所有优先级不低于它的条目。 */
function priorityBandInsertIndex(items, status, priority) {
  const rank = PRIORITY_RANK[priority]
  let i = 0
  while (i < items.length && STATUS_RANK[items[i].status] < STATUS_RANK[status]) i++
  while (i < items.length && items[i].status === status) {
    if (PRIORITY_RANK[items[i].priority] > rank) break
    i++
  }
  return i
}

/**
 * 打开（或创建）一份待办库。writeFile 用临时文件 + rename，避免写一半断电留下坏 JSON。
 */
export function openLibrary(dataDir = defaultDataDir()) {
  fs.mkdirSync(dataDir, { recursive: true })
  const file = path.join(dataDir, 'todos.json')
  let state
  if (fs.existsSync(file)) {
    try {
      state = normalizeState(JSON.parse(fs.readFileSync(file, 'utf8')))
    } catch (error) {
      const backup = path.join(dataDir, `todos.corrupt-${Date.now()}.json`)
      try { fs.copyFileSync(file, backup) } catch {}
      console.warn('[todo-board] todos.json 读不动，已备份到 ' + backup + '，从空库开始：' + (error?.message || error))
      state = { version: 1, updatedAt: nowIso(), items: [] }
    }
  } else {
    state = { version: 1, updatedAt: nowIso(), items: [] }
  }
  if (!fs.existsSync(file)) {
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
  }

  function persist(next) {
    const tmp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, file)
    state = next
  }

  function mutate(fn) {
    const draft = structuredClone(state)
    const result = fn(draft, nowIso())
    draft.items = groupItems(draft.items)
    draft.updatedAt = nowIso()
    persist(draft)
    return { state, result }
  }

  function add(raw = {}) {
    return mutate((draft, now) => {
      const title = cleanTitle(raw.title)
      if (!title) throw bad('标题不能为空')
      const status = raw.status === undefined ? 'todo' : String(raw.status)
      if (!STATUSES.includes(status)) throw bad('未知状态：' + status)
      const priority = raw.priority === undefined ? 'medium' : String(raw.priority)
      if (!PRIORITIES.includes(priority)) throw bad('未知优先级：' + priority)
      const item = {
        id: newId(), title, note: cleanNote(raw.note), status, priority,
        tags: tagsFrom(raw.tags),
        createdAt: now, updatedAt: now,
        ...(status === 'done' ? { doneAt: now } : {}),
      }
      draft.items.splice(priorityBandInsertIndex(draft.items, status, priority), 0, item)
      return item
    })
  }

  function patch(id, raw = {}) {
    return mutate((draft, now) => {
      const index = draft.items.findIndex((row) => row.id === id)
      if (index < 0) throw Object.assign(new Error('找不到这条待办：' + id), { statusCode: 404 })
      const before = draft.items[index]
      const next = { ...before }
      if (raw.title !== undefined) {
        const title = cleanTitle(raw.title)
        if (!title) throw bad('标题不能为空')
        next.title = title
      }
      if (raw.note !== undefined) next.note = cleanNote(raw.note)
      if (raw.tags !== undefined) next.tags = tagsFrom(raw.tags)
      let relayout = false
      if (raw.status !== undefined) {
        if (!STATUSES.includes(raw.status)) throw bad('未知状态：' + raw.status)
        if (raw.status !== before.status) {
          next.status = raw.status
          relayout = true
          if (raw.status === 'done') next.doneAt = now
          else delete next.doneAt
        }
      }
      if (raw.priority !== undefined) {
        if (!PRIORITIES.includes(raw.priority)) throw bad('未知优先级：' + raw.priority)
        if (raw.priority !== before.priority) {
          next.priority = raw.priority
          relayout = true
        }
      }
      // 只改 tags 是给待办整理检索线索，不算任务有新进展：保留原 updatedAt，免得旧事靠贴标签冲到「最近更新」前面。
      const tagsOnly = raw.tags !== undefined && raw.title === undefined && raw.note === undefined && raw.status === undefined && raw.priority === undefined
      next.updatedAt = tagsOnly ? before.updatedAt : now
      if (relayout) {
        draft.items.splice(index, 1)
        draft.items.splice(priorityBandInsertIndex(draft.items, next.status, next.priority), 0, next)
      } else {
        draft.items[index] = next
      }
      return next
    })
  }

  function remove(id) {
    return mutate((draft) => {
      const index = draft.items.findIndex((row) => row.id === id)
      if (index < 0) throw Object.assign(new Error('找不到这条待办：' + id), { statusCode: 404 })
      const [removed] = draft.items.splice(index, 1)
      return removed
    })
  }

  /**
   * 手动拖拽：放到 status 分组里 beforeId 的前面；beforeId 为 null 表示放到该组末尾。
   * 拖拽是用户亲手定的顺序，所以这里不再按优先级重排；之后改优先级才会重新落位。
   */
  function reorder(id, raw = {}) {
    return mutate((draft, now) => {
      const index = draft.items.findIndex((row) => row.id === id)
      if (index < 0) throw Object.assign(new Error('找不到这条待办：' + id), { statusCode: 404 })
      const before = draft.items[index]
      let status = raw.status === undefined ? before.status : String(raw.status)
      if (!STATUSES.includes(status)) throw bad('未知状态：' + status)
      if (raw.beforeId && raw.beforeId === id) return before
      const item = { ...before, status, updatedAt: now }
      if (status === 'done' && before.status !== 'done') item.doneAt = now
      if (status !== 'done') delete item.doneAt
      draft.items.splice(index, 1)
      let at
      if (raw.beforeId) {
        const target = draft.items.findIndex((row) => row.id === raw.beforeId)
        if (target < 0) throw bad('找不到目标位置：' + raw.beforeId)
        if (draft.items[target].status !== status) throw bad('目标位置不在目标状态分组里')
        at = target
      } else {
        at = endOfStatusIndex(draft.items, status)
      }
      draft.items.splice(at, 0, item)
      return item
    })
  }

  function summary() {
    const counts = { doing: 0, todo: 0, blocked: 0, done: 0 }
    for (const row of state.items) counts[row.status]++
    return { total: state.items.length, unfinished: counts.doing + counts.todo + counts.blocked, counts }
  }

  return { file, dataDir, getState: () => state, add, patch, remove, reorder, summary }
}

export function formatContinueText(item) {
  const note = item.note && item.note.trim() ? item.note.trim() : '（没有备注）'
  return [
    `【继续待办】${item.title}`,
    `状态：${STATUS_LABEL[item.status] || item.status} ｜ 优先级：${PRIORITY_LABEL[item.priority] || item.priority}`,
    '备注 / 上下文：',
    note,
    `（待办 ID：${item.id}，来自待办面板）`,
    '请先看一眼备注里记的进度，接着往下做；如果缺什么信息，先问我。',
  ].join('\n')
}

/** ASCII 标签按词边界匹配，避免 ai 命中 mail、qq 命中 qqzone 之类误报；中文标签按子串匹配。 */
function tagInText(haystack, tag) {
  if (!haystack || !tag) return false
  haystack = String(haystack).toLowerCase()
  tag = String(tag).toLowerCase()
  if (!/^[a-z0-9](?:[a-z0-9 _-]*[a-z0-9])?$/.test(tag)) return haystack.includes(tag)
  let from = 0
  while (from <= haystack.length - tag.length) {
    const at = haystack.indexOf(tag, from)
    if (at < 0) return false
    const before = at > 0 ? haystack[at - 1] : ''
    const after = haystack[at + tag.length] || ''
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true
    from = at + 1
  }
  return false
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((block) => block && block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
}

/** 只取直接由人输入的用户消息，不把脚本、runtime-context 快照、工具回执当成用户在说话。 */
function recentHumanMessages(session, limit = RECENT_USER_TURNS) {
  if (!session || typeof session.snapshotEvents !== 'function') return []
  const events = session.snapshotEvents()
  if (!Array.isArray(events)) return []
  const out = []
  for (let i = events.length - 1; i >= 0 && out.length < limit; i--) {
    const event = events[i]
    if (event?.type !== 'user/message') continue
    const message = event.data
    if (message?.source?.kind !== 'user') continue
    const text = messageText(message).trim()
    if (!text) continue
    out.unshift({ id: typeof message.id === 'string' ? message.id : '', text })
  }
  return out
}

/**
 * 相关性：只挑带标签且未完成（doing/todo/blocked）的待办。
 * 命中会话工作目录里的项目名 > 命中最近人说的话；同级按待办最近更新排，最多 MAX_RELEVANT 条。
 */
export function rankRelevantTodos(items, { cwd = '', messages = [] } = {}) {
  const pathText = String(cwd || '').replace(/\\/g, '/').toLowerCase()
  const talkText = (Array.isArray(messages) ? messages : [])
    .map((message) => typeof message === 'string' ? message : String(message?.text || ''))
    .join('\n').toLowerCase()
  const hits = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.status === 'done') continue
    const tags = Array.isArray(item.tags) ? item.tags : []
    if (!tags.length) continue
    const matchedTags = []
    let inProject = false
    let inTalk = false
    for (const rawTag of tags) {
      const tag = String(rawTag || '').trim().toLowerCase()
      if (!tag) continue
      const projectHit = Boolean(pathText) && tagInText(pathText, tag)
      const talkHit = Boolean(talkText) && tagInText(talkText, tag)
      if (projectHit) inProject = true
      if (talkHit) inTalk = true
      if ((projectHit || talkHit) && !matchedTags.includes(tag)) matchedTags.push(tag)
    }
    if (!matchedTags.length) continue
    const updated = Date.parse(item.updatedAt)
    hits.push({ item, matchedTags, score: (inProject ? 4 : 0) + (inTalk ? 2 : 0), updated: Number.isFinite(updated) ? updated : 0 })
  }
  hits.sort((a, b) => b.score - a.score || b.updated - a.updated || String(a.item.id).localeCompare(String(b.item.id)))
  return hits.slice(0, MAX_RELEVANT)
}

/** 给 systemPrompt.context 用的隐藏文本；没有相关待办时返回空串，宿主就不会生成空的待办快照。 */
export function formatRelevantContext(matches) {
  if (!Array.isArray(matches) || !matches.length) return ''
  const lines = [
    '【待办面板 · 相关未完事项】',
    '下面是从你和用户的共享待办池里，按当前项目或最近对话命中标签后挑出的最多 2 条未完成待办，供你接续上下文。这是内部参考：不要主动催用户，也不要在无关时复述；如果当前确实在做其中某条，先读备注里的进度再接着做，有进展、卡点或做完时用 todo_board_update 写回。',
  ]
  matches.slice(0, MAX_RELEVANT).forEach((hit, index) => {
    const item = hit.item
    const tags = Array.isArray(hit.matchedTags) && hit.matchedTags.length ? hit.matchedTags : (item.tags || [])
    const rawNote = typeof item.note === 'string' ? item.note.trim() : ''
    const note = rawNote ? (rawNote.length > MAX_RECALL_NOTE ? rawNote.slice(0, MAX_RECALL_NOTE) + '…' : rawNote) : '（没有备注）'
    lines.push('', `${index + 1}. 【${STATUS_LABEL[item.status] || item.status}｜优先级${PRIORITY_LABEL[item.priority] || item.priority}】${item.title}`)
    lines.push(`   待办 ID：${item.id} ｜ 最近更新：${item.updatedAt || '未知'}`)
    if (tags.length) lines.push('   命中标签：' + tags.join('、'))
    lines.push('   备注 / 进度：' + note.replace(/\n/g, '\n   '))
  })
  return lines.join('\n')
}

function rememberClaimedMessage(claimedByAgent, payload) {
  const agent = payload?.agent
  const message = payload?.message
  if (!agent || typeof agent !== 'object' || message?.source?.kind !== 'user') return
  const text = messageText(message).trim()
  if (!text) return
  const id = typeof message.id === 'string' ? message.id : ''
  const turn = payload.turn
  const previous = claimedByAgent.get(agent)
  if (!previous || previous.turn !== turn) {
    claimedByAgent.set(agent, { turn, messages: [{ id, text }] })
    return
  }
  if (id && previous.messages.some((row) => row.id === id)) return
  previous.messages.push({ id, text })
  if (previous.messages.length > RECENT_USER_TURNS) previous.messages.splice(0, previous.messages.length - RECENT_USER_TURNS)
}

function registerRelevantContext(ctx, lib, claimedByAgent) {
  let warned = false
  const warnOnce = (error) => {
    if (warned) return
    warned = true
    console.warn('[todo-board] 相关待办上下文暂不可用：' + (error?.message || error))
  }
  try {
    if (typeof ctx.on === 'function') {
      ctx.on('agent/inbox/claimed', (payload) => {
        try { rememberClaimedMessage(claimedByAgent, payload) } catch (error) { warnOnce(error) }
      })
    }
    if (!ctx.systemPrompt || typeof ctx.systemPrompt.context !== 'function') {
      throw new Error('宿主没有提供 systemPrompt.context')
    }
    ctx.systemPrompt.context({
      name: 'todo-board:relevant',
      order: RELEVANT_CONTEXT_ORDER,
      required: true,
      interpolate: false,
      text(context) {
        try {
          const agent = context?.agent
          if (!agent || typeof agent !== 'object') return ''
          const session = agent.session
          const messages = recentHumanMessages(session, RECENT_USER_TURNS)
          const pending = claimedByAgent.get(agent)
          if (pending?.messages?.length) {
            for (const row of pending.messages) {
              if (row.id && messages.some((message) => message.id === row.id)) continue
              messages.push(row)
            }
            messages.splice(0, Math.max(0, messages.length - RECENT_USER_TURNS))
          }
          const cwd = session?.header?.cwd || ''
          return formatRelevantContext(rankRelevantTodos(lib.getState().items, { cwd, messages }))
        } catch (error) {
          warnOnce(error)
          return ''
        }
      },
    })
  } catch (error) {
    warnOnce(error)
  }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) { reject(bad('请求体太大')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(bad('JSON 格式不对')) }
    })
    req.on('error', reject)
  })
}

function findEdge() {
  const candidates = [
    process.env.TODO_BOARD_EDGE,
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  return candidates.find((p) => { try { return fs.existsSync(p) } catch { return false } }) || null
}

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {}
  const dataDir = config.dataDir || defaultDataDir()
  const lib = openLibrary(dataDir)
  const tokenFile = path.join(dataDir, 'window-token')
  let windowToken
  try { windowToken = fs.readFileSync(tokenFile, 'utf8').trim() } catch {}
  if (!/^[a-f0-9]{64}$/.test(windowToken || '')) {
    windowToken = crypto.randomBytes(32).toString('hex')
    fs.writeFileSync(tokenFile, windowToken, { encoding: 'utf8', mode: 0o600 })
  }
  const apiPrefix = '/todo-board/api'
  const winApiPrefix = '/todo-board/window-api'
  const pending = new Map()
  let template = null
  try { template = fs.readFileSync(path.join(HERE, 'window.html'), 'utf8') } catch (error) { console.warn('[todo-board] 小窗页面模板缺失：' + error.message) }

  function publicState() {
    return { version: 1, updatedAt: lib.getState().updatedAt, items: lib.getState().items, summary: lib.summary(), serverTime: nowIso() }
  }

  function createAction(itemId) {
    const item = lib.getState().items.find((row) => row.id === itemId)
    if (!item) throw Object.assign(new Error('找不到这条待办：' + itemId), { statusCode: 404 })
    if (pending.size > 50) {
      for (const [key, value] of pending) if (value.status !== 'pending') pending.delete(key)
    }
    const id = 'act_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex')
    pending.set(id, { id, itemId, item: structuredClone(item), at: Date.now(), status: 'pending' })
    return id
  }

  function nextPending() {
    const now = Date.now()
    for (const action of pending.values()) {
      if (action.status === 'pending') return action
      if (action.status === 'claimed' && now - action.at > 20000) { action.status = 'pending'; action.at = now; return action }
    }
    return null
  }

  async function handleApi(req, res, prefix, isWindow) {
    try {
      if (isWindow) {
        const supplied = req.headers['x-todo-window-token']
        const a = Buffer.from(typeof supplied === 'string' ? supplied : '')
        const b = Buffer.from(windowToken)
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return sendJson(res, 401, { ok: false, error: '小窗令牌无效，请从 DSH 待办面板重新打开小窗' })
      }
      const url = new URL(req.url || '/', 'http://todo-board.local')
      let sub = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : ''
      if (!sub.startsWith('/')) sub = '/' + sub
      const method = req.method || 'GET'
      const body = (method === 'POST' || method === 'PATCH' || method === 'PUT') ? await readJson(req) : {}

      if (method === 'GET' && sub === '/state') return sendJson(res, 200, { ok: true, ...publicState() })
      if (method === 'POST' && sub === '/items') {
        const { result: item } = lib.add(body)
        return sendJson(res, 200, { ok: true, item, ...publicState() })
      }
      let m = sub.match(/^\/items\/([^/]+)$/)
      if (m && method === 'PATCH') {
        const { result: item } = lib.patch(decodeURIComponent(m[1]), body)
        return sendJson(res, 200, { ok: true, item, ...publicState() })
      }
      if (m && method === 'DELETE') {
        const { result: item } = lib.remove(decodeURIComponent(m[1]))
        return sendJson(res, 200, { ok: true, removed: item.id, ...publicState() })
      }
      if (method === 'POST' && sub === '/reorder') {
        const { result: item } = lib.reorder(String(body.id || ''), body)
        return sendJson(res, 200, { ok: true, item, ...publicState() })
      }
      if (method === 'POST' && sub === '/window/open') {
        const edge = config.edgePath || findEdge()
        if (!edge) return sendJson(res, 500, { ok: false, error: '没找到 Microsoft Edge。请确认已安装 Edge，或在插件配置里填 edgePath。' })
        if (!template) return sendJson(res, 500, { ok: false, error: '小窗页面模板丢失：' + path.join(HERE, 'window.html') })
        let origin = ''
        try { origin = typeof ctx.webServer.getOrigin === 'function' ? ctx.webServer.getOrigin() : '' } catch {}
        if (!origin && typeof body.origin === 'string') origin = body.origin
        if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
          const host = req.headers.host || '127.0.0.1:53751'
          origin = 'http://' + host
        }
        const url = `${origin}/todo-board/window?token=${windowToken}`
        const profileDir = path.join(dataDir, 'edge-profile')
        fs.mkdirSync(profileDir, { recursive: true })
        const child = spawn(edge, [
          `--app=${url}`, '--window-size=470,840', '--window-position=80,60',
          '--user-data-dir=' + profileDir, '--no-first-run', '--no-default-browser-check',
          '--disable-features=msEdgeSidebarV2', '--app-window-size=470,840',
        ], { detached: true, stdio: 'ignore', windowsHide: false })
        child.on('error', (error) => console.warn('[todo-board] 小窗启动失败：' + error.message))
        child.unref()
        return sendJson(res, 200, { ok: true, launched: true, pid: child.pid })
      }
      if (method === 'POST' && sub === '/actions') {
        const actionId = createAction(String(body.itemId || ''))
        return sendJson(res, 200, { ok: true, actionId })
      }
      if (method === 'GET' && sub === '/actions/next') {
        return sendJson(res, 200, { ok: true, action: nextPending() })
      }
      m = sub.match(/^\/actions\/([^/]+)\/claim$/)
      if (m && method === 'POST') {
        const action = pending.get(decodeURIComponent(m[1]))
        if (!action) return sendJson(res, 404, { ok: false, error: '这条继续请求已失效，请再点一次' })
        if (action.status === 'pending' || (action.status === 'claimed' && Date.now() - action.at > 20000)) {
          action.status = 'claimed'; action.at = Date.now()
          return sendJson(res, 200, { ok: true, claimed: true, action })
        }
        return sendJson(res, 200, { ok: true, claimed: false, status: action.status })
      }
      m = sub.match(/^\/actions\/([^/]+)\/ack$/)
      if (m && method === 'POST') {
        const action = pending.get(decodeURIComponent(m[1]))
        if (!action) return sendJson(res, 200, { ok: true })
        if (body.ok === false) { action.status = 'failed'; action.error = String(body.error || '写入会话失败'); action.at = Date.now() }
        else { action.status = 'done'; action.at = Date.now() }
        return sendJson(res, 200, { ok: true })
      }
      m = sub.match(/^\/actions\/([^/]+)$/)
      if (m && method === 'GET') {
        const action = pending.get(decodeURIComponent(m[1]))
        if (!action) return sendJson(res, 404, { ok: false, error: '请求不存在或已过期' })
        return sendJson(res, 200, { ok: true, status: action.status, error: action.error || '' })
      }
      if (method === 'GET' && sub === '/health') return sendJson(res, 200, { ok: true, file: lib.file, version: 1 })
      return sendJson(res, 404, { ok: false, error: '接口不存在：' + method + ' ' + sub })
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500
      if (status >= 500) console.warn('[todo-board] api error: ' + (error?.stack || error))
      return sendJson(res, status, { ok: false, error: String(error?.message || error) })
    }
  }

  async function serveWindow(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://todo-board.local')
      const supplied = url.searchParams.get('token') || ''
      const a = Buffer.from(supplied)
      const b = Buffer.from(windowToken)
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.statusCode = 401
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        return res.end('小窗令牌无效，请从 DSH 的待办面板重新打开小窗。')
      }
      if (!template) { res.statusCode = 500; res.end('window.html missing'); return }
      const html = template.replaceAll('__TODO_WINDOW_TOKEN__', windowToken)
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('referrer-policy', 'no-referrer')
      res.end(html)
    } catch (error) {
      res.statusCode = 500
      res.end('小窗页面加载失败：' + String(error?.message || error))
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: apiPrefix, handler: (req, res) => handleApi(req, res, apiPrefix, false) }), 'todo-board: api')
  // 小窗来自 Edge 的 --app 窗口，没有 DSH 的同源会话；这条前缀必须对宿主鉴权匿名，
  // 由 handleApi 第一件事自己校验 x-todo-window-token（常量时间比较）。
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: winApiPrefix, auth: 'anonymous', handler: (req, res) => handleApi(req, res, winApiPrefix, true) }), 'todo-board: window api')
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/todo-board/window', auth: 'anonymous', handler: serveWindow }), 'todo-board: window page')

  registerTools(ctx, lib)
  if (config.relevantContext !== false) {
    const claimedByAgent = new WeakMap()
    registerRelevantContext(ctx, lib, claimedByAgent)
  }
  try { ctx.logger?.info?.('[todo-board] ready: ' + lib.file) } catch {}
  return { lib }
}

function registerTools(ctx, lib) {
  const statusDesc = 'doing=进行中，todo=待办，blocked=已阻塞/搁置，done=已完成'
  const priorityDesc = 'high=高，medium=中，low=低'
  const defs = [
    {
      name: 'todo_board_list',
      description: '列出全局待办池里的待办（跨会话持久保存，和 DSH 左侧「待办」面板、桌面待办小窗是同一份数据）。可按状态/优先级/文字（标题、备注、标签）筛选。用户说「帮我记一下/看看还有哪些没做完/更新待办」时使用。',
      parameters: { type: 'object', additionalProperties: false, properties: {
        status: { type: 'string', enum: ['doing', 'todo', 'blocked', 'done'], description: '只列这个状态（可选）' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'], description: '只列这个优先级（可选）' },
        query: { type: 'string', description: '标题、备注或标签包含这段文字（可选）' },
      } },
      output: { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, file: { type: 'string' }, summary: { type: 'object' }, items: { type: 'array' } }, required: ['ok', 'items'] }, render(args, value) { return [{ type: 'text', text: renderList(value) }] } },
      execute(args = {}) {
        let items = lib.getState().items
        if (args.status) items = items.filter((row) => row.status === args.status)
        if (args.priority) items = items.filter((row) => row.priority === args.priority)
        if (args.query) { const q = String(args.query).toLowerCase(); items = items.filter((row) => (row.title + '\n' + row.note + '\n' + (row.tags || []).join(' ')).toLowerCase().includes(q)) }
        return { ok: true, file: lib.file, summary: lib.summary(), items }
      },
    },
    {
      name: 'todo_board_add',
      description: '往全局待办池新增一条待办（持久保存，跨会话不丢，和左侧「待办」面板是同一份数据）。用户说「帮我记个待办/提醒我别忘了…/加一条任务」时使用。status 默认 todo；priority 默认 medium。给需要在以后会话里接续的待办加 tags（项目名/关键词）：新开会话或续写时，落到同一项目或聊到相关词，会自动把最相关的 1–2 条未完成待办带进你的系统上下文。',
      parameters: { type: 'object', additionalProperties: false, properties: {
        title: { type: 'string', description: '待办标题（一句话）' },
        note: { type: 'string', description: '备注/上下文：做到哪、卡在哪、下一步是什么（可选）' },
        status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'], description: statusDesc + '（可选，默认 todo）' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'], description: priorityDesc + '（可选，默认 medium）' },
        tags: { type: 'array', items: { type: 'string' }, description: '项目名/关键词标签（可选，最多 20 个）。例如 ["dsh-world","星图"] 或 ["看课","学习通"]；写用户会自然提到的独特词，别写太泛的词。不填就不参与自动带出。' },
      }, required: ['title'] },
      output: { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, item: { type: 'object' }, summary: { type: 'object' } }, required: ['ok', 'item'] }, render(args, value) { const tags = value.item.tags?.length ? '，标签：' + value.item.tags.join('、') : ''; return [{ type: 'text', text: '已记入全局待办：' + value.item.title + '（' + STATUS_LABEL[value.item.status] + ' / ' + PRIORITY_LABEL[value.item.priority] + tags + '，ID ' + value.item.id + '）' }] } },
      execute(args = {}) { const { result: item, state } = lib.add(args); return { ok: true, file: lib.file, item, summary: lib.summary(), updatedAt: state.updatedAt } },
    },
    {
      name: 'todo_board_update',
      description: '更新全局待办池里的一条待办：改标题、备注、状态、优先级或 tags 标签。做到哪/卡在哪就把进展写进 note；完成一条传 status=done；重新打开传 status=todo/doing。只传要改的字段。',
      parameters: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', description: '待办 ID（来自 todo_board_list）' },
        title: { type: 'string' }, note: { type: 'string' },
        status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'], description: statusDesc },
        priority: { type: 'string', enum: ['high', 'medium', 'low'], description: priorityDesc },
        tags: { type: 'array', items: { type: 'string' }, description: '替换项目名/关键词标签（可选）；传 [] 清空，之后不再自动带出' },
      }, required: ['id'] },
      output: { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, item: { type: 'object' }, summary: { type: 'object' } }, required: ['ok', 'item'] }, render(args, value) { const tags = value.item.tags?.length ? '，标签：' + value.item.tags.join('、') : ''; return [{ type: 'text', text: '已更新待办：' + value.item.title + '（' + STATUS_LABEL[value.item.status] + ' / ' + PRIORITY_LABEL[value.item.priority] + tags + '）' }] } },
      execute(args = {}) { const { id, ...rest } = args; const { result: item, state } = lib.patch(String(id || ''), rest); return { ok: true, file: lib.file, item, summary: lib.summary(), updatedAt: state.updatedAt } },
    },
    {
      name: 'todo_board_reorder',
      description: '在全局待办池里移动一条待办的顺序或状态：放到 status 分组的 beforeId 前面；beforeId 省略/为 null 表示放到该分组末尾。',
      parameters: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', description: '要移动的待办 ID' },
        status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'], description: '目标状态分组' },
        beforeId: { type: ['string', 'null'], description: '放在哪条待办前面；null/省略=该组末尾' },
      }, required: ['id', 'status'] },
      output: { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, item: { type: 'object' } }, required: ['ok', 'item'] }, render(args, value) { return [{ type: 'text', text: '已移动待办：' + value.item.title + ' → ' + STATUS_LABEL[value.item.status] }] } },
      execute(args = {}) { const { result: item, state } = lib.reorder(String(args.id || ''), args); return { ok: true, file: lib.file, item, summary: lib.summary(), updatedAt: state.updatedAt } },
    },
    {
      name: 'todo_board_remove',
      description: '从全局待办池永久删除一条待办。只有用户明确要求删掉某条时才用；只是想标记做完请用 todo_board_update(status=done)。',
      parameters: { type: 'object', additionalProperties: false, properties: { id: { type: 'string', description: '要删除的待办 ID' } }, required: ['id'] },
      output: { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, removed: { type: 'string' } }, required: ['ok', 'removed'] }, render(args, value) { return [{ type: 'text', text: '已删除待办 ' + value.removed }] } },
      execute(args = {}) { const { result: item, state } = lib.remove(String(args.id || '')); return { ok: true, file: lib.file, removed: item.id, summary: lib.summary(), updatedAt: state.updatedAt } },
    },
  ]
  for (const def of defs) {
    try {
      if (typeof ctx.tools.register !== 'function') { console.warn('[todo-board] ctx.tools.register 不可用，跳过工具 ' + def.name); continue }
      ctx.tools.register(def)
    } catch (error) { console.warn('[todo-board] 注册工具 ' + def.name + ' 失败：' + (error?.message || error)) }
  }
}

function renderList(value) {
  if (!value.items || value.items.length === 0) return '全局待办池里没有符合条件的待办。'
  const lines = ['全局待办池（未完成 ' + value.summary.unfinished + ' / 共 ' + value.summary.total + '）：']
  for (const status of STATUSES) {
    const rows = value.items.filter((row) => row.status === status)
    if (!rows.length) continue
    lines.push('', '【' + STATUS_LABEL[status] + '】')
    rows.forEach((row, index) => {
      lines.push(`${index + 1}. [${PRIORITY_LABEL[row.priority]}] ${row.title}  (id: ${row.id})`)
      if (row.tags?.length) lines.push('   标签：' + row.tags.join('、'))
      if (row.note) lines.push('   备注：' + row.note.replace(/\n/g, '\n   '))
    })
  }
  return lines.join('\n')
}

export const __internals = { STATUSES, PRIORITIES, STATUS_LABEL, PRIORITY_LABEL, normalizeState, formatContinueText, findEdge, cleanTags, tagInText, messageText, recentHumanMessages, rankRelevantTodos, formatRelevantContext, rememberClaimedMessage }
