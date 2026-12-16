import React from 'react'
import { isChunkLoadError } from '../lib/lazyWithRetry'
import s from './ErrorBoundary.module.css'

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null, prevResetKey: props.resetKey }
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.prevResetKey) {
      return { hasError: false, error: null, prevResetKey: props.resetKey }
    }
    return null
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    // Log to Sentry if available
    if (window.__SENTRY__) {
      window.__SENTRY__.captureException(error, {
        level: 'error',
        tags: { component: 'ErrorBoundary' }
      })
    }
    console.error('[ErrorBoundary] Caught error:', error?.message || error, errorInfo?.componentStack || '')
  }

  handleReset = () => {
    const wasChunkError = isChunkLoadError(this.state.error)
    this.setState({ hasError: false, error: null })
    if (wasChunkError && typeof window !== 'undefined') {
      window.location.reload()
      return
    }
    this.props.onReset?.()
  }

  handleGoBack = () => {
    this.setState({ hasError: false, error: null })
    if (this.props.onGoBack) {
      this.props.onGoBack()
      return
    }
    if (typeof window !== 'undefined') {
      window.location.assign('/app')
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback
      }
      const t = this.props.t || (source => source)
      const isCompact = Boolean(this.props.compact)
      return (
        <div className={isCompact ? `${s.container} ${s.containerCompact}` : s.container}>
          <div className={s.box}>
            <div className={s.icon}>⚠️</div>
            <h1 className={s.title}>{t('Something went wrong')}</h1>
            <p className={s.description}>
              {t('We encountered an unexpected error. Try refreshing the page or contact support if the problem persists.')}
            </p>
            {process.env.NODE_ENV === 'development' && (
              <details className={s.details}>
                <summary>{t('Error details (dev only)')}</summary>
                <pre className={s.stack}>{this.state.error?.toString()}</pre>
              </details>
            )}
            <div className={s.actions}>
              <button type="button" className={s.button} onClick={this.handleReset}>
                {t('Try Again')} →
              </button>
              <button type="button" className={s.secondaryButton} onClick={this.handleGoBack}>
                ← {this.props.goBackLabel || t('Back to Entries')}
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
