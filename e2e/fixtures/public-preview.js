// Synthetic content and local interactions only. No Gemini requests.
const titles = [
  '京都三日散步路线', '整理读书笔记', '咖啡豆的烘焙程度', '设计系统的颜色规范',
  '每周训练安排', '写一封简短的邀请函', '旅行摄影构图练习', '浏览器扩展测试计划',
  '东京的独立书店', '如何养护室内绿植', '海边徒步装备清单', '数据可视化建议',
  '家庭晚餐菜单', '学习日语的入门方法', '周末城市漫步', '整理会议纪要',
  '复古相机选购指南', '如何制作冷萃咖啡', '书房照明方案', '燕麦面包配方',
  '小型网站性能优化', '产品访谈问题', '春季露营路线', '跑步热身动作',
  '短篇小说大纲', '博物馆参观指南', '音乐节行程安排', '整理照片档案', '年度阅读清单',
]
const links = [...document.querySelectorAll('a[data-conversation-id]')]
const questions = document.querySelectorAll('[data-testid=user-prompt-content] p')
const answers = document.querySelectorAll('[data-model-response-turn-id] p')
const prompts = ['第一次去京都，想用三天慢慢逛，有什么路线推荐？', '第二天想避开人群，几点出发比较好？', '如果下雨呢？']
const replies = [
  '建议按区域安排，每天留出一段没有计划的时间，沿途遇到喜欢的小店就进去看看。',
  '早上七点左右到岚山，先走竹林小径，再沿桂川散步。九点后可以找家河边的咖啡馆吃早餐，等第一波游客散去。',
  '可以把户外行程换成京都文化博物馆和附近的室内商店街。'
]
function show(index) {
  links.forEach((link, i) => {
    if (i === index) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
  questions.forEach((question, i) => {
    question.textContent = index ? [titles[index], '从哪里开始？', '还有什么要注意的？'][i] : prompts[i]
    answers[i].textContent = index ? ['这是一条用于验证历史列表切换的模拟回复。', '可以继续选择其他对话，检查当前行和标题是否同步。', '预览仅保留当前页面状态。'][i] : replies[i]
  })
  if (!index) {
    for (const line of ['第一天　东山与祇园，从清水寺沿二年坂走到八坂神社。', '第二天　岚山与桂川，清晨走竹林，午后去河边喝咖啡。', '第三天　哲学之道，从银阁寺附近出发，沿着水渠走到南禅寺。']) {
      const item = document.createElement('p')
      item.textContent = line
      answers[0].append(item)
    }
  }
  document.querySelector('[data-chat-scrollport]').scrollTop = 0
}
links.forEach((link, index) => {
  link.querySelector('bdi').textContent = titles[index]
  link.onclick = event => {
    event.preventDefault()
    if (location.protocol === 'https:') history.pushState(null, '', link.pathname)
    show(index)
  }
})
document.querySelector('form').onsubmit = event => event.preventDefault()
document.querySelector('[data-test-id=settings-and-help-button]').textContent = '搜索　⌕'
document.querySelector('aside footer button').textContent = '⚙　设置和帮助'
const avatar = document.querySelector('main button')
avatar.id = 'avatar'
avatar.textContent = 'R'
document.querySelectorAll('[data-testid=response-copy-button]').forEach(button => button.textContent = '⧉')
document.querySelectorAll('[data-testid=response-more-button]').forEach(button => button.textContent = '•••')
document.querySelectorAll('button').forEach(button => {
  button.type = 'button'
  button.title = '静态示意控件'
})
show(0)
