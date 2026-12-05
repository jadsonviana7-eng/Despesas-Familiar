import { useState, useEffect } from 'react'
import {
  detectBankProfile,
  createPluggyPayment,
  getSavedPaymentCode,
  savePaymentCode,
} from '../utils/openFinance'
import './PayBillModal.css'

const fmtVal = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtDate = (ts) => {
  if (!ts) return '—'
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function PayBillModal({
  transaction,
  paymentsEnabled = false,
  onConfirmPaid,
  onClose,
}) {
  const billKey = transaction?.receiptId || transaction?.id || ''
  const bank = detectBankProfile(transaction?.storeName || transaction?.description)

  const [payCode, setPayCode] = useState(() => getSavedPaymentCode(billKey) || transaction?.chaveAcesso || '')
  const [copied, setCopied] = useState(false)
  const [initiating, setInitiating] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [infoMsg, setInfoMsg] = useState('')

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!transaction) return null

  const handleCodeChange = (val) => {
    setPayCode(val)
    savePaymentCode(billKey, val)
  }

  const handleCopyCode = async () => {
    if (!payCode.trim()) return
    try {
      await navigator.clipboard.writeText(payCode.trim())
      setCopied(true)
      setTimeout(() => setCopied(false), 2200)
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione e copie o código manualmente.')
    }
  }

  const handleOpenBankApp = () => {
    if (payCode.trim()) {
      navigator.clipboard?.writeText(payCode.trim()).catch(() => {})
    }
    const isAndroid = /Android/i.test(navigator.userAgent || '')
    const targetUrl = isAndroid && bank.androidIntent ? bank.androidIntent : bank.appUrl
    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer')
      setInfoMsg(
        payCode.trim()
          ? `Código copiado! Abrindo ${bank.name} para você concluir o pagamento com segurança.`
          : `Abrindo ${bank.name}. Após pagar no app do banco, clique em "Confirmar Pagamento" abaixo.`
      )
    }
  }

  const handlePluggyPayment = async () => {
    setError('')
    setInfoMsg('')
    setInitiating(true)
    try {
      const res = await createPluggyPayment({
        amount: transaction.value,
        description: transaction.description,
        callbackUrl: window.location.href,
      })
      if (res?.paymentUrl) {
        window.open(res.paymentUrl, '_blank', 'noopener,noreferrer')
        setInfoMsg('Autorização Open Finance aberta! Confirme com sua biometria no app do banco e depois clique em "Confirmar Pagamento".')
      } else {
        setError('A Pluggy não retornou um link de pagamento para esta fatura.')
      }
    } catch (err) {
      setError(err?.message || 'Não foi possível iniciar o pagamento via Open Finance.')
    } finally {
      setInitiating(false)
    }
  }

  const handleMarkAsPaid = async () => {
    setConfirming(true)
    setError('')
    try {
      await onConfirmPaid(transaction)
      onClose()
    } catch (err) {
      setError(err?.message || 'Erro ao registrar pagamento.')
      setConfirming(false)
    }
  }

  return (
    <div className="paybill-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="paybill-title">
      <div className="paybill-modal" onClick={(e) => e.stopPropagation()}>
        <div className="paybill-header" style={{ '--bank-color': bank.color }}>
          <div className="paybill-header-left">
            <span className="paybill-bank-badge" style={{ background: bank.color, color: bank.textOnColor }}>
              {bank.short}
            </span>
            <div>
              <h3 id="paybill-title">{transaction.description}</h3>
              <p className="paybill-sub">
                {bank.name}
                {transaction.numeroNota ? ` · ${transaction.numeroNota}` : ''} · Venc. {fmtDate(transaction.dueDate)}
              </p>
            </div>
          </div>
          <button type="button" className="paybill-close" onClick={onClose} aria-label="Fechar">
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        <div className="paybill-amount-box">
          <span className="paybill-amount-label">Valor da Fatura</span>
          <strong className="paybill-amount-val">R$ {fmtVal(transaction.value)}</strong>
        </div>

        <div className="paybill-body">
          {/* Fluxo 1: Iniciação de Pagamento Open Finance (ITP) */}
          <div className="paybill-section">
            <div className="paybill-section-head">
              <span className="paybill-step-tag">Open Finance (ITP)</span>
              <span className={`paybill-status-pill${paymentsEnabled ? ' active' : ''}`}>
                {paymentsEnabled ? 'Habilitado' : 'Aguardando aprovação ITP'}
              </span>
            </div>
            {paymentsEnabled ? (
              <button
                type="button"
                className="paybill-btn-itp"
                onClick={handlePluggyPayment}
                disabled={initiating}
              >
                <i className={initiating ? 'ti ti-loader loading-spinner' : 'ti ti-bolt'} aria-hidden="true" />
                {initiating ? 'Gerando autorização Open Finance...' : 'Pagar via Open Finance (PIX no Banco)'}
              </button>
            ) : (
              <p className="paybill-hint">
                O pagamento direto via Open Finance (ITP) redireciona ao app do seu banco para confirmar com biometria assim que <code>PLUGGY_PAYMENTS_ENABLED=true</code> estiver ativo na sua conta Pluggy.
              </p>
            )}
          </div>

          {/* Fluxo 2: Código PIX / Linha Digitável + Atalho para o App do Banco */}
          <div className="paybill-section">
            <label className="paybill-label" htmlFor="paybill-code-input">
              <i className="ti ti-qrcode" aria-hidden="true" /> PIX Copia e Cola ou Linha Digitável (opcional)
            </label>
            <textarea
              id="paybill-code-input"
              className="paybill-textarea"
              rows={2}
              value={payCode}
              onChange={(e) => handleCodeChange(e.target.value)}
              placeholder="Cole aqui o código PIX ou boleto da fatura para copiar rápido..."
            />
            <div className="paybill-quick-actions">
              <button
                type="button"
                className="paybill-btn-secondary"
                onClick={handleCopyCode}
                disabled={!payCode.trim()}
              >
                <i className={copied ? 'ti ti-check' : 'ti ti-copy'} aria-hidden="true" />
                {copied ? 'Código Copiado!' : 'Copiar Código'}
              </button>
              {bank.appUrl && (
                <button
                  type="button"
                  className="paybill-btn-bank"
                  style={{ '--bank-color': bank.color }}
                  onClick={handleOpenBankApp}
                >
                  <i className="ti ti-external-link" aria-hidden="true" />
                  Abrir {bank.name}
                </button>
              )}
            </div>
          </div>

          {infoMsg && (
            <div className="paybill-alert info">
              <i className="ti ti-info-circle" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          {error && (
            <div className="paybill-alert error">
              <i className="ti ti-alert-circle" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="paybill-footer">
          <button type="button" className="paybill-btn-cancel" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="paybill-btn-confirm"
            onClick={handleMarkAsPaid}
            disabled={confirming}
          >
            <i className={confirming ? 'ti ti-loader loading-spinner' : 'ti ti-circle-check'} aria-hidden="true" />
            {confirming ? 'Registrando...' : 'Confirmar Pagamento'}
          </button>
        </div>
      </div>
    </div>
  )
}
