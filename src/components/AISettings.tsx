import { useState } from 'react'
import { X, Sparkles, ShieldCheck, Loader2, WandSparkles } from 'lucide-react'
import { useStore } from '../store/useStore'
import { CATALOG } from '../data/catalog'
import { clamp } from '../engine/geometry'

interface AIGenerated {
  name?: string
  width?: number
  height?: number
  depth?: number
  shelfCount?: number
  drawerCount?: number
  dividerCount?: number
  boardThickness?: number
  materialId?: string
}

/** 本地校验：所有 AI 生成的尺寸必须落在合理范围内，且不能覆盖用户已有柜体 */
function validateGenerated(raw: AIGenerated): AIGenerated {
  return {
    name: typeof raw.name === 'string' ? raw.name.slice(0, 30) : 'AI 生成柜体',
    width: clamp(Number(raw.width) || 1000, 200, 6000),
    height: clamp(Number(raw.height) || 2400, 200, 4000),
    depth: clamp(Number(raw.depth) || 600, 150, 1200),
    shelfCount: clamp(Math.round(Number(raw.shelfCount) || 3), 0, 12),
    drawerCount: clamp(Math.round(Number(raw.drawerCount) || 0), 0, 8),
    dividerCount: clamp(Math.round(Number(raw.dividerCount) || 0), 0, 8),
    boardThickness: clamp(Number(raw.boardThickness) || 18, 9, 25),
    materialId: typeof raw.materialId === 'string' ? raw.materialId : 'white',
  }
}

function extractJSON(text: string): AIGenerated {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI 未返回 JSON 数据')
  return JSON.parse(match[0]) as AIGenerated
}

export function AISettings({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const setAISettings = useStore((s) => s.setAISettings)
  const addCabinet = useStore((s) => s.addCabinet)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const [prompt, setPrompt] = useState('宽1800mm、高2400mm、深600mm的衣柜，左边两个抽屉，中间挂衣服，右边四层活动隔板')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (!project) return null
  const ai = project.ai

  const generate = async () => {
    if (!ai.endpoint || !ai.model) {
      setMessage('请先填写兼容 OpenAI 格式的 API 地址和模型名称。不填写 API 也能正常使用全部基础设计功能。')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch(ai.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.apiKey}` },
        body: JSON.stringify({
          model: ai.model,
          messages: [
            { role: 'system', content: '你是柜体设计助手。只输出 JSON，不要输出其他文字。字段：name,width,height,depth,shelfCount,drawerCount,dividerCount,boardThickness,materialId。单位为毫米。' },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
        }),
      })
      if (!res.ok) throw new Error(`API 返回 ${res.status}`)
      const data = await res.json()
      const text = data.choices?.[0]?.message?.content ?? JSON.stringify(data)
      const generated = validateGenerated(extractJSON(String(text)))
      addCabinet(CATALOG[0])
      setTimeout(() => {
        const id = useStore.getState().selectedCabinetId
        if (id) updateCabinet(id, {
          name: generated.name,
          width: generated.width,
          height: generated.height,
          depth: generated.depth,
          shelfCount: generated.shelfCount,
          drawerCount: generated.drawerCount,
          dividerCount: generated.dividerCount,
          boardThickness: generated.boardThickness,
          materialId: generated.materialId,
        })
      }, 0)
      setMessage(`已生成并本地校验：${generated.width}×${generated.height}×${generated.depth} mm`)
    } catch (e) {
      setMessage(`生成失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>AI 辅助设计</h2><button onClick={onClose}><X size={20} /></button></div>
        <div className="modal-body">
          <div className="ai-notice"><ShieldCheck size={17} /><span>AI 是可选功能。API Key 只保存在当前工程的本地数据中，不会写入代码，也不会自动上传工程。生成的尺寸一律经过本地规则校验。</span></div>
          <label className="field"><span>API 地址（OpenAI 兼容）</span><input placeholder="https://api.example.com/v1/chat/completions" value={ai.endpoint} onChange={(e) => setAISettings({ endpoint: e.target.value })} /></label>
          <div className="field-grid">
            <label className="field"><span>模型名称</span><input placeholder="gpt-4o-mini" value={ai.model} onChange={(e) => setAISettings({ model: e.target.value })} /></label>
            <label className="field"><span>API Key（可选）</span><input type="password" placeholder="sk-..." value={ai.apiKey} onChange={(e) => setAISettings({ apiKey: e.target.value })} /></label>
          </div>
          <label className="field"><span>描述你的需求</span><textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>
          <button className="btn primary full" disabled={busy} onClick={generate}>
            {busy ? <Loader2 size={16} className="spin" /> : <WandSparkles size={16} />} 生成柜体参数
          </button>
          {message && <div className="ai-message">{message}</div>}
          <div className="ai-example"><Sparkles size={14} /> 示例：帮我设计一个宽1800mm、高2400mm、深600mm的衣柜，左边两个抽屉，中间挂衣服，右边四层活动隔板。</div>
        </div>
      </div>
    </div>
  )
}
