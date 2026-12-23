import { useEffect, useMemo, useState } from 'react'
import { X, Trash2, Layers, DoorOpen, PanelTop, Wrench, Type } from 'lucide-react'
import { useStore } from '../store/useStore'
import type { Cabinet, Vec3 } from '../types'

type PartKind = 'panel' | 'door' | 'drawer' | 'hardware' | 'annotation'

interface Row { kind: PartKind; id: string; label: string; meta: string }

const GROUP_META: Record<PartKind, { title: string; icon: React.ComponentType<{ size?: number }>; empty: string }> = {
  panel: { title: '板件', icon: PanelTop, empty: '没有板件' },
  door: { title: '门板', icon: DoorOpen, empty: '没有门板' },
  drawer: { title: '抽屉', icon: Layers, empty: '没有抽屉' },
  hardware: { title: '五金 / 结构件', icon: Wrench, empty: '没有五金' },
  annotation: { title: '文字说明', icon: Type, empty: '没有文字说明' },
}
const ORDER: PartKind[] = ['panel', 'door', 'drawer', 'hardware', 'annotation']

function sizeText(size: Vec3): string {
  return `${Math.round(size[0])}×${Math.round(size[1])}×${Math.round(size[2])}`
}

export function DeleteDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const cabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const removeItems = useStore((s) => s.removeItems)
  const removeCabinet = useStore((s) => s.removeCabinet)
  const showToast = useStore((s) => s.showToast)

  const cabinet: Cabinet | undefined = project?.cabinets.find((c) => c.id === cabinetId) ?? project?.cabinets[0]

  const [checked, setChecked] = useState<Set<string>>(() => {
    const init = new Set<string>()
    if (cabinet && selection && ORDER.includes(selection.kind as PartKind)) {
      init.add(`${selection.kind}:${selection.id}`)
    }
    return init
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const groups = useMemo(() => {
    if (!cabinet) return [] as Array<{ kind: PartKind; rows: Row[] }>
    const rows: Record<PartKind, Row[]> = {
      panel: cabinet.panels.map((p) => ({ kind: 'panel', id: p.id, label: p.name, meta: sizeText(p.size) })),
      door: cabinet.doors.map((d) => ({ kind: 'door', id: d.id, label: d.name, meta: d.isOpen ? '已打开' : `${Math.round(d.size[0])}×${Math.round(d.size[1])}` })),
      drawer: cabinet.drawers.map((d) => ({ kind: 'drawer', id: d.id, label: d.name, meta: `${Math.round(d.size[0])}×${Math.round(d.size[1])}` })),
      hardware: cabinet.hardware.map((h) => ({
        kind: 'hardware', id: h.id, label: h.name, meta: h.id.includes('-gen-') ? '结构生成' : sizeText(h.size),
      })),
      annotation: (cabinet.annotations ?? []).map((a) => ({ kind: 'annotation', id: a.id, label: a.text.trim() || '（未填写说明）', meta: a.visible ? '' : '已隐藏' })),
    }
    return ORDER.map((kind) => ({ kind, rows: rows[kind] }))
  }, [cabinet])

  if (!project || !cabinet) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal narrow" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head"><h2>删除</h2><button onClick={onClose}><X size={20} /></button></div>
          <div className="modal-body"><div className="field-note">当前工程没有柜体可删除。</div></div>
        </div>
      </div>
    )
  }

  const allKey = (kind: PartKind, rows: Row[]) => rows.map((r) => `${kind}:${r.id}`)
  const isGroupAll = (kind: PartKind, rows: Row[]) => rows.length > 0 && rows.every((r) => checked.has(`${kind}:${r.id}`))
  const isGroupSome = (kind: PartKind, rows: Row[]) => rows.some((r) => checked.has(`${kind}:${r.id}`))
  const toggleGroup = (kind: PartKind, rows: Row[]) => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (isGroupAll(kind, rows)) allKey(kind, rows).forEach((k) => next.delete(k))
      else allKey(kind, rows).forEach((k) => next.add(k))
      return next
    })
  }
  const toggleItem = (kind: PartKind, id: string) => {
    setChecked((prev) => {
      const next = new Set(prev)
      const k = `${kind}:${id}`
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }

  const selected: Array<{ kind: PartKind; id: string; label: string }> = []
  for (const g of groups) {
    for (const r of g.rows) {
      if (checked.has(`${g.kind}:${r.id}`)) selected.push({ kind: g.kind, id: r.id, label: r.label })
    }
  }

  const toast = (msg: string) => {
    showToast(msg)
    setTimeout(() => showToast(null), 2400)
  }

  const deleteSelected = () => {
    if (!selected.length) return
    removeItems(cabinet.id, selected.map(({ kind, id }) => ({ kind, id })))
    onClose()
    toast(`已删除 ${selected.length} 项，按 Ctrl+Z 可撤销`)
  }

  const deleteWhole = () => {
    if (!window.confirm(`确定删除整个柜体「${cabinet.name}」？此操作可撤销。`)) return
    removeCabinet(cabinet.id)
    onClose()
    toast('已删除整个柜体，按 Ctrl+Z 可撤销')
  }

  return (
    <div className="modal-backdrop delete-backdrop" onClick={onClose}>
      <div className="modal delete-modal" role="dialog" aria-label="删除部件或整个柜体" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>删除 · {cabinet.name}</h2>
          <button onClick={onClose} title="关闭"><X size={20} /></button>
        </div>
        <div className="modal-body">
          <div className="delete-summary">
            勾选要删除的<strong>部分结构</strong>（可整类全选或只删其中几项），然后点「删除所选」；也可以直接「删除整个柜体」。删除后都可用 <kbd>Ctrl+Z</kbd> 撤销。
          </div>

          {groups.map(({ kind, rows }) => {
            const meta = GROUP_META[kind]
            const Icon = meta.icon
            const checkedCount = rows.filter((r) => checked.has(`${kind}:${r.id}`)).length
            return (
              <div key={kind} className="delete-group" data-delete-group={kind}>
                <div className="delete-group-head">
                  <label>
                    <input type="checkbox" checked={isGroupAll(kind, rows)} disabled={!rows.length}
                      ref={(el) => { if (el) el.indeterminate = !isGroupAll(kind, rows) && isGroupSome(kind, rows) }}
                      onChange={() => toggleGroup(kind, rows)} aria-label={`全选${meta.title}`} />
                    <Icon size={14} />
                    <span>全选{meta.title}</span>
                  </label>
                  <span className="count">{checkedCount ? `已选 ${checkedCount} / ` : ''}{rows.length} 项</span>
                </div>
                {rows.length === 0 ? (
                  <div className="delete-empty">{meta.empty}</div>
                ) : (
                  <div className="delete-list">
                    {rows.map((r) => (
                      <label key={r.id} className="delete-item">
                        <input type="checkbox" checked={checked.has(`${kind}:${r.id}`)} onChange={() => toggleItem(kind, r.id)} />
                        <span>{r.label}</span>
                        <small>{r.meta}</small>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}

          <div className="delete-note">
            说明：删除的是自动生成的板件 / 门板 / 抽屉 / 结构五金后，改变柜体尺寸也不会自动恢复；之后可在右侧「板材与结构」里点「恢复已删除的自动部件」找回。手动添加的部件或文字说明被删后需要重新添加。
          </div>

          <div className="delete-footer">
            <button type="button" className="btn danger" disabled={!selected.length} onClick={deleteSelected}>
              <Trash2 size={15} /> 删除所选{selected.length ? `（${selected.length} 项）` : ''}
            </button>
            <button type="button" className="btn outline" onClick={deleteWhole}>
              删除整个柜体
            </button>
            <span className="spacer" />
            <button type="button" className="btn ghost" onClick={onClose}>取消</button>
          </div>
        </div>
      </div>
    </div>
  )
}
