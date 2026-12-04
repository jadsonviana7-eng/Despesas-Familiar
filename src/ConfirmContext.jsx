import { createContext, useContext, useState, useCallback, useEffect } from 'react'
import './components/ConfirmDeleteModal.css'

const ConfirmContext = createContext(null)

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState(false)

  const confirmDelete = useCallback((options = {}) => {
    return new Promise((resolve) => {
      setState({
        title: options.title || 'Confirmar exclusão',
        description: options.description || 'Esta ação é permanente e não poderá ser desfeita.',
        itemName: options.itemName || '',
        itemMeta: options.itemMeta || '',
        confirmLabel: options.confirmLabel || 'Excluir',
        cancelLabel: options.cancelLabel || 'Cancelar',
        onConfirm: options.onConfirm || null,
        resolve,
      })
    })
  }, [])

  const handleClose = useCallback((result = false) => {
    if (busy) return
    setState((prev) => {
      prev?.resolve?.(result)
      return null
    })
  }, [busy])

  const handleConfirm = async () => {
    if (!state || busy) return
    if (typeof state.onConfirm === 'function') {
      setBusy(true)
      try {
        await state.onConfirm()
        setBusy(false)
        setState((prev) => {
          prev?.resolve?.(true)
          return null
        })
      } catch (err) {
        setBusy(false)
        setState((prev) => {
          prev?.resolve?.(false)
          return null
        })
        throw err
      }
    } else {
      handleClose(true)
    }
  }

  useEffect(() => {
    if (!state) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) {
        handleClose(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, busy, handleClose])

  return (
    <ConfirmContext.Provider value={{ confirmDelete }}>
      {children}

      {state && (
        <div
          className="confirm-overlay"
          onClick={(e) => e.target === e.currentTarget && handleClose(false)}
        >
          <div
            className="confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-modal-title"
            aria-describedby="confirm-modal-desc"
          >
            <button
              type="button"
              className="confirm-close-x"
              onClick={() => handleClose(false)}
              disabled={busy}
              aria-label="Fechar"
            >
              <i className="ti ti-x" aria-hidden="true" />
            </button>

            <div className="confirm-icon-ring">
              <div className="confirm-icon-circle">
                <i className="ti ti-trash" aria-hidden="true" />
              </div>
            </div>

            <h3 id="confirm-modal-title" className="confirm-title">
              {state.title}
            </h3>

            <p id="confirm-modal-desc" className="confirm-desc">
              {state.description}
            </p>

            {state.itemName && (
              <div className="confirm-item-preview">
                <span className="confirm-item-name">{state.itemName}</span>
                {state.itemMeta && (
                  <span className="confirm-item-meta">{state.itemMeta}</span>
                )}
              </div>
            )}

            <div className="confirm-actions">
              <button
                type="button"
                className="confirm-btn-cancel"
                onClick={() => handleClose(false)}
                disabled={busy}
                autoFocus
              >
                {state.cancelLabel}
              </button>
              <button
                type="button"
                className="confirm-btn-danger"
                onClick={handleConfirm}
                disabled={busy}
              >
                <i
                  className={busy ? 'ti ti-loader' : 'ti ti-trash'}
                  style={busy ? { animation: 'spin 1s linear infinite' } : {}}
                  aria-hidden="true"
                />
                {busy ? 'Excluindo...' : state.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}

export const useConfirm = () => useContext(ConfirmContext)
