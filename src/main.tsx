import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { useStore } from './store/useStore'
import './styles/global.css'

// 暴露 store 供自动化测试与本地调试访问；不含任何敏感数据，仅本地浏览器可用
if (typeof window !== 'undefined') {
  ;(window as unknown as { __store?: typeof useStore }).__store = useStore
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
