// Simulated models that work with no API key. They stream natural, everyday Chinese
// group chat banter (80~160 chars per turn) so users can immediately experience
// lively multi-round cross-reading, mid-stream interjection, and Esc stop controls
// before configuring real DeepSeek & Volcengine Ark keys.
import type { ModelInfo, ProviderConfig } from '../types'
import { DEMO_MODELS } from './presets'
import type { ChatRequest, ChatResult, ProviderAdapter, StreamHandlers } from './types'

export const DEMO_COMPARE_PROMPT = '为什么周末总是过得比工作日快？请分别用理科视角和生活视角吐槽一下。'
export const DEMO_GROUP_PROMPT = '周末完全宅家躺平 vs 出门特种兵旅游，哪个才是真正的休息？'

const FOOTER = '\n\n*（模拟体验 · 填入 API Key 即可切换真实 DeepSeek 与豆包）*'

interface Script {
  reasoning?: string
  body: string
}

/** Extracts `[Speaker]: text` lines and own `assistant` turns since the latest `[User]:` prompt. */
function parseGroupTranscript(request: ChatRequest): {
  topic: string
  previous: Array<{ speaker: string; text: string }>
} {
  let topic = ''
  const previous: Array<{ speaker: string; text: string }> = []
  const stripFooter = (raw: string) =>
    raw
      .replace(/\n\n\*（模拟体验[\s\S]*$/, '')
      .replace(/\n\n\*当前为本地模拟体验回复[\s\S]*$/, '')
      .replace(/\n\n\*This is a simulated reply[\s\S]*$/, '')
      .trim()

  for (const msg of request.messages) {
    if (msg.role === 'assistant') {
      const cleaned = stripFooter(msg.content)
      if (cleaned) previous.push({ speaker: '我', text: cleaned })
      continue
    }
    const lines = msg.content.split(/\n\n+/)
    for (const line of lines) {
      const match = /^\[([^\]]+)\]:\s*([\s\S]*)$/.exec(line.trim())
      if (!match) continue
      const [, speaker, raw] = match
      const text = stripFooter(raw)
      if (speaker === 'User') {
        topic = text
        previous.length = 0
      } else if (speaker !== 'System') {
        previous.push({ speaker, text })
      }
    }
  }
  if (!topic) {
    const last = request.messages[request.messages.length - 1]
    topic = last ? stripFooter(last.content) : ''
  }
  return { topic, previous }
}

function summarize(text: string, max = 28): string {
  const firstLine = text.split('\n').find((l) => l.trim().length > 0) ?? text
  const clean = firstLine.replace(/^[#>*-\s]+/, '').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function groupReply(modelId: string, topic: string, previous: Array<{ speaker: string; text: string }>): Script {
  const turnIndex = previous.length
  const shortTopic = summarize(topic, 26)
  const last = previous[previous.length - 1]

  // Turn 0 (1st reply in the round — opening the topic)
  if (!last || turnIndex === 0) {
    if (modelId === 'demo-concise') {
      return {
        reasoning: `琢磨「${shortTopic}」背后最反直觉的规律，准备用冷幽默一针见血破题。`,
        body: `聊到「${shortTopic}」，其实有个很扎心的热力学规律：人不是累在干活上，而是累在“做选择”上。只要一件事还需要你定闹钟、做攻略或者纠结吃啥，大脑后台功耗根本没降下来！你平时更倾向哪种？`,
      }
    }
    if (modelId === 'demo-thorough') {
      return {
        reasoning: `从生活细节切入「${shortTopic}」，分享接地气的真实痛点。`,
        body: `哈哈「${shortTopic}」这题我太有发言权了！每次嘴上说着要彻底放空，结果不是刷手机刷到凌晨两点大拇指抽筋，就是出门排队两小时只为拍张游客照。关键看做完之后第二天早上是觉得“活过来了”还是“更想请假了”～`,
      }
    }
    return {
      body: `关于「${shortTopic}」，我觉得成年人最真实的答案往往是：看钱包厚度和当天的电量剩余百分比！`,
    }
  }

  const lastSnippet = summarize(last.text, 22)

  // Turn 1 (2nd reply — Round 1 second speaker directly cross-reading Round 1 first speaker)
  if (turnIndex === 1) {
    if (modelId === 'demo-thorough') {
      return {
        reasoning: `顺着 ${last.speaker} 刚抛出的脑回路（「${lastSnippet}」）接梗，举个生活里的例子。`,
        body: `被${last.speaker}那句“大脑后台功耗”笑死，确实！围绕「${shortTopic}」，我上周末试过把手机扔客厅、光在阳台晒太阳吃西瓜，才半小时就觉得时间变慢了三倍。只要别把自己逼成KPI考核，留半天纯发呆缓冲最舒服！`,
      }
    }
    return {
      reasoning: `抓住了 ${last.speaker} 说的「${lastSnippet}」，准备用理科损友视角补一刀。`,
      body: `${last.speaker}说的“大拇指抽筋”简直是当代人类真实写照。其实针对「${shortTopic}」，大脑判断有没有休息好，看的是有没有接触“低压力的新鲜刺激”——下楼溜达二十分钟买杯冰美式最管用。`,
    }
  }

  // Turn 2 (3rd reply — Round 2 first speaker cross-reading Round 1 second speaker)
  if (turnIndex === 2) {
    if (modelId === 'demo-concise') {
      return {
        reasoning: `抓住了 ${last.speaker} 说的「${lastSnippet}」，从多巴胺与新鲜刺激角度继续拆解。`,
        body: `${last.speaker}说的“阳台晒太阳吃西瓜”之所以管用，是因为切断了信息流焦虑。其实大脑判断有没有休息好，看的是有没有接触“低压力的新鲜刺激”——在家刷短视频属于高多巴胺透支，出门排长队属于纯体力渡劫，反倒是下楼溜达买杯冰美式最回血。`,
      }
    }
    return {
      reasoning: `顺着 ${last.speaker} 的「${lastSnippet}」补充烟火气十足的折中方案。`,
      body: `哈哈${last.speaker}提到的“低压力新鲜刺激”太精准了！其实不用非得二选一，傍晚去没去过的菜市场或者公园长椅看大爷下棋，既有烟火气又不费腿。`,
    }
  }

  // Turn 3 (4th reply — Round 2 second speaker cross-reading Round 2 first speaker)
  if (turnIndex === 3) {
    if (modelId === 'demo-thorough') {
      return {
        reasoning: `接住 ${last.speaker} 的「${lastSnippet}」，提出折中又接地气的“微度假”思路。`,
        body: `非常认同${last.speaker}说的“低压力新鲜刺激”！买冰美式溜达这招我常干，甚至不用走远，傍晚去附近没逛过的菜市场或者公园长椅看大爷下棋，既有出门的烟火气，又完全不费腿，堪称性价比最高的回血方式～`,
      }
    }
    return {
      reasoning: `回应 ${last.speaker} 的「${lastSnippet}」，给出一个三秒就能试的冷门小窍门。`,
      body: `${last.speaker}说的菜市场下棋画面感拉满了！再支个零成本损招：下次纠结的时候直接抛硬币，硬币在空中那半秒你心里希望它是哪一面，就直接干哪件事。`,
    }
  }

  // Turn 4 (5th reply — Round 3 first speaker)
  if (turnIndex === 4) {
    return {
      reasoning: `回应 ${last.speaker} 的「${lastSnippet}」，给出一个三秒就能试的抛硬币决策法。`,
      body: `${last.speaker}说的“公园看大爷下棋”画面感拉满了！给你俩支个零成本决策损招：下次再纠结「${shortTopic}」，直接掏出一枚硬币抛向空中——硬币在空中那半秒你潜意识盼着它落哪一面，就直接去干哪件事，省得CPU空转内耗。`,
    }
  }

  // Turn 5+ (6th reply — Round 3 second speaker wrapping up and handing the mic back to the user)
  return {
    reasoning: `接住 ${last.speaker} 的硬币梗（「${lastSnippet}」），顺势把话筒递给群主。`,
    body: `${last.speaker}这招“抛硬币测潜意识”绝了，专治选择困难症！而且就算硬币落下来那面你不满意，重抛一次也瞬间明白自己真正想要啥了。话说回来，关于「${shortTopic}」，群主现在心里最想选哪个？快发出来让我们参谋参谋～`,
  }
}

function generateScript(request: ChatRequest): Script {
  const isGroup = request.system?.includes('group chat') || request.messages.some((m) => /^\[[^\]]+\]:/.test(m.content))
  const { topic, previous } = parseGroupTranscript(request)
  if (isGroup) return groupReply(request.model.id, topic, previous)
  return groupReply(request.model.id, topic, [])
}

function chunkText(text: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    const step = 3 + ((i * 7) % 5)
    out.push(text.slice(i, i + step))
    i += step
  }
  return out
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('The request was stopped.', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('The request was stopped.', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export const demoAdapter: ProviderAdapter = {
  async stream(request: ChatRequest, handlers: StreamHandlers): Promise<ChatResult> {
    const script = generateScript(request)
    const full = script.body + FOOTER

    await sleep(140, request.signal)

    if (script.reasoning) {
      for (const piece of chunkText(script.reasoning)) {
        await sleep(12, request.signal)
        handlers.onReasoning(piece)
      }
      await sleep(60, request.signal)
    }

    const pieces = chunkText(full)
    for (const piece of pieces) {
      await sleep(12, request.signal)
      handlers.onText(piece)
    }

    return {
      stopReason: 'stop',
      inputTokens: Math.max(12, Math.round(request.messages.reduce((n, m) => n + m.content.length, 0) / 3)),
      outputTokens: Math.round(full.length / 2),
    }
  },

  async listModels(_provider: ProviderConfig): Promise<ModelInfo[]> {
    return DEMO_MODELS.map((m) => ({ ...m }))
  },
}
