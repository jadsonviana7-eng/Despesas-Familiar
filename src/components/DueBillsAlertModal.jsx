import { useEffect, useState } from 'react'
import { useCategories } from '../CategoriesContext'
import './DueBillsAlertModal.css'

const fmtBRL = (v) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export default function DueBillsAlertModal({
  dueToday = [],
  dueTomorrow = [],
  onMarkPaid,
  onViewPending,
  onClose,
}) {
  const { getCategoryMeta } = useCategories()
  const [payingId, setPayingId] = useState(null)

  const totalCount = dueToday.length + dueTomorrow.length
  const totalToday = dueToday.reduce((s, t) => s + (Number(t.value) || 0), 0)
  const totalTomorrow = dueTomorrow.reduce((s, t) => s + (Number(t.value) || 0), 0)
  const grandTotal = totalToday + totalTomorrow
  const hasUrgent = dueToday.length > 0

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleQuickPay = async (bill) => {
    if (payingId) return
    setPayingId(bill.id)
    try {
      await onMarkPaid(bill)
    } finally {
      setPayingId(null)
    }
  }

  return (
    <div
      className="due-alert-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className={`due-alert-modal${hasUrgent ? ' urgent' : ' warning'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="due-alert-title"
      >
        {/* Header */}
        <div className="due-alert-header">
          <div className="due-alert-head-left">
            <div className={`due-alert-icon-wrap${hasUrgent ? ' urgent' : ' warning'}`}>
              <i className="ti ti-bell-ringing" aria-hidden="true" />
              {totalCount > 0 && <span className="due-alert-pulse" />}
            </div>
            <div>
              <h2 id="due-alert-title" className="due-alert-title">
                {totalCount === 0
                  ? 'Tudo em dia!'
                  : hasUrgent
                    ? 'Atenção: contas vencendo!'
                    : 'Lembrete de vencimento'}
              </h2>
              <p className="due-alert-sub">
                {totalCount === 0
                  ? 'Nenhuma conta pendente para hoje ou amanhã.'
                  : `${totalCount} ${totalCount === 1 ? 'conta pendente' : 'contas pendentes'} • Total ${fmtBRL(grandTotal)}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Fechar alerta"
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="due-alert-body">
          {totalCount === 0 ? (
            <div className="due-alert-empty">
              <span className="due-alert-empty-icon">
                <i className="ti ti-circle-check" aria-hidden="true" />
              </span>
              <strong>Parabéns!</strong>
              <span>Você não tem contas vencendo hoje nem amanhã.</span>
            </div>
          ) : (
            <>
              {/* Seção: Vencendo HOJE */}
              {dueToday.length > 0 && (
                <div className="due-alert-group">
                  <div className="due-alert-group-head urgent">
                    <span className="due-group-badge urgent">
                      <i className="ti ti-flame" aria-hidden="true" /> Vencem Hoje ({dueToday.length})
                    </span>
                    <strong className="due-group-total urgent">{fmtBRL(totalToday)}</strong>
                  </div>

                  <div className="due-alert-list">
                    {dueToday.map(bill => {
                      const meta = getCategoryMeta('despesa', bill.category)
                      const isPaying = payingId === bill.id
                      return (
                        <div key={bill.id} className="due-bill-row urgent">
                          <span
                            className="due-bill-cat-icon"
                            style={{ background: `${meta.color}1F`, color: meta.color }}
                          >
                            <i className={`ti ${meta.icon || 'ti-receipt'}`} aria-hidden="true" />
                          </span>
                          <div className="due-bill-info">
                            <strong className="due-bill-desc">{bill.description}</strong>
                            <span className="due-bill-meta">
                              {bill.category || 'Outros'} • Vence hoje
                            </span>
                          </div>
                          <div className="due-bill-right">
                            <strong className="due-bill-val urgent">{fmtBRL(bill.value)}</strong>
                            <button
                              type="button"
                              className="due-pay-btn"
                              disabled={isPaying}
                              onClick={() => handleQuickPay(bill)}
                              title="Marcar como pago"
                            >
                              <i
                                className={isPaying ? 'ti ti-loader' : 'ti ti-check'}
                                style={isPaying ? { animation: 'spin 1s linear infinite' } : {}}
                                aria-hidden="true"
                              />
                              <span>Pagar</span>
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Seção: Vencem AMANHÃ (em 1 dia) */}
              {dueTomorrow.length > 0 && (
                <div className="due-alert-group">
                  <div className="due-alert-group-head warning">
                    <span className="due-group-badge warning">
                      <i className="ti ti-clock-hour-4" aria-hidden="true" /> Vencem Amanhã ({dueTomorrow.length})
                    </span>
                    <strong className="due-group-total warning">{fmtBRL(totalTomorrow)}</strong>
                  </div>

                  <div className="due-alert-list">
                    {dueTomorrow.map(bill => {
                      const meta = getCategoryMeta('despesa', bill.category)
                      const isPaying = payingId === bill.id
                      return (
                        <div key={bill.id} className="due-bill-row warning">
                          <span
                            className="due-bill-cat-icon"
                            style={{ background: `${meta.color}1F`, color: meta.color }}
                          >
                            <i className={`ti ${meta.icon || 'ti-receipt'}`} aria-hidden="true" />
                          </span>
                          <div className="due-bill-info">
                            <strong className="due-bill-desc">{bill.description}</strong>
                            <span className="due-bill-meta">
                              {bill.category || 'Outros'} • Vence em 1 dia
                            </span>
                          </div>
                          <div className="due-bill-right">
                            <strong className="due-bill-val warning">{fmtBRL(bill.value)}</strong>
                            <button
                              type="button"
                              className="due-pay-btn"
                              disabled={isPaying}
                              onClick={() => handleQuickPay(bill)}
                              title="Marcar como pago"
                            >
                              <i
                                className={isPaying ? 'ti ti-loader' : 'ti ti-check'}
                                style={isPaying ? { animation: 'spin 1s linear infinite' } : {}}
                                aria-hidden="true"
                              />
                              <span>Pagar</span>
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="due-alert-footer">
          {totalCount > 0 && (
            <button type="button" className="btn-cancel" onClick={onViewPending}>
              <i className="ti ti-list-check" aria-hidden="true" /> Ver pendentes
            </button>
          )}
          <button type="button" className="btn-save" onClick={onClose}>
            <i className="ti ti-check" aria-hidden="true" /> Entendi
          </button>
        </div>
      </div>
    </div>
  )
}
