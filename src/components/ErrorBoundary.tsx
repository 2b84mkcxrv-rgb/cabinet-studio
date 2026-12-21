import { Component } from 'react'
import type { ReactNode } from 'react'

interface Props { children: ReactNode }
interface State { error: Error | null }

/** 捕获渲染期错误，避免 Three.js 或数据异常导致整屏白屏 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }
  static getDerivedStateFromError(error: Error): State { return { error } }
  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="error-fallback">
          <strong>渲染出现问题</strong>
          <p>{this.state.error.message}</p>
          <button className="btn primary small" onClick={() => this.setState({ error: null })}>重试</button>
          <button className="btn ghost small" onClick={() => { try { localStorage.removeItem('cabinet-studio-last') } catch { /* ignore */ }; location.reload() }}>返回首页并刷新</button>
        </div>
      )
    }
    return this.props.children
  }
}
