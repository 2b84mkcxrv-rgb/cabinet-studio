import { useEffect, useState } from 'react'
import { useStore } from './store/useStore'
import { Home } from './components/Home'
import { Editor } from './components/Editor'

export default function App() {
  const project = useStore((s) => s.project)
  const init = useStore((s) => s.init)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    init().finally(() => setReady(true))
  }, [init])

  if (!ready) return <div className="loading-screen"><div className="loader" /><span>正在加载 Cabinet Studio…</span></div>
  return project ? <Editor onHome={() => useStore.getState().closeProject()} /> : <Home />
}
