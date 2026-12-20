import { openDB, type DBSchema } from 'idb'
import type { Project, ProjectMeta } from '../types'

interface StudioDB extends DBSchema {
  projects: {
    key: string
    value: Project
  }
}

const dbPromise = openDB<StudioDB>('cabinet-studio-db', 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' })
  },
})

export async function saveProject(project: Project): Promise<void> {
  const db = await dbPromise
  await db.put('projects', { ...project, updatedAt: Date.now() })
}

export async function loadProject(id: string): Promise<Project | undefined> {
  const db = await dbPromise
  return db.get('projects', id)
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const db = await dbPromise
  const all = await db.getAll('projects')
  return all
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, cabinetCount: p.cabinets.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function deleteProject(id: string): Promise<void> {
  const db = await dbPromise
  await db.delete('projects', id)
}

export async function duplicateProject(id: string): Promise<Project | undefined> {
  const source = await loadProject(id)
  if (!source) return undefined
  const copy: Project = {
    ...structuredClone(source),
    id: `${source.id}-copy-${Date.now().toString(36)}`,
    name: `${source.name} 副本`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  await saveProject(copy)
  return copy
}

export async function hasAnyProject(): Promise<boolean> {
  const db = await dbPromise
  return (await db.count('projects')) > 0
}
