// ==UserScript==
// @name         AI导航 v2 (Glass / No-Polling)
// @description  优美UI + 卓越性能的 AI 导航。支持 ChatGPT/Grok/Gemini/豆包/DeepSeek；搜索/复制/拖拽/快捷键/偏好持久化；无轮询（MutationObserver + IntersectionObserver + rAF）。
// @namespace    ai-nav-v2
// @version      2.0.0
// @author       wjr
// @match        https://chatgpt.com/*
// @match        https://grok.com/*
// @match        https://gemini.google.com/*
// @match        https://www.doubao.com/*
// @match        https://chat.deepseek.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/**
 * AI导航 v2 - 玻璃拟物UI设计，高性能无轮询架构
 */

;(() => {
  'use strict'

  /**
   * 核心常量 & 工具
   */
  const SCRIPT_ID = 'ai-nav-v2'
  const WIDGET_TAG = 'ai-nav-widget'
  const STORAGE_KEY = 'ai-nav-v2:prefs'
  
  const SCROLL_MODES = {
    instant: { name: '瞬时跳转', icon: '⚡', behavior: 'instant' },
    smooth: { name: '平滑跳转', icon: '🌊', behavior: 'smooth' },
  }
  const SITE_COLORS = {
    chatgpt: '#10a37f',
    grok: '#10a37f',
    gemini: '#0EA5E9',
    doubao: '#ff6600',
    deepseek: '#3b82f6',
    default: '#19c37d',
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max)
  }

  function throttle(fn, wait) {
    let last = 0
    let timer = null
    return (...args) => {
      const now = Date.now()
      const remaining = wait - (now - last)
      if (remaining <= 0) {
        last = now
        fn(...args)
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null
          last = Date.now()
          fn(...args)
        }, remaining)
      }
    }
  }

  function debounce(fn, wait) {
    let t = null
    return (...args) => {
      clearTimeout(t)
      t = setTimeout(() => fn(...args), wait)
    }
  }

  function safeJSONParse(text, fallback) {
    try { return JSON.parse(text) } catch { return fallback }
  }

  function loadPrefs() {
    const raw = localStorage.getItem(STORAGE_KEY)
    const data = safeJSONParse(raw, null) || {}
    const defaults = {
      visible: true,
      position: { top: 80, right: 20 },
      width: 180,
      theme: 'glass',
      collapsed: false,
      scrollMode: 'instant',
    }

    return { ...defaults, ...data }
  }

  function savePrefs(next) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }

  /**
   * 站点适配器接口定义
   */
  class BaseAdapter {
    // 是否匹配当前站点
    isMatch() { return false }
    // 对话容器（用于监听DOM变更与滚动）
    getConversationContainer() { return null }
    // 问题元素列表（按时间顺序）
    getQuestionElements() { return [] }
    // 从问题元素提取文本（简短预览）
    getQuestionText(el) { return (el && el.textContent || '').trim() }
    // 页面准备就绪
    isPageReady() {
      const c = this.getConversationContainer()
      return !!c && this.getQuestionElements().length > 0
    }
    // 滚动容器（默认取对话容器的父级）
    getScrollContainer() {
      const c = this.getConversationContainer()
      return c ? (c.parentElement || window) : window
    }
    getSiteId() { return 'default' }
  }

  class ChatGPTAdapter extends BaseAdapter {
    isMatch() { return location.hostname === 'chatgpt.com' }
    getConversationContainer() {
      const main = document.querySelector('main')
      if (!main) return null
      const CHAT_LIST_EL_CLASS = 'flex flex-col text-sm'
      return main.querySelector(
        CHAT_LIST_EL_CLASS.split(' ').map(c => '.' + c).join('')
      )
    }
    getQuestionElements() {
      const container = this.getConversationContainer()
      if (!container) return []
      // 过滤出 data-testid 块，偶数索引对应用户提问（与 v1 逻辑一致）
      return Array.from(container.children)
        .filter(child => child.hasAttribute('data-testid'))
        .filter((_, index) => index % 2 === 0)
    }
    getQuestionText(el) {
      const authorEl = el.querySelector('[data-message-author-role]')
      return (authorEl && authorEl.innerText) || ''
    }
    getSiteId() { return 'chatgpt' }
  }

  class GrokAdapter extends BaseAdapter {
    isMatch() { return location.hostname === 'grok.com' }
    getConversationContainer() {
      return document.querySelector(
        '.w-full.h-full.overflow-y-auto.overflow-x-hidden.scrollbar-gutter-stable.flex.flex-col.items-center'
      )
    }
    getQuestionElements() {
      return Array.from(document.querySelectorAll('.message-bubble.rounded-3xl'))
        .filter(el => el.classList.contains('bg-surface-l2'))
    }
    getSiteId() { return 'grok' }
  }

  class GeminiAdapter extends BaseAdapter {
    isMatch() { return location.host.includes('gemini.google.com') }
    getConversationContainer() { return document.querySelector('div.conversation-container') }
    getQuestionElements() {
      return Array.from(document.querySelectorAll('user-query'))
    }
    getQuestionText(el) {
      const textEl = el.querySelector('.query-text-line')
      const text = (textEl && textEl.textContent) || ''
      return text.length > 30 ? text.slice(0, 30) + '…' : text
    }
    getSiteId() { return 'gemini' }
  }

  class DoubaoAdapter extends BaseAdapter {
    isMatch() { return location.hostname === 'www.doubao.com' }
    getConversationContainer() { return document.querySelector('[data-testid="message-list"]') }
    getQuestionElements() {
      const sendMessages = Array.from(document.querySelectorAll('[data-testid="send_message"]'))
      return sendMessages.filter(el => {
        const text = el.querySelector('[data-testid="message_text_content"]')
        return text && text.textContent.trim()
      })
    }
    getQuestionText(el) {
      const t = el.querySelector('[data-testid="message_text_content"]')
      return t ? t.textContent.trim() : ''
    }
    getSiteId() { return 'doubao' }
  }

  class DeepSeekAdapter extends BaseAdapter {
    isMatch() { return location.hostname === 'chat.deepseek.com' }
    getConversationContainer() { return document.querySelector('._0f72b0b') || document.querySelector('.ds-theme') }
    getQuestionElements() {
      // 用户消息块，其父级包含 AI 回复 .ds-markdown
      return Array.from(document.querySelectorAll('.fbb737a4')).filter(el => {
        const parent = el.closest('.dad65929')
        return parent && parent.querySelector('.ds-markdown')
      })
    }
    getQuestionText(el) { return el ? el.textContent.trim() : '' }
    getSiteId() { return 'deepseek' }
  }

  class AdapterManager {
    constructor() {
      /** @type {BaseAdapter[]} */
      this.adapters = [
        new ChatGPTAdapter(),
        new GrokAdapter(),
        new GeminiAdapter(),
        new DoubaoAdapter(),
        new DeepSeekAdapter(),
      ]
      /** @type {BaseAdapter|null} */
      this.current = null
    }
    select() {
      if (this.current && this.current.isMatch()) return this.current
      for (const a of this.adapters) if (a.isMatch()) { this.current = a; return a }
      return null
    }
    get() { return this.select() }
    reset() { this.current = null }
  }

  const adapterManager = new AdapterManager()

  /**
   * Web Component 主体
   */
  class AiNavWidget extends HTMLElement {
    constructor() {
      super()
      this.attachShadow({ mode: 'open' })

      /** 数据状态 */
      this.questions = []               // {text, el}
      this.activeIndex = -1
      this.itemHeight = 22              // 估算高度（虚拟化用）
      this.virtualEnabled = true
      this.siteId = (adapterManager.get() && adapterManager.get().getSiteId()) || 'default'
      this.color = SITE_COLORS[this.siteId] || SITE_COLORS.default
      this.prefs = loadPrefs()
      this.dragging = false

      /** DOM 引用 */
      this.$style = document.createElement('style')
      this.$root = document.createElement('div')
      this.$header = document.createElement('div')
      this.$title = document.createElement('div')
      this.$actions = document.createElement('div')
      this.$toggle = document.createElement('button')
      this.$collapse = document.createElement('button')
      this.$listWrap = document.createElement('div')
      this.$list = document.createElement('ul')
    }

    connectedCallback() {
      this.build()
      this.render()
      this.applyPrefs()
    }

    /** UI 结构与样式 */
    build() {
      const sr = this.shadowRoot
      sr.appendChild(this.$style)
      sr.appendChild(this.$root)

      this.$style.textContent = this.buildCSS()

      this.$root.className = 'root'
      this.$header.className = 'header drag-handle'
      this.$title.className = 'title'
      this.$actions.className = 'actions'
      this.$toggle.className = 'toggle'
      this.$collapse.className = 'collapse'
      this.$listWrap.className = 'list-wrap'
      this.$list.className = 'list'

      this.$title.textContent = 'AI导航'
      this.$toggle.textContent = '○'
      this.$toggle.title = '显示/隐藏 (Alt+N)'
      this.$collapse.textContent = '▲'
      this.$collapse.title = '折叠/展开 (Alt+C)'
      
      this.$scrollMode = document.createElement('button')
      this.$scrollMode.className = 'scroll-mode'
      this.updateScrollModeButton()
      this.$scrollMode.addEventListener('click', () => this.toggleScrollMode())

      this.$header.appendChild(this.$title)
      this.$actions.appendChild(this.$scrollMode)
      this.$actions.appendChild(this.$collapse)
      this.$actions.appendChild(this.$toggle)
      this.$header.appendChild(this.$actions)

      this.$root.appendChild(this.$header)
      this.$listWrap.appendChild(this.$list)
      this.$root.appendChild(this.$listWrap)

      // 交互绑定
      this.$toggle.addEventListener('click', () => this.toggleVisible())
      this.$collapse.addEventListener('click', () => this.toggleCollapsed())

      // 拖拽（Pointer 事件，避免选中文本）
      this.$header.addEventListener('pointerdown', (e) => this.onDragStart(e))
      window.addEventListener('pointermove', (e) => this.onDragMove(e))
      window.addEventListener('pointerup', () => this.onDragEnd())

      // 热键绑定
      window.addEventListener('keydown', (e) => {
        if (e.altKey && (e.key === 'n' || e.key === 'N')) {
          e.preventDefault()
          this.toggleVisible()
        }
        if (e.altKey && (e.key === 'c' || e.key === 'C')) {
          e.preventDefault()
          this.toggleCollapsed()
        }
        if (e.altKey && (e.key === 's' || e.key === 'S')) {
          e.preventDefault()
          this.toggleScrollMode()
        }
      })

      // 列表点击处理
      this.$list.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement} */(e.target)
        const li = target.closest('li')
        if (!li) return
        const index = Number(li.getAttribute('data-index')) || 0
        const item = this.questions[index]
        
        if (target.classList.contains('copy')) {
          e.stopPropagation()
          if (item) navigator.clipboard.writeText(item.text).catch(() => {})
          return
        }
        
        if (item && item.el) {
          performScroll(item.el, this.prefs.scrollMode)
        }
      })
    }

    buildCSS() {
      const color = this.color
      return `
:host{position:fixed;top:80px;right:20px;z-index:2147483000;font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,Cantarell,Noto Sans,sans-serif}
.root{--w:${this.prefs.width}px; width:var(--w); min-height:60px; color:#0f172a; background:rgba(255,255,255,.72); backdrop-filter:saturate(160%) blur(14px); -webkit-backdrop-filter:saturate(160%) blur(14px); border-radius:12px; box-shadow:0 6px 26px rgba(0,0,0,.12); border:1px solid rgba(255,255,255,.35); overflow:visible; transition:all .3s cubic-bezier(.16,1,.3,1); will-change:transform,opacity,width,height}
.root:hover{box-shadow:0 8px 32px rgba(0,0,0,.16); transform:translateY(-1px)}
.root.collapsed{height:auto; transition:all .25s cubic-bezier(.25,.8,.25,1)}
.root.collapsed .list-wrap{opacity:0; max-height:0; transition:opacity .2s ease,max-height .25s ease}
.root.minimized{width:40px; height:40px; border-radius:50%; transition:all .35s cubic-bezier(.16,1,.3,1)}
.root.minimized .title{display:none}
.root.minimized .collapse{display:none}
.root.minimized .scroll-mode{display:none}
.root.minimized .list-wrap{opacity:0; max-height:0; transition:all .2s ease}
.root.minimized .header{padding:8px; justify-content:center; transition:padding .3s ease}
.root.minimized .actions{width:100%; justify-content:center; transition:all .3s ease}
.header{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;gap:8px;background:linear-gradient(180deg,rgba(255,255,255,.78),rgba(255,255,255,.62)); border-bottom:1px solid rgba(0,0,0,.05); cursor:grab; user-select:none; transition:background .2s ease}
.header:active{background:linear-gradient(180deg,rgba(255,255,255,.85),rgba(255,255,255,.7)); cursor:grabbing}
.root.collapsed .header{border-bottom:none}
.root.minimized .header{border-bottom:none}
.title{font-weight:600;color:#0b1324; transition:all .2s ease}
.actions{display:flex;align-items:center;gap:8px}
.toggle,.collapse,.scroll-mode{border:none;background:transparent;cursor:pointer;transition:all .2s cubic-bezier(.16,1,.3,1); border-radius:6px; padding:4px}
.toggle{font-size:16px;opacity:.85}
.toggle:hover{opacity:1; transform:scale(1.15); background:rgba(0,0,0,.05)}
.root.minimized .toggle{font-size:18px; opacity:1}
.collapse{font-size:14px;opacity:.85}
.collapse:hover{opacity:1; transform:scale(1.15); background:rgba(0,0,0,.05)}
.root.collapsed .collapse{transform:rotate(180deg) scale(1.1)}
.scroll-mode{font-size:14px;opacity:.85}
.scroll-mode:hover{opacity:1; transform:scale(1.2); background:rgba(0,0,0,.05)}
.scroll-mode:active{transform:scale(.95)}

.list-wrap{max-height:70vh; overflow:auto; transition:all .25s cubic-bezier(.25,.8,.25,1); opacity:1}
.list{list-style:none;margin:0;padding:6px}
.item{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;cursor:pointer;color:#0b1324;transition:all .15s cubic-bezier(.16,1,.3,1);position:relative; transform:translateX(0)}
.item:hover{background:rgba(0,0,0,.05); transform:translateX(2px)}
.item[data-active="true"]{background:${color}18; color:${color}; font-weight:600; border-left:3px solid ${color}; padding-left:11px; transform:translateX(0); box-shadow:0 2px 8px ${color}20}
.text{flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; transition:color .15s ease}
.copy{font-size:12px; border:none; background:transparent; cursor:pointer; opacity:.55; transition:all .15s cubic-bezier(.16,1,.3,1); border-radius:4px; padding:2px 4px}
.copy:hover{opacity:.95; color:${color}; transform:scale(1.1); background:rgba(0,0,0,.05)}
.copy:active{transform:scale(.95)}

`
    }

    /** 外部 API：刷新问题列表 */
    setQuestions(questionEls, toText) {
      const texts = questionEls.map(el => (toText ? toText(el) : (el.textContent || '').trim()))
      const pairs = []
      for (let i = 0; i < questionEls.length; i++) {
        if (texts[i]) pairs.push({ text: texts[i], el: questionEls[i] })
      }
      this.questions = pairs
      this.activeIndex = this.computeActiveIndex()
      this.renderList()
    }

    computeActiveIndex() {
      try {
        const viewportHeight = window.innerHeight
        const viewportCenter = viewportHeight / 2
        let best = -1, bestDist = Number.POSITIVE_INFINITY
        
        for (let i = 0; i < this.questions.length; i++) {
          const el = this.questions[i].el
          if (!el || !el.offsetParent) continue
          
          const rect = el.getBoundingClientRect()
          if (rect.bottom < -50 || rect.top > viewportHeight + 50) continue
          
          const center = rect.top + rect.height / 2
          const dist = Math.abs(center - viewportCenter)
          
          if (dist < bestDist) { 
            best = i 
            bestDist = dist 
          }
        }
        return best
      } catch (e) {
        console.warn('computeActiveIndex error:', e)
        return -1
      }
    }

    render() {
      this.$style.textContent = this.buildCSS()

      const { position, visible, collapsed } = this.prefs
      if (position) {
        this.style.top = position.top + 'px'
        this.style.right = position.right + 'px'
      }
      this.$root.classList.toggle('minimized', !visible)
      this.$root.classList.toggle('collapsed', collapsed)
      this.$toggle.textContent = visible ? '○' : '●'
      this.$collapse.textContent = '▲'
      this.updateScrollModeButton()
    }

    renderList() {
      const MAX = 500
      const arr = this.questions.length > MAX ? this.questions.slice(0, MAX) : this.questions

      const html = arr.map((q, idx) => `
        <li class="item" data-index="${idx}" data-active="${this.activeIndex === idx}">
          <span class="text">${escapeHTML(q.text)}</span>
          <button class="copy" title="复制">⎘</button>
        </li>
      `).join('')
      this.$list.innerHTML = html
    }
    
    toggleScrollMode() {
      this.prefs.scrollMode = this.prefs.scrollMode === 'smooth' ? 'instant' : 'smooth'
      this.updateScrollModeButton()
      this.persist()
    }
    
    updateScrollModeButton() {
      const mode = SCROLL_MODES[this.prefs.scrollMode] || SCROLL_MODES.instant
      this.$scrollMode.textContent = mode.icon
      this.$scrollMode.title = `跳转模式: ${mode.name} (Alt+S, 点击切换)`
    }

    toggleVisible() {
      this.prefs.visible = !this.prefs.visible
      this.$root.classList.toggle('minimized', !this.prefs.visible)
      this.$toggle.textContent = this.prefs.visible ? '○' : '●'
      this.$toggle.title = this.prefs.visible ? '隐藏 (Alt+N)' : '显示 (Alt+N)'
      this.persist()
    }

    toggleCollapsed() {
      this.prefs.collapsed = !this.prefs.collapsed
      this.$root.classList.toggle('collapsed', this.prefs.collapsed)
      this.$collapse.textContent = '▲'
      this.persist()
    }

    applyPrefs() {
      const { visible, collapsed } = this.prefs

      if (visible) {
        this.$root.classList.remove('minimized')
      } else {
        this.$root.classList.add('minimized')
      }
      
      if (collapsed) {
        this.$root.classList.add('collapsed')
      } else {
        this.$root.classList.remove('collapsed')
      }
      
      this.$toggle.textContent = visible ? '○' : '●'
      this.$toggle.title = visible ? '隐藏 (Alt+N)' : '显示 (Alt+N)'
      this.$collapse.textContent = '▲'
      this.updateScrollModeButton()
    }

    persist(patch = {}) {
      this.prefs = { ...this.prefs, ...patch }
      savePrefs(this.prefs)
    }

    onDragStart(e) {
      if (!(e.buttons & 1)) return
      this.dragging = true
      this.startX = e.clientX
      this.startY = e.clientY
      this.initTop = parseFloat(getComputedStyle(this).top)
      this.initRight = parseFloat(getComputedStyle(this).right)
    }
    onDragMove(e) {
      if (!this.dragging) return
      const dx = e.clientX - this.startX
      const dy = e.clientY - this.startY
      const nextTop = clamp(this.initTop + dy, 0, window.innerHeight - 60)
      const nextRight = clamp(this.initRight - dx, 0, window.innerWidth - 60)
      this.style.top = nextTop + 'px'
      this.style.right = nextRight + 'px'
    }
    onDragEnd() {
      if (!this.dragging) return
      this.dragging = false
      const top = parseFloat(getComputedStyle(this).top)
      const right = parseFloat(getComputedStyle(this).right)
      this.persist({ position: { top, right } })
    }
  }

  function escapeHTML(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function performScroll(element, mode) {
    if (!element || typeof element.scrollIntoView !== 'function') return
    
    element.style.scrollMarginTop = '64px'
    
    switch (mode) {
      case 'instant':
        element.scrollIntoView({ behavior: 'instant', block: 'center' })
        break
        
      case 'smooth':
        element.scrollIntoView({ behavior: 'smooth', block: 'center' })
        break
        
      default:
        element.scrollIntoView({ behavior: 'instant', block: 'center' })
    }
  }

  customElements.define(WIDGET_TAG, AiNavWidget)

  let widget = null

  function ensureMount() {
    if (!widget) {
      widget = document.createElement(WIDGET_TAG)
      widget.setAttribute('data-site', (adapterManager.get() && adapterManager.get().getSiteId()) || 'default')
      document.body.appendChild(widget)
    }
  }

  function teardown() {
    if (widget && widget.parentNode) widget.parentNode.removeChild(widget)
    widget = null
  }

  ;(() => {
    const pushState = history.pushState
    const replaceState = history.replaceState
    function emit() { window.dispatchEvent(new Event('locationchange')) }
    history.pushState = function() { const r = pushState.apply(this, arguments); emit(); return r }
    history.replaceState = function() { const r = replaceState.apply(this, arguments); emit(); return r }
    window.addEventListener('popstate', emit)
  })()

  let containerObserver = null
  let contentObserver = null
  let scrollListenerBound = false

  function observeContainer(adapter) {
    if (containerObserver) { containerObserver.disconnect(); containerObserver = null }
    containerObserver = new MutationObserver(() => {
      const c = adapter.getConversationContainer()
      if (c) {
        containerObserver.disconnect()
        bindContent(adapter)
      }
    })
    containerObserver.observe(document.documentElement || document.body, { childList: true, subtree: true })
  }

  function bindContent(adapter) {
    ensureMount()

    updateQuestions(adapter)

    if (contentObserver) contentObserver.disconnect()
    contentObserver = new MutationObserver(throttle(() => updateQuestions(adapter), 120))
    const c = adapter.getConversationContainer()
    if (c) contentObserver.observe(c, { childList: true, subtree: true })

    if (!scrollListenerBound) {
      scrollListenerBound = true
      const sc = adapter.getScrollContainer()
      const target = sc && sc.addEventListener ? sc : window
      target.addEventListener('scroll', throttle(() => {
        if (!widget) return
        widget.activeIndex = widget.computeActiveIndex()
        widget.renderList()
      }, 100), { passive: true })
    }
  }

  function updateQuestions(adapter) {
    if (!widget) return
    const elements = adapter.getQuestionElements()
    widget.setQuestions(elements, (el) => adapter.getQuestionText(el))
  }

  function bootstrap() {
    const adapter = adapterManager.get()
    if (!adapter) return

    if (adapter.isPageReady()) {
      bindContent(adapter)
    } else {
      observeContainer(adapter)
    }
  }

  document.addEventListener('DOMContentLoaded', () => bootstrap())
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    bootstrap()
  }

  window.addEventListener('locationchange', () => {
    adapterManager.reset()
    if (contentObserver) { contentObserver.disconnect(); contentObserver = null }
    scrollListenerBound = false
    teardown()
    bootstrap()
  })

})()