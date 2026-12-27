window.__ModuleLoader__.load({
  id: 'dsh-todo-board',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useCallback, useRef } = React
    const h = React.createElement

    const API = '/todo-board/api'
    const STATUSES = ['doing', 'todo', 'blocked', 'done']
    const PRIORITIES = ['high', 'medium', 'low']
    const STATUS_LABEL = { doing: '进行中', todo: '待办', blocked: '已阻塞 / 搁置', done: '已完成' }
    const STATUS_HINT = { doing: '手上正在推进的', todo: '记下来、还没开始的', blocked: '等别人 / 等条件，先放一放', done: '做完了，收进来' }
    const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' }
    const PRIORITY_NEXT = { high: 'medium', medium: 'low', low: 'high' }

    const CSS = `
.tb-scroll { height: 100%; overflow: auto; box-sizing: border-box; color: var(--dsw-alias-label-primary, #222); background:
  radial-gradient(900px 420px at 88% -8%, color-mix(in srgb, #f08a55 12%, transparent), transparent 68%),
  radial-gradient(700px 380px at -5% 18%, color-mix(in srgb, #6aa7ff 8%, transparent), transparent 70%);
  scrollbar-gutter: stable; }
.tb-wrap { max-width: 960px; margin: 0 auto; padding: 34px 30px 56px; box-sizing: border-box; }
.tb-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.tb-kicker { display: flex; align-items: center; gap: 9px; font-size: 11px; letter-spacing: .14em; font-weight: 700; color: #d66936; text-transform: uppercase; }
.tb-kicker-dot { width: 6px; height: 6px; border-radius: 50%; background: #ea7c45; box-shadow: 0 0 0 4px color-mix(in srgb, #ea7c45 16%, transparent); }
.tb-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tb-btn { font: inherit; color: var(--dsw-alias-label-primary, #222); background: var(--dsw-alias-bg-layer-1, transparent); border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.28)); border-radius: 11px; padding: 8px 12px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 13px; line-height: 1.2; transition: transform .12s ease, border-color .15s ease, background .15s ease, opacity .15s ease; user-select: none; }
.tb-btn:hover { border-color: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 65%, transparent); background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, #888 10%, transparent)); }
.tb-btn:active { transform: translateY(1px); }
.tb-btn:focus-visible, .tb-task input:focus-visible, .tb-task textarea:focus-visible, .tb-task select:focus-visible, .tb-composer input:focus-visible, .tb-composer textarea:focus-visible { outline: 2px solid #e17a48; outline-offset: 2px; }
.tb-btn:disabled { opacity: .5; cursor: default; transform: none; }
.tb-btn.primary { background: #e17a48; border-color: #e17a48; color: #fff; font-weight: 650; box-shadow: 0 4px 14px color-mix(in srgb, #e17a48 26%, transparent); }
.tb-btn.primary:hover { background: #d96934; border-color: #d96934; }
.tb-btn.icon { padding: 8px; width: 36px; height: 36px; }
.tb-btn.ghost-danger:hover { color: #d95757; border-color: color-mix(in srgb, #d95757 45%, transparent); background: color-mix(in srgb, #d95757 8%, transparent); }
.tb-hero { margin-top: 16px; display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
.tb-title { margin: 0; font-size: clamp(26px, 3.4vw, 36px); line-height: 1.22; font-weight: 760; letter-spacing: -.035em; }
.tb-title .accent { color: #dd7442; }
.tb-sub { margin: 10px 0 0; font-size: 13.5px; line-height: 1.65; color: var(--dsw-alias-label-secondary, #777); max-width: 520px; }
.tb-stamp { display: flex; align-items: center; gap: 11px; padding: 10px 14px 10px 11px; border-radius: 15px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25)); background: var(--dsw-alias-bg-layer-1, transparent); margin-bottom: 3px; }
.tb-stamp-ico { width: 34px; height: 34px; border-radius: 10px; background: color-mix(in srgb, #e17a48 14%, transparent); color: #dd7442; display: grid; place-items: center; }
.tb-stamp-num { font-size: 22px; line-height: 1; font-weight: 760; font-variant-numeric: tabular-nums; letter-spacing: -.03em; }
.tb-stamp-lab { font-size: 11px; color: var(--dsw-alias-label-secondary, #777); margin-top: 4px; }
.tb-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 24px; }
.tb-stat { position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px; padding: 15px 16px; border-radius: 16px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.22)); background: var(--dsw-alias-bg-layer-1, transparent); }
.tb-stat::after { content: ''; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--tone); opacity: .85; }
.tb-stat-ico { flex: none; width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; color: var(--tone); background: color-mix(in srgb, var(--tone) 13%, transparent); }
.tb-stat-num { font-size: 23px; line-height: 1; font-weight: 760; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
.tb-stat-lab { font-size: 11.5px; color: var(--dsw-alias-label-secondary, #777); margin-top: 4px; font-weight: 550; }
.tb-stat.orange { --tone: #e27945; } .tb-stat.blue { --tone: #4f8fea; } .tb-stat.amber { --tone: #d39538; }
.tb-progress { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-secondary, #777); padding: 0 3px; }
.tb-progress-track { flex: 1; height: 4px; border-radius: 99px; background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 14%, transparent); overflow: hidden; }
.tb-progress-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #ec9a68, #e17a48); transition: width .35s ease; }
.tb-composer { margin-top: 20px; padding: 12px; border-radius: 18px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25)); background: var(--dsw-alias-bg-layer-1, transparent); box-shadow: 0 10px 30px rgba(0,0,0,.045); transition: border-color .18s ease, box-shadow .18s ease; }
.tb-composer:focus-within { border-color: color-mix(in srgb, #e17a48 60%, var(--dsw-alias-border-l2, #999)); box-shadow: 0 10px 32px color-mix(in srgb, #e17a48 10%, transparent); }
.tb-add-row { display: flex; gap: 8px; align-items: center; }
.tb-add-input { flex: 1; min-width: 0; font: inherit; font-size: 15px; font-weight: 520; padding: 11px 10px; border: 0; outline: none; background: transparent; color: var(--dsw-alias-label-primary, #222); }
.tb-add-input::placeholder, .tb-composer textarea::placeholder { color: var(--dsw-alias-label-secondary, #888); opacity: .8; }
.tb-add-note { width: 100%; box-sizing: border-box; margin-top: 6px; resize: vertical; min-height: 58px; padding: 9px 10px; border-radius: 10px; border: 1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.3)); background: transparent; color: inherit; font: inherit; font-size: 12.5px; line-height: 1.55; outline: none; }
.tb-add-opts { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 9px; padding: 0 3px; flex-wrap: wrap; }
.tb-muted { font-size: 11.5px; color: var(--dsw-alias-label-secondary, #777); }
.tb-prio-pick { display: inline-flex; align-items: center; gap: 5px; }
.tb-mini-chip { font: inherit; font-size: 11px; font-weight: 650; padding: 4px 9px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary, #777); cursor: pointer; transition: all .12s ease; }
.tb-mini-chip:hover { background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 10%, transparent); }
.tb-mini-chip.on.high { color: #d95757; background: color-mix(in srgb, #d95757 12%, transparent); border-color: color-mix(in srgb, #d95757 28%, transparent); }
.tb-mini-chip.on.medium { color: #d58a25; background: color-mix(in srgb, #d9932c 13%, transparent); border-color: color-mix(in srgb, #d9932c 28%, transparent); }
.tb-mini-chip.on.low { color: #4a88d8; background: color-mix(in srgb, #4a88d8 12%, transparent); border-color: color-mix(in srgb, #4a88d8 26%, transparent); }
.tb-linkbtn { font: inherit; font-size: 11.5px; color: var(--dsw-alias-label-secondary, #777); background: transparent; border: 0; cursor: pointer; padding: 4px 5px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; }
.tb-linkbtn:hover { color: var(--dsw-alias-label-primary, #222); background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 10%, transparent); }
.tb-error { margin-top: 12px; padding: 10px 13px; border-radius: 11px; font-size: 12.5px; color: #c94c4c; background: color-mix(in srgb, #d95757 10%, transparent); border: 1px solid color-mix(in srgb, #d95757 25%, transparent); display: flex; align-items: center; gap: 8px; }
.tb-groups { margin-top: 25px; display: flex; flex-direction: column; gap: 18px; }
.tb-group { border-radius: 17px; border: 1px solid transparent; transition: background .15s ease, border-color .15s ease; }
.tb-group.can-drop { border-style: dashed; border-color: color-mix(in srgb, var(--tone) 34%, transparent); background: color-mix(in srgb, var(--tone) 4%, transparent); }
.tb-group-head { display: flex; align-items: center; gap: 9px; padding: 3px 4px 9px; width: 100%; box-sizing: border-box; background: transparent; border: 0; color: inherit; text-align: left; font: inherit; }
button.tb-group-head { cursor: pointer; border-radius: 9px; }
button.tb-group-head:hover { background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 6%, transparent); }
.tb-group-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tone) 14%, transparent); margin-left: 3px; flex: none; }
.tb-group-title { font-size: 13.5px; font-weight: 700; letter-spacing: -.01em; }
.tb-group-count { font-size: 11px; font-weight: 650; padding: 1px 7px; border-radius: 99px; color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, transparent); font-variant-numeric: tabular-nums; }
.tb-group-hint { font-size: 11px; color: var(--dsw-alias-label-secondary, #777); margin-left: 2px; }
.tb-group-chev { margin-left: auto; color: var(--dsw-alias-label-secondary, #777); transition: transform .18s ease; display: inline-flex; }
.tb-group-chev.open { transform: rotate(180deg); }
.tb-group.doing { --tone: #e27945; } .tb-group.todo { --tone: #4f8fea; } .tb-group.blocked { --tone: #d39538; } .tb-group.done { --tone: #6c9b7d; }
.tb-list { display: flex; flex-direction: column; gap: 7px; min-height: 4px; border-radius: 13px; }
.tb-empty { padding: 13px 15px; border-radius: 12px; border: 1px dashed color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 24%, transparent); color: var(--dsw-alias-label-secondary, #888); font-size: 12px; line-height: 1.5; }
.tb-drop-tail { display: none; text-align: center; padding: 9px; border-radius: 11px; border: 1px dashed color-mix(in srgb, var(--tone) 45%, transparent); color: var(--tone); font-size: 11.5px; background: color-mix(in srgb, var(--tone) 5%, transparent); }
.tb-group.can-drop .tb-drop-tail { display: block; }
.tb-task { position: relative; display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px 11px 8px; border-radius: 13px; background: var(--dsw-alias-bg-layer-1, transparent); border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.22)); transition: border-color .14s ease, box-shadow .16s ease, opacity .15s ease, transform .15s ease; box-shadow: 0 1px 1px rgba(0,0,0,.025); }
.tb-task:hover { border-color: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 42%, transparent); box-shadow: 0 4px 14px rgba(0,0,0,.045); }
.tb-task.dragging { opacity: .38; transform: scale(.992); }
.tb-task.drop-before { box-shadow: 0 -3px 0 -1px #e17a48, 0 4px 14px rgba(0,0,0,.045); border-color: color-mix(in srgb, #e17a48 50%, transparent); }
.tb-task.done .tb-task-title { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 70%, transparent); color: var(--dsw-alias-label-secondary, #777); }
.tb-task.done { background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #fff) 68%, transparent); }
.tb-grip { flex: none; align-self: stretch; display: flex; align-items: center; justify-content: center; width: 17px; color: var(--dsw-alias-label-secondary, #888); opacity: .38; cursor: grab; border-radius: 6px; }
.tb-grip:hover { opacity: .9; background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 10%, transparent); }
.tb-grip:active { cursor: grabbing; }
.tb-check { flex: none; margin-top: 1px; width: 19px; height: 19px; padding: 0; border-radius: 50%; border: 1.7px solid color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 55%, transparent); background: transparent; color: transparent; display: grid; place-items: center; cursor: pointer; transition: all .15s ease; }
.tb-check:hover { border-color: #e17a48; color: color-mix(in srgb, #e17a48 55%, transparent); transform: scale(1.06); }
.tb-check.on { background: var(--tone, #6c9b7d); border-color: var(--tone, #6c9b7d); color: #fff; }
.tb-task.doing { --tone: #e27945; } .tb-task.todo { --tone: #4f8fea; } .tb-task.blocked { --tone: #d39538; } .tb-task.done { --tone: #6c9b7d; }
.tb-task-main { flex: 1; min-width: 0; padding-top: 1px; }
.tb-task-title { font-size: 13.5px; font-weight: 580; line-height: 1.5; word-break: break-word; white-space: pre-wrap; }
.tb-task-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 5px; }
.tb-prio { font: inherit; font-size: 10.5px; font-weight: 700; line-height: 1.2; padding: 2px 8px; border-radius: 6px; border: 1px solid transparent; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: filter .12s ease, transform .12s ease; }
.tb-prio:hover { filter: brightness(1.08); transform: translateY(-1px); }
.tb-prio.high { color: #d55252; background: color-mix(in srgb, #d95757 12%, transparent); border-color: color-mix(in srgb, #d95757 20%, transparent); }
.tb-prio.medium { color: #c58122; background: color-mix(in srgb, #d9932c 13%, transparent); border-color: color-mix(in srgb, #d9932c 22%, transparent); }
.tb-prio.low { color: #4a82c9; background: color-mix(in srgb, #4a88d8 11%, transparent); border-color: color-mix(in srgb, #4a88d8 20%, transparent); }
.tb-prio-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.tb-task-note { margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary, #777); white-space: pre-wrap; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tb-task-actions { flex: none; display: flex; align-items: center; gap: 3px; opacity: .72; transition: opacity .15s ease; }
.tb-task:hover .tb-task-actions, .tb-task:focus-within .tb-task-actions { opacity: 1; }
.tb-act { font: inherit; border: 0; background: transparent; color: var(--dsw-alias-label-secondary, #777); width: 29px; height: 29px; border-radius: 8px; display: grid; place-items: center; cursor: pointer; transition: all .12s ease; }
.tb-act:hover { color: var(--dsw-alias-label-primary, #222); background: color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 12%, transparent); }
.tb-act.go { width: auto; padding: 0 9px; display: inline-flex; gap: 3px; color: #d66f3d; font-size: 11.5px; font-weight: 650; background: color-mix(in srgb, #e17a48 9%, transparent); }
.tb-act.go:hover { background: #e17a48; color: #fff; }
.tb-act.danger:hover { color: #d55252; background: color-mix(in srgb, #d95757 11%, transparent); }
.tb-edit { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.tb-edit input, .tb-edit textarea, .tb-edit select { font: inherit; font-size: 12.5px; color: var(--dsw-alias-label-primary, #222); background: var(--dsw-alias-bg-overlay, color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 8%, transparent)); border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3)); border-radius: 9px; padding: 8px 10px; box-sizing: border-box; outline: none; }
.tb-edit input { font-size: 13.5px; font-weight: 560; }
.tb-edit textarea { resize: vertical; min-height: 70px; line-height: 1.55; }
.tb-edit-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.tb-edit-row label { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--dsw-alias-label-secondary, #777); }
.tb-edit-btns { margin-left: auto; display: flex; gap: 6px; }
.tb-edit-btns .tb-btn { padding: 7px 13px; font-size: 12px; }
.tb-foot { margin-top: 24px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 11px; color: var(--dsw-alias-label-secondary, #888); padding: 0 3px; }
.tb-foot-left { display: inline-flex; align-items: center; gap: 6px; }
.tb-loading { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 90px 0; color: var(--dsw-alias-label-secondary, #777); font-size: 13px; }
.tb-spinner { width: 22px; height: 22px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--dsw-alias-label-secondary, #888) 22%, transparent); border-top-color: #e17a48; animation: tb-spin .8s linear infinite; }
@keyframes tb-spin { to { transform: rotate(360deg); } }
.tb-toast { position: fixed; right: 24px; bottom: 24px; z-index: 50; display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 12px; font-size: 12.5px; font-weight: 550; color: var(--dsw-alias-label-primary, #222); background: var(--dsw-alias-bg-layer-1, #fff); border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.3)); box-shadow: 0 10px 30px rgba(0,0,0,.16); animation: tb-rise .2s ease; max-width: min(420px, calc(100vw - 48px)); }
.tb-toast.err { color: #c94c4c; }
.tb-toast-ico { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; flex: none; color: #fff; background: #6c9b7d; }
.tb-toast.err .tb-toast-ico { background: #d95757; }
@keyframes tb-rise { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: translateY(0); } }
.tb-side-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; padding: 0 5px; box-sizing: border-box; border-radius: 99px; background: #e17a48; color: #fff; font-size: 10px; line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; }
@media (max-width: 720px) {
  .tb-wrap { padding: 24px 16px 44px; }
  .tb-stats { gap: 8px; }
  .tb-stat { padding: 12px 10px 12px 14px; gap: 8px; }
  .tb-stat-ico { width: 29px; height: 29px; border-radius: 9px; }
  .tb-stat-num { font-size: 20px; }
  .tb-group-hint { display: none; }
  .tb-task-actions { opacity: 1; }
}
@media (max-width: 480px) {
  .tb-stat-ico { display: none; }
  .tb-stamp { display: none; }
  .tb-add-opts > .tb-muted { display: none; }
  .tb-task { flex-wrap: wrap; }
  .tb-task-actions { width: 100%; justify-content: flex-end; margin-top: -4px; }
}
`

    const ICON_PATHS = {
      clipboard: ['M9 5h6 M9 3h6a2 2 0 0 1 2 2v0 M15 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2', 'M8.5 12l2.3 2.3L14.5 10', 'M8.5 17h4'],
      plus: ['M12 5v14', 'M5 12h14'],
      refresh: ['M20 11a8 8 0 1 0-2.35 5.7', 'M20 4v7h-7'],
      popout: ['M14 4h6v6', 'M20 4l-9 9', 'M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5'],
      edit: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z'],
      trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v6', 'M14 11v6'],
      play: ['M7 5l12 7-12 7Z'],
      check: ['M5 12.5l4.2 4.2L19 6.8'],
      x: ['M6 6l12 12', 'M18 6L6 18'],
      chevron: ['M6 9l6 6 6-6'],
      alert: ['M12 8v5', 'M12 16.5h.01', 'M10.3 3.8L2.6 17.1A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.9L13.7 3.8a2 2 0 0 0-3.4 0Z'],
      grip: ['M9 6h.01', 'M15 6h.01', 'M9 12h.01', 'M15 12h.01', 'M9 18h.01', 'M15 18h.01'],
      note: ['M4 5h16v14H4z', 'M8 9h8', 'M8 13h5'],
      flame: ['M12 22c4 0 7-2.7 7-7 0-3-2-5-3.5-7-1 2-1.8 2.7-2.5 3.2C13 8 11.5 5 9 3c0 2.2-1.2 4-2.5 5.6C5 10.5 5 12.3 5 15c0 4.3 3 7 7 7Z'],
      inbox: ['M4 5h16v14H4z', 'M4 13h4l1.5 2h5L16 13h4'],
      pause: ['M8 5v14', 'M16 5v14'],
      checkcircle: ['M21 12a9 9 0 1 1-4.2-7.6', 'M8.5 11.5l2.8 2.8L20 5.5'],
    }

    function Icon({ name, size = 16, fill = false }) {
      const paths = ICON_PATHS[name] || []
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: fill ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: fill ? 0 : 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        paths.map((d, i) => h('path', { key: i, d })))
    }

    async function api(method, path, body) {
      let response
      try {
        response = await fetch(API + path, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      } catch (error) {
        throw new Error('连不上待办服务：' + (error?.message || error))
      }
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || payload.ok === false) throw new Error(payload.error || ('请求失败（HTTP ' + response.status + '）'))
      return payload
    }

    function formatContinueText(item) {
      const status = STATUS_LABEL[item.status] || item.status
      const prio = PRIORITY_LABEL[item.priority] || item.priority
      const note = item.note && item.note.trim() ? item.note.trim() : '（没有备注）'
      return [
        '【继续待办】' + item.title,
        '状态：' + status + ' ｜ 优先级：' + prio,
        '备注 / 上下文：',
        note,
        '（待办 ID：' + item.id + '，来自待办面板）',
        '请先看一眼备注里记的进度，接着往下做；如果缺什么信息，先问我。',
      ].join('\n')
    }

    async function putIntoCurrentConversation(ctx, item) {
      // 这些是 DSH Client 的会话级服务。必须声明在 inject 里，Cordis 才会把服务挂到 ctx；
      // 也支持 ctx.get(...)，但这里按官方 QueueDock 的用法走 scope 上下文取 conversation。
      const workspace = ctx.get('uiWorkspace')
      const sessions = ctx.get('sessions')
      let id = workspace?.selection?.getSnapshot?.()?.sessionId
      if (!id) {
        // 兼容 selection 结构变化：取当前仍被主视图持有的会话。
        try {
          const byId = sessions?.list?.getSnapshot?.()?.byId || {}
          id = Object.keys(byId).find((key) => (byId[key]?.retainedBy?.mainView || 0) > 0)
        } catch {}
      }
      if (!id) throw new Error('当前还没有选中的会话，先打开一个会话再点「继续」')
      if (!workspace || !sessions) throw new Error('会话服务还没准备好，请稍后再试')
      const scoped = sessions.scope(id)
      if (!scoped) throw new Error('当前会话还没就绪，先在左侧点开它再试一次')
      // 优先从会话作用域拿 conversation：每个会话都有自己的输入框 store。
      const scopedConversation = typeof scoped.get === 'function' ? scoped.get('conversation') : undefined
      const conversation = scopedConversation || ctx.get('conversation')
      if (!conversation?.input) throw new Error('会话输入服务还没准备好，请稍后再试')
      const input = conversation.input.for(scoped)
      if (!input || typeof input.setDraft !== 'function') throw new Error('当前输入框暂时不可写，请稍后再试')
      let before = ''
      try { before = input.state?.getSnapshot?.()?.draft || '' } catch {}
      const marker = '（待办 ID：' + item.id + '，来自待办面板）'
      let text = before
      if (!before.includes(marker)) {
        const addition = formatContinueText(item)
        text = before.trim() ? before.replace(/\s+$/, '') + '\n\n' + addition : addition
        input.setDraft(text)
      }
      try { workspace.openSession(id) } catch (error) { console.warn('[todo-board] openSession failed', error) }
      setTimeout(() => { try { input.focus?.() } catch {} }, 80)
      return { already: before.includes(marker), title: item.title }
    }

    function Toast({ toast }) {
      if (!toast) return null
      return h('div', { className: 'tb-toast' + (toast.kind === 'error' ? ' err' : ''), role: 'status', 'aria-live': 'polite' },
        h('span', { className: 'tb-toast-ico' }, h(Icon, { name: toast.kind === 'error' ? 'alert' : 'check', size: 12 })),
        h('span', null, toast.message))
    }

    function TodoPage(props) {
      const ctx = props.pluginCtx
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState('')
      const [title, setTitle] = useState('')
      const [newPriority, setNewPriority] = useState('medium')
      const [newNote, setNewNote] = useState('')
      const [noteOpen, setNoteOpen] = useState(false)
      const [editingId, setEditingId] = useState(null)
      const [edit, setEdit] = useState({ title: '', note: '', status: 'todo', priority: 'medium' })
      const [dragId, setDragId] = useState(null)
      const [overId, setOverId] = useState(null)
      const [overGroup, setOverGroup] = useState(null)
      const [doneOpen, setDoneOpen] = useState(false)
      const [toast, setToast] = useState(null)
      const [opening, setOpening] = useState(false)
      const toastTimer = useRef(null)
      const stateRef = useRef(null)
      stateRef.current = data
      const busyRef = useRef(false)

      const showToast = useCallback((message, kind = 'ok') => {
        setToast({ message, kind })
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(null), 3200)
      }, [])
      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

      const refresh = useCallback(async (silent) => {
        try {
          const result = await api('GET', '/state')
          setData(result)
          setLoadError('')
        } catch (error) {
          if (!silent) setLoadError(String(error?.message || error))
        } finally { setLoading(false) }
      }, [])

      useEffect(() => {
        refresh(false)
        const timer = setInterval(() => { if (!document.hidden) refresh(true) }, 2200)
        const onChanged = () => refresh(true)
        const onVisible = () => { if (!document.hidden) refresh(true) }
        window.addEventListener('todo-board:changed', onChanged)
        document.addEventListener('visibilitychange', onVisible)
        return () => { clearInterval(timer); window.removeEventListener('todo-board:changed', onChanged); document.removeEventListener('visibilitychange', onVisible) }
      }, [refresh])

      const mutated = useCallback((result) => {
        setData(result)
        try { window.dispatchEvent(new Event('todo-board:changed')) } catch {}
      }, [])

      const run = useCallback(async (task, okMessage) => {
        if (busyRef.current) return
        busyRef.current = true
        try {
          const result = await task()
          if (result) mutated(result)
          if (okMessage) showToast(okMessage)
        } catch (error) {
          showToast(String(error?.message || error), 'error')
        } finally { busyRef.current = false }
      }, [mutated, showToast])

      const submitAdd = (event) => {
        if (event) event.preventDefault()
        const text = title.trim()
        if (!text) { showToast('先写一句要做什么', 'error'); return }
        run(async () => {
          const result = await api('POST', '/items', { title: text, note: newNote, status: 'todo', priority: newPriority })
          setTitle(''); setNewNote(''); setNoteOpen(false); setNewPriority('medium')
          return result
        }, '记下了')
      }

      const toggleDone = (item) => run(
        () => api('PATCH', '/items/' + encodeURIComponent(item.id), { status: item.status === 'done' ? 'todo' : 'done' }),
        item.status === 'done' ? '已重新打开' : '完成了一条'
      )

      const cyclePriority = (item) => {
        const next = PRIORITY_NEXT[item.priority]
        run(() => api('PATCH', '/items/' + encodeURIComponent(item.id), { priority: next }), '优先级：' + PRIORITY_LABEL[next])
      }

      const beginEdit = (item) => {
        setEditingId(item.id)
        setEdit({ title: item.title, note: item.note || '', status: item.status, priority: item.priority })
      }
      const saveEdit = (id) => {
        const text = edit.title.trim()
        if (!text) { showToast('标题不能为空', 'error'); return }
        run(async () => {
          const result = await api('PATCH', '/items/' + encodeURIComponent(id), { title: text, note: edit.note, status: edit.status, priority: edit.priority })
          setEditingId(null)
          return result
        }, '改好了')
      }
      const deleteItem = (item) => {
        if (typeof window.confirm === 'function' && !window.confirm('删除「' + item.title + '」？\n删除后找不回来。')) return
        run(async () => {
          const result = await api('DELETE', '/items/' + encodeURIComponent(item.id))
          if (editingId === item.id) setEditingId(null)
          return result
        }, '已删除')
      }
      const continueItem = (item) => run(async () => {
        const info = await putIntoCurrentConversation(ctx, item)
        showToast(info.already ? '这条已经在输入框里了，按回车发送' : '已写进当前会话输入框，按回车发送')
        return null
      })
      const openWindow = async () => {
        if (opening) return
        setOpening(true)
        try {
          const result = await api('POST', '/window/open', { origin: window.location.origin })
          showToast('已打开独立小窗' + (result.pid ? '' : ''))
        } catch (error) { showToast(String(error?.message || error), 'error') }
        finally { setOpening(false) }
      }
      const moveItem = (id, status, beforeId) => run(() => api('POST', '/reorder', { id, status, beforeId }))

      const dropBefore = (event, target) => {
        event.preventDefault(); event.stopPropagation()
        const id = dragId || event.dataTransfer?.getData('text/plain')
        setOverId(null); setOverGroup(null); setDragId(null)
        if (!id || id === target.id) return
        moveItem(id, target.status, target.id)
      }
      const dropTail = (event, status) => {
        event.preventDefault()
        const id = dragId || event.dataTransfer?.getData('text/plain')
        setOverId(null); setOverGroup(null); setDragId(null)
        if (!id) return
        moveItem(id, status, null)
      }

      if (loading) return h('div', { className: 'tb-scroll' }, [h('style', { key: 'css' }, CSS), h('div', { className: 'tb-loading', key: 'loading' }, [h('div', { className: 'tb-spinner', key: 's' }), h('span', { key: 't' }, '正在打开待办…')])])

      const items = Array.isArray(data?.items) ? data.items : []
      const counts = { doing: 0, todo: 0, blocked: 0, done: 0 }
      for (const item of items) counts[item.status]++
      const unfinished = counts.doing + counts.todo + counts.blocked
      const total = items.length
      const pct = total > 0 ? Math.round((counts.done / total) * 100) : 0

      const renderEditor = (item) => h('div', { className: 'tb-edit', key: 'edit' }, [
        h('input', { key: 'title', value: edit.title, maxLength: 300, placeholder: '待办标题', 'aria-label': '待办标题', onChange: (e) => setEdit((prev) => ({ ...prev, title: e.target.value })), onKeyDown: (e) => { if (e.key === 'Escape') setEditingId(null); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(item.id) } } }),
        h('textarea', { key: 'note', value: edit.note, maxLength: 4000, rows: 3, placeholder: '备注 / 上下文：做到哪了、卡在哪、下一步是什么…', 'aria-label': '备注和上下文', onChange: (e) => setEdit((prev) => ({ ...prev, note: e.target.value })), onKeyDown: (e) => { if (e.key === 'Escape') setEditingId(null) } }),
        h('div', { className: 'tb-edit-row', key: 'controls' }, [
          h('label', { key: 'st' }, '状态', h('select', { value: edit.status, 'aria-label': '状态', onChange: (e) => setEdit((prev) => ({ ...prev, status: e.target.value })) }, STATUSES.map((s) => h('option', { key: s, value: s }, STATUS_LABEL[s])))),
          h('label', { key: 'pr' }, '优先级', h('select', { value: edit.priority, 'aria-label': '优先级', onChange: (e) => setEdit((prev) => ({ ...prev, priority: e.target.value })) }, PRIORITIES.map((p) => h('option', { key: p, value: p }, PRIORITY_LABEL[p])))),
          h('div', { className: 'tb-edit-btns', key: 'btns' }, [
            h('button', { key: 'cancel', type: 'button', className: 'tb-btn', onClick: () => setEditingId(null) }, '取消'),
            h('button', { key: 'save', type: 'button', className: 'tb-btn primary', onClick: () => saveEdit(item.id) }, '保存'),
          ]),
        ]),
      ])

      const renderTask = (item) => {
        const done = item.status === 'done'
        const editing = editingId === item.id
        const cls = ['tb-task', item.status]
        if (dragId === item.id) cls.push('dragging')
        if (overId === item.id && dragId && dragId !== item.id) cls.push('drop-before')
        if (done) cls.push('done')
        return h('div', {
          key: item.id, className: cls.join(' '), 'data-id': item.id,
          draggable: !editing,
          onDragStart: (e) => { e.stopPropagation(); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.id); e.dataTransfer.setDragImage?.(e.currentTarget, 18, 18) } catch {} setDragId(item.id) },
          onDragEnd: () => { setDragId(null); setOverId(null); setOverGroup(null) },
          onDragOver: (e) => { if (!dragId || editing) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; if (overId !== item.id) setOverId(item.id); if (overGroup !== null) setOverGroup(null) },
          onDrop: (e) => dropBefore(e, item),
        }, editing ? [
          h('span', { key: 'grip', className: 'tb-grip' }, h(Icon, { name: 'grip', size: 15 })),
          renderEditor(item),
        ] : [
          h('span', { key: 'grip', className: 'tb-grip', title: '拖动调整顺序，或拖到别的状态分组', 'aria-hidden': 'true' }, h(Icon, { name: 'grip', size: 15 })),
          h('button', { key: 'check', type: 'button', className: 'tb-check' + (done ? ' on' : ''), role: 'checkbox', 'aria-checked': done, 'aria-label': done ? '重新打开这条待办' : '把这条标为完成', title: done ? '重新打开' : '标为完成', onClick: () => toggleDone(item) }, h(Icon, { name: 'check', size: 12 })),
          h('div', { key: 'main', className: 'tb-task-main' }, [
            h('div', { key: 'title', className: 'tb-task-title' }, item.title),
            h('div', { key: 'meta', className: 'tb-task-meta' }, [
              h('button', { key: 'prio', type: 'button', className: 'tb-prio ' + item.priority, title: '优先级：' + PRIORITY_LABEL[item.priority] + '（点击切换）', 'aria-label': '优先级' + PRIORITY_LABEL[item.priority] + '，点击切换', onClick: () => cyclePriority(item) }, [h('span', { key: 'dot', className: 'tb-prio-dot' }), h('span', { key: 't' }, PRIORITY_LABEL[item.priority] + '优先')]),
              item.note ? h('span', { key: 'nt', className: 'tb-muted', title: '有备注', style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, [h(Icon, { key: 'i', name: 'note', size: 11 }), h('span', { key: 't' }, '有备注')]) : null,
            ]),
            item.note ? h('div', { key: 'note', className: 'tb-task-note', title: item.note }, item.note) : null,
          ]),
          h('div', { key: 'actions', className: 'tb-task-actions' }, [
            done ? null : h('button', { key: 'go', type: 'button', className: 'tb-act go', title: '把这条待办和备注写进当前会话输入框（不自动发送）', onClick: () => continueItem(item) }, [h(Icon, { key: 'i', name: 'play', size: 11 }), h('span', { key: 't' }, '继续')]),
            h('button', { key: 'edit', type: 'button', className: 'tb-act', title: '编辑标题、备注、状态', 'aria-label': '编辑 ' + item.title, onClick: () => beginEdit(item) }, h(Icon, { name: 'edit', size: 14 })),
            h('button', { key: 'del', type: 'button', className: 'tb-act danger', title: '删除这条待办', 'aria-label': '删除 ' + item.title, onClick: () => deleteItem(item) }, h(Icon, { name: 'trash', size: 14 })),
          ]),
        ])
      }

      const STAT_META = { doing: { label: '进行中', icon: 'flame', cls: 'orange' }, todo: { label: '待办', icon: 'inbox', cls: 'blue' }, blocked: { label: '已阻塞 / 搁置', icon: 'pause', cls: 'amber' } }

      const activeGroups = ['doing', 'todo', 'blocked'].map((status) => {
        const rows = items.filter((item) => item.status === status)
        return h('section', { key: status, className: 'tb-group ' + status + (dragId ? ' can-drop' : '') + (overGroup === status ? ' is-over' : ''), 'aria-label': STATUS_LABEL[status] + '，' + rows.length + ' 条',
          onDragOver: (e) => { if (!dragId) return; e.preventDefault(); if (overGroup !== status) { setOverGroup(status); setOverId(null) } },
          onDrop: (e) => dropTail(e, status),
        }, [
          h('div', { key: 'head', className: 'tb-group-head' }, [
            h('span', { key: 'dot', className: 'tb-group-dot' }),
            h('span', { key: 'label', className: 'tb-group-title' }, STATUS_LABEL[status]),
            h('span', { key: 'count', className: 'tb-group-count' }, rows.length),
            h('span', { key: 'hint', className: 'tb-group-hint' }, STATUS_HINT[status]),
          ]),
          h('div', { key: 'list', className: 'tb-list' }, rows.length ? rows.map(renderTask) : [h('div', { key: 'empty', className: 'tb-empty' }, '这里还没有待办')]),
          h('div', { key: 'tail', className: 'tb-drop-tail' }, '拖到这里 → 放到「' + STATUS_LABEL[status] + '」末尾'),
        ])
      })

      const doneRows = items.filter((item) => item.status === 'done')
      const doneGroup = h('section', { key: 'done', className: 'tb-group done' + (dragId ? ' can-drop' : '') + (overGroup === 'done' ? ' is-over' : ''), 'aria-label': '已完成，' + doneRows.length + ' 条',
        onDragOver: (e) => { if (!dragId) return; e.preventDefault(); if (overGroup !== 'done') { setOverGroup('done'); setOverId(null) } },
        onDrop: (e) => dropTail(e, 'done'),
      }, [
        h('button', { key: 'head', type: 'button', className: 'tb-group-head', 'aria-expanded': doneOpen, onClick: () => setDoneOpen((v) => !v), title: doneOpen ? '收起已完成' : '展开已完成' }, [
          h('span', { key: 'dot', className: 'tb-group-dot' }),
          h('span', { key: 'label', className: 'tb-group-title' }, '已完成'),
          h('span', { key: 'count', className: 'tb-group-count' }, doneRows.length),
          h('span', { key: 'hint', className: 'tb-group-hint' }, STATUS_HINT.done),
          h('span', { key: 'chev', className: 'tb-group-chev' + (doneOpen ? ' open' : '') }, h(Icon, { name: 'chevron', size: 15 })),
        ]),
        dragId ? h('div', { key: 'tail', className: 'tb-drop-tail' }, '拖到这里 → 放进「已完成」') : null,
        doneOpen ? h('div', { key: 'list', className: 'tb-list', style: { marginTop: 4 } }, doneRows.length ? doneRows.map(renderTask) : [h('div', { key: 'empty', className: 'tb-empty' }, '还没有做完的待办。完成一条，它会收到这里。')]) : null,
      ])

      return h('div', { className: 'tb-scroll' }, [
        h('style', { key: 'css' }, CSS),
        h('div', { key: 'wrap', className: 'tb-wrap' }, [
          h('div', { key: 'top', className: 'tb-top' }, [
            h('div', { key: 'kick', className: 'tb-kicker' }, [h('span', { key: 'd', className: 'tb-kicker-dot' }), h('span', { key: 't' }, 'To-do · 全局待办池')]),
            h('div', { key: 'tools', className: 'tb-tools' }, [
              h('button', { key: 'refresh', type: 'button', className: 'tb-btn icon', title: '刷新', 'aria-label': '刷新待办', onClick: () => refresh(false) }, h(Icon, { name: 'refresh', size: 15 })),
              h('button', { key: 'win', type: 'button', className: 'tb-btn', title: '用 Edge 应用模式打开一个独立的待办小窗，可以和 DSH 并排摆着', onClick: openWindow, disabled: opening }, [h(Icon, { key: 'i', name: 'popout', size: 15 }), h('span', { key: 't' }, opening ? '正在打开…' : '独立小窗')]),
            ]),
          ]),
          h('div', { key: 'hero', className: 'tb-hero' }, [
            h('div', { key: 'left' }, [
              h('h1', { key: 'h', className: 'tb-title' }, ['把没做完的，', h('span', { key: 'a', className: 'accent' }, '放在看得见的地方'), '。']),
              h('p', { key: 'p', className: 'tb-sub' }, '不分会话，一直留着。左侧栏进来看，或者开个小窗放在桌面边上——你和我说的是同一份。'),
            ]),
            h('div', { key: 'stamp', className: 'tb-stamp', title: '未完成的待办数量', 'aria-label': '未完成 ' + unfinished + ' 条' }, [
              h('div', { key: 'i', className: 'tb-stamp-ico' }, h(Icon, { name: 'clipboard', size: 18 })),
              h('div', { key: 'txt' }, [h('div', { key: 'n', className: 'tb-stamp-num' }, unfinished), h('div', { key: 'l', className: 'tb-stamp-lab' }, '条还没做完')]),
            ]),
          ]),
          loadError ? h('div', { key: 'err', className: 'tb-error', role: 'alert' }, [h(Icon, { key: 'i', name: 'alert', size: 15 }), h('span', { key: 't' }, loadError), h('button', { key: 'r', type: 'button', className: 'tb-linkbtn', onClick: () => refresh(false), style: { marginLeft: 'auto' } }, '重试')]) : null,
          h('div', { key: 'stats', className: 'tb-stats' }, [
            ...['doing', 'todo', 'blocked'].map((status) => h('div', { key: status, className: 'tb-stat ' + STAT_META[status].cls }, [
              h('div', { key: 'i', className: 'tb-stat-ico' }, h(Icon, { name: STAT_META[status].icon, size: 17, fill: status === 'flame' })),
              h('div', { key: 't' }, [h('div', { key: 'n', className: 'tb-stat-num' }, counts[status]), h('div', { key: 'l', className: 'tb-stat-lab' }, STAT_META[status].label)]),
            ])),
            total > 0 ? h('div', { key: 'progress', className: 'tb-progress' }, [
              h('span', { key: 'txt' }, '已完成 ' + counts.done + ' / ' + total),
              h('div', { key: 'track', className: 'tb-progress-track' }, h('div', { key: 'fill', className: 'tb-progress-fill', style: { width: pct + '%' } })),
              h('span', { key: 'pct', style: { fontVariantNumeric: 'tabular-nums', minWidth: 28, textAlign: 'right' } }, pct + '%'),
            ]) : null,
          ]),
          h('form', { key: 'composer', className: 'tb-composer', onSubmit: submitAdd }, [
            h('div', { key: 'row', className: 'tb-add-row' }, [
              h('input', { key: 'in', className: 'tb-add-input', value: title, maxLength: 300, placeholder: '接下来要做什么？先记下来', 'aria-label': '新待办标题', onChange: (e) => setTitle(e.target.value) }),
              h('button', { key: 'add', type: 'submit', className: 'tb-btn primary', title: '添加到「待办」' }, [h(Icon, { key: 'i', name: 'plus', size: 15 }), h('span', { key: 't' }, '记下来')]),
            ]),
            noteOpen ? h('textarea', { key: 'note', className: 'tb-add-note', value: newNote, maxLength: 4000, rows: 2, placeholder: '备注 / 上下文（可选）：做到哪了、卡在哪、下一步是什么…', 'aria-label': '新待办备注', onChange: (e) => setNewNote(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitAdd(e) } }) : null,
            h('div', { key: 'opts', className: 'tb-add-opts' }, [
              h('div', { key: 'p', className: 'tb-prio-pick' }, [
                h('span', { key: 'lab', className: 'tb-muted', style: { marginRight: 3 } }, '优先级'),
                ...PRIORITIES.map((p) => h('button', { key: p, type: 'button', className: 'tb-mini-chip ' + p + (newPriority === p ? ' on' : ''), 'aria-pressed': newPriority === p, title: PRIORITIES_LABEL(p), onClick: () => setNewPriority(p) }, PRIORITY_LABEL[p])),
              ]),
              h('div', { key: 'r', style: { display: 'inline-flex', alignItems: 'center', gap: 8 } }, [
                h('span', { key: 'hint', className: 'tb-muted' }, '新待办默认进「待办」'),
                h('button', { key: 'note', type: 'button', className: 'tb-linkbtn', 'aria-expanded': noteOpen, onClick: () => setNoteOpen((v) => !v) }, [h(Icon, { key: 'i', name: 'note', size: 13 }), h('span', { key: 't' }, noteOpen ? '收起备注' : '加备注')]),
              ]),
            ]),
          ]),
          editingId && !items.some((item) => item.id === editingId) ? null : null,
          h('div', { key: 'groups', className: 'tb-groups' }, [...activeGroups, doneGroup]),
          h('div', { key: 'foot', className: 'tb-foot' }, [
            h('span', { key: 'l', className: 'tb-foot-left' }, [h(Icon, { key: 'i', name: 'clipboard', size: 12 }), h('span', { key: 't' }, '拖动卡片调整顺序 · 点优先级标签切换高 / 中 / 低 · 改优先级会自动挪到对应档位')]),
            h('span', { key: 'r' }, '自动保存 · 与智能体共用同一份'),
          ]),
        ]),
        h(Toast, { key: 'toast', toast }),
      ])
    }
    // 优先级 chip 的 title 用完整说明。
    function PRIORITIES_LABEL(p) { return '优先级：' + PRIORITY_LABEL[p] }

    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'sessions', 'conversation'],
      apply(ctx) {
        // 左侧栏入口（列表项）：点它由 DSH 自己调用 layout.selectPanel('todo-board')。
        const SidebarIcon = (props) => h('svg', { width: props?.size || 18, height: props?.size || 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }, [
          h('path', { key: 'a', d: 'M9 4.5h6' }),
          h('path', { key: 'b', d: 'M9 3h6a1.5 1.5 0 0 1 1.5 1.5v1h1A2.5 2.5 0 0 1 20 8v10.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5V8a2.5 2.5 0 0 1 2.5-2.5h1v-1A1.5 1.5 0 0 1 9 3Z' }),
          h('path', { key: 'c', d: 'm8 11.5 1.8 1.8 3.4-3.6' }),
          h('path', { key: 'd', d: 'M8 17h8' }),
        ])

        const SidebarTrailing = (props) => {
          const [count, setCount] = useState(null)
          useEffect(() => {
            let alive = true
            const load = async () => { try { const r = await api('GET', '/state'); if (alive) setCount(r?.summary?.unfinished ?? 0) } catch {} }
            load()
            const timer = setInterval(() => { if (!document.hidden) load() }, 2500)
            const changed = () => load()
            window.addEventListener('todo-board:changed', changed)
            return () => { alive = false; clearInterval(timer); window.removeEventListener('todo-board:changed', changed) }
          }, [])
          if (!count) return null
          return h('span', { className: 'tb-side-badge', 'aria-label': count + ' 条未完成待办', title: count + ' 条未完成' }, count > 99 ? '99+' : String(count))
        }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'todo-board', order: 24, label: () => '待办' }, SidebarIcon))
        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({ name: 'sidebar.panellist.trailing', id: 'todo-board' }, SidebarTrailing))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'todo-board' }, (props) => h(TodoPage, { ...props, pluginCtx: ctx })))

        // 独立小窗没有前端插件上下文，它点「继续」只往 Host 排队；这里轮询队列并代为写进当前会话输入框。
        let pumping = false
        const pump = async () => {
          if (pumping || document.hidden) return
          pumping = true
          let actionId = ''
          try {
            const next = await api('GET', '/actions/next')
            const action = next?.action
            if (!action?.id) return
            actionId = action.id
            const claimed = await api('POST', '/actions/' + encodeURIComponent(actionId) + '/claim', {})
            if (!claimed.claimed) return
            try {
              await putIntoCurrentConversation(ctx, action.item)
              await api('POST', '/actions/' + encodeURIComponent(actionId) + '/ack', { ok: true })
            } catch (error) {
              await api('POST', '/actions/' + encodeURIComponent(actionId) + '/ack', { ok: false, error: String(error?.message || error) }).catch(() => {})
            }
          } catch {} finally { pumping = false }
        }
        ctx.effect(() => {
          const timer = setInterval(pump, 1500)
          return () => clearInterval(timer)
        }, 'todo-board: continue pump')
      },
    }
  },
})
