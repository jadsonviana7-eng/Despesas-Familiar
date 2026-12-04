import { useState, useEffect, useRef } from 'react'
import { Timestamp } from 'firebase/firestore'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'
import { useCategories } from '../CategoriesContext'
import { parseBillOrPixCode, matchCategoryByHint, consultarDetalhesNF3e, lerContaPorFotoIA } from '../utils/billQrParser'

const toInputDate = (ts) => {
  if (!ts) return ''
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return d.toISOString().slice(0, 10)
}

export default function TransactionModal({ initial, currentMonth, currentYear, onSave, onClose }) {
  const { expenseCategories, incomeCategories } = useCategories()
  const isEditing = !!initial

  const defaultDate = new Date(currentYear, currentMonth, new Date().getDate())
    .toISOString().slice(0, 10)

  const [type, setType] = useState(initial?.type || 'despesa')
  const [description, setDescription] = useState(initial?.description || '')
  const [category, setCategory] = useState(initial?.category || '')
  const [value, setValue] = useState(initial?.value?.toString() || '')
  const [dueDate, setDueDate] = useState(initial ? toInputDate(initial.dueDate) : defaultDate)
  const [paymentDate, setPaymentDate] = useState(initial ? toInputDate(initial.paymentDate) : '')
  const [status, setStatus] = useState(initial?.status || 'pendente')
  const [useInstallments, setUseInstallments] = useState(false)
  const [installments, setInstallments] = useState(2)
  const [saving, setSaving] = useState(false)

  // Leitor de QR Code / PIX / Código de Barras / Foto IA de contas
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerMode, setScannerMode] = useState('camera') // 'camera' | 'photo' | 'paste'
  const [pasteCode, setPasteCode] = useState('')
  const [cameraActive, setCameraActive] = useState(false)
  const [analyzingPhoto, setAnalyzingPhoto] = useState(false)
  const [scanError, setScanError] = useState('')
  const [scanResult, setScanResult] = useState(null)

  const qrRef = useRef(null)
  const startingRef = useRef(false)
  const stoppingRef = useRef(false)

  const cats = type === 'despesa' ? expenseCategories : incomeCategories

  const handleTypeChange = (nextType) => {
    if (nextType !== type) {
      setType(nextType)
      setCategory('')
      if (nextType === 'receita' && scannerOpen) {
        stopScanner()
        setScannerOpen(false)
      }
    }
  }

  const stopScanner = async () => {
    if (stoppingRef.current) return
    stoppingRef.current = true
    try {
      if (qrRef.current && qrRef.current.isScanning) {
        await qrRef.current.stop()
      }
    } catch {
      // ignora transição concorrente
    } finally {
      stoppingRef.current = false
      setCameraActive(false)
    }
  }

  const applyDecodedCode = async (rawText) => {
    const parsed = parseBillOrPixCode(rawText)
    if (!parsed) {
      setScanError('Código não reconhecido. Use um QR Code PIX/NF3-e de conta (energia, água, internet), código de barras de conta de consumo, linha digitável de boleto ou a aba "Foto (IA)".')
      return false
    }

    setScanError('')
    setType('despesa')
    if (parsed.description) setDescription(parsed.description)
    if (parsed.value > 0) setValue(parsed.value.toFixed(2))
    if (parsed.dueDate) setDueDate(parsed.dueDate)

    const matchedCat = matchCategoryByHint(expenseCategories, parsed.categoryHint)
    if (matchedCat) setCategory(matchedCat)

    setScanResult(parsed)
    setScannerOpen(false)
    setPasteCode('')

    // Se for NF3-e / NFCom com URL online (não contingência), tenta buscar valor e vencimento na SVRS
    if ((parsed.format === 'nf3e' || parsed.format === 'nfcom') && parsed.url && !parsed.emContingencia) {
      const detalhes = await consultarDetalhesNF3e(parsed.url)
      if (detalhes) {
        if (detalhes.value > 0) setValue(detalhes.value.toFixed(2))
        if (detalhes.dueDate) setDueDate(detalhes.dueDate)
        setScanResult(prev => prev ? {
          ...prev,
          meta: detalhes.value > 0
            ? `Valor e vencimento preenchidos pela SEFAZ`
            : `Chave identificada — confirme valor e vencimento ou use "Foto (IA)"`
        } : prev)
      }
    }
    return true
  }

  const handleBillPhotoUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''

    setAnalyzingPhoto(true)
    setScanError('')
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('Erro ao ler imagem.'))
        reader.onload = () => {
          const img = new Image()
          img.onerror = () => reject(new Error('Imagem inválida.'))
          img.onload = () => {
            const maxDim = 1500
            let { width, height } = img
            if (width > maxDim || height > maxDim) {
              if (width >= height) { height = Math.round((height * maxDim) / width); width = maxDim }
              else { width = Math.round((width * maxDim) / height); height = maxDim }
            }
            const canvas = document.createElement('canvas')
            canvas.width = width
            canvas.height = height
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, width, height)
            ctx.drawImage(img, 0, 0, width, height)
            resolve(canvas.toDataURL('image/jpeg', 0.85))
          }
          img.src = reader.result
        }
        reader.readAsDataURL(file)
      })

      const parsed = await lerContaPorFotoIA(dataUrl.split(',')[1] || '', 'image/jpeg')
      setType('despesa')
      if (parsed.description) setDescription(parsed.description)
      if (parsed.value > 0) setValue(parsed.value.toFixed(2))
      if (parsed.dueDate) setDueDate(parsed.dueDate)
      const matchedCat = matchCategoryByHint(expenseCategories, parsed.categoryHint)
      if (matchedCat) setCategory(matchedCat)

      setScanResult(parsed)
      setScannerOpen(false)
    } catch (err) {
      setScanError(err?.message || 'Não foi possível ler a foto da conta.')
    } finally {
      setAnalyzingPhoto(false)
    }
  }

  const startScanner = async () => {
    if (startingRef.current || stoppingRef.current) return
    startingRef.current = true
    setScanError('')
    try {
      const container = document.getElementById('bill-qr-reader')
      if (!container) return

      if (!qrRef.current) {
        qrRef.current = new Html5Qrcode('bill-qr-reader', {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.CODE_128,
          ],
          verbose: false,
        })
      }

      await qrRef.current.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 180 } },
        async (decodedText) => {
          await stopScanner()
          applyDecodedCode(decodedText)
        }
      )
      setCameraActive(true)
    } catch (err) {
      console.warn('Erro ao iniciar câmera do leitor de contas:', err)
      if (!String(err).includes('transition')) {
        setScanError('Não foi possível acessar a câmera. Verifique as permissões ou use a aba "Colar PIX / Código".')
      }
    } finally {
      startingRef.current = false
    }
  }

  useEffect(() => {
    if (scannerOpen && scannerMode === 'camera') {
      const t = setTimeout(() => startScanner(), 180)
      return () => {
        clearTimeout(t)
        stopScanner()
      }
    } else {
      stopScanner()
    }
  }, [scannerOpen, scannerMode])

  useEffect(() => {
    return () => {
      stopScanner()
    }
  }, [])

  const handleClose = async () => {
    await stopScanner()
    onClose()
  }

  const handleSubmit = async () => {
    if (!description.trim()) return alert('Informe a descrição.')
    if (!value || isNaN(parseFloat(value))) return alert('Informe um valor válido.')
    if (!dueDate) return alert('Informe a data de vencimento.')

    setSaving(true)
    try {
      const data = {
        type,
        description: description.trim(),
        category: category || 'Outros',
        value: parseFloat(value.replace(',', '.')),
        dueDate: Timestamp.fromDate(new Date(dueDate + 'T12:00:00')),
        paymentDate: paymentDate ? Timestamp.fromDate(new Date(paymentDate + 'T12:00:00')) : null,
        status: paymentDate ? 'pago' : status,
        installments: useInstallments && !isEditing ? installments : 1,
      }
      await stopScanner()
      await onSave(data)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && handleClose()}>
      <div className="modal-box" role="dialog" aria-modal="true" aria-label="Lançamento financeiro">
        <div className="modal-header">
          <div className="modal-title-group">
            <span className={`modal-header-icon${type === 'despesa' ? ' expense' : ''}`}>
              <i className={type === 'despesa' ? 'ti ti-trending-down' : 'ti ti-trending-up'} aria-hidden="true" />
            </span>
            <div>
              <div className="modal-title">{isEditing ? 'Editar lançamento' : 'Novo lançamento'}</div>
              <div className="modal-subtitle">
                {isEditing
                  ? 'Atualize os dados do lançamento'
                  : type === 'despesa'
                    ? 'Preencha os dados ou leia o QR Code da conta'
                    : 'Registre uma nova entrada financeira'}
              </div>
            </div>
          </div>
          <button type="button" className="modal-close" onClick={handleClose} aria-label="Fechar">
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          {/* Type */}
          <div className="form-group full">
            <label>Tipo</label>
            <div className="type-toggle">
              <button
                type="button"
                className={`type-btn receita${type === 'receita' ? ' active' : ''}`}
                onClick={() => handleTypeChange('receita')} disabled={isEditing}
              >
                <i className="ti ti-trending-up" aria-hidden="true" /> Receita
              </button>
              <button
                type="button"
                className={`type-btn despesa${type === 'despesa' ? ' active' : ''}`}
                onClick={() => handleTypeChange('despesa')} disabled={isEditing}
              >
                <i className="ti ti-trending-down" aria-hidden="true" /> Despesa
              </button>
            </div>
          </div>

          {/* Leitor de QR Code / PIX / Boleto para contas de energia, água, internet etc. */}
          {!isEditing && type === 'despesa' && (
            <div className="bill-scan-section">
              <button
                type="button"
                className={`bill-scan-trigger${scannerOpen ? ' active' : ''}`}
                onClick={() => {
                  setScanError('')
                  setScannerOpen(prev => !prev)
                }}
              >
                <span className="bill-scan-trigger-left">
                  <i className="ti ti-qrcode" aria-hidden="true" />
                  <span>
                    <strong>Ler QR Code / Código da Conta</strong>
                    <small>Energia, água, internet, PIX Copia e Cola ou boleto</small>
                  </span>
                </span>
                <i className={scannerOpen ? 'ti ti-chevron-up' : 'ti ti-chevron-down'} aria-hidden="true" />
              </button>

              {scanResult && !scannerOpen && (
                <div className="bill-scan-success">
                  <i className="ti ti-circle-check" aria-hidden="true" />
                  <div className="bill-scan-success-text">
                    <strong>{scanResult.badge} identificado!</strong>
                    {scanResult.meta && <span>{scanResult.meta}</span>}
                  </div>
                </div>
              )}

              {scannerOpen && (
                <div className="bill-scanner-panel">
                  <div className="bill-scanner-tabs cols-3">
                    <button
                      type="button"
                      className={`bill-scanner-tab${scannerMode === 'camera' ? ' active' : ''}`}
                      onClick={() => { setScanError(''); setScannerMode('camera') }}
                    >
                      <i className="ti ti-qrcode" aria-hidden="true" /> QR / Barras
                    </button>
                    <button
                      type="button"
                      className={`bill-scanner-tab${scannerMode === 'photo' ? ' active' : ''}`}
                      onClick={() => { setScanError(''); setScannerMode('photo') }}
                    >
                      <i className="ti ti-sparkles" aria-hidden="true" /> Foto (IA)
                    </button>
                    <button
                      type="button"
                      className={`bill-scanner-tab${scannerMode === 'paste' ? ' active' : ''}`}
                      onClick={() => { setScanError(''); setScannerMode('paste') }}
                    >
                      <i className="ti ti-clipboard-text" aria-hidden="true" /> Colar Código
                    </button>
                  </div>

                  {scanError && (
                    <div className="bill-scan-error">
                      <i className="ti ti-alert-circle" aria-hidden="true" />
                      <span>{scanError}</span>
                    </div>
                  )}

                  {scannerMode === 'camera' ? (
                    <div className="bill-camera-wrap">
                      <div className="bill-camera-box">
                        <div id="bill-qr-reader" style={{ width: '100%' }} />
                        {!cameraActive && (
                          <div className="bill-camera-placeholder">
                            <i className="ti ti-camera" aria-hidden="true" />
                            <span>Iniciando câmera...</span>
                          </div>
                        )}
                      </div>
                      <span className="bill-camera-hint">
                        Lê QR Code PIX, NF3-e (energia), NFCom (internet) e código de barras de contas e boletos.
                      </span>
                    </div>
                  ) : scannerMode === 'photo' ? (
                    <div className="bill-photo-wrap">
                      {analyzingPhoto ? (
                        <div className="bill-photo-loading">
                          <i className="ti ti-loader loading-spinner" aria-hidden="true" />
                          <span>Lendo empresa, valor e vencimento com IA...</span>
                        </div>
                      ) : (
                        <div className="bill-photo-btns">
                          <label className="btn-sm primary" style={{ justifyContent: 'center', cursor: 'pointer', flex: 1 }}>
                            <i className="ti ti-camera" aria-hidden="true" /> Tirar Foto da Conta
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={handleBillPhotoUpload}
                              style={{ display: 'none' }}
                            />
                          </label>
                          <label className="btn-sm secondary" style={{ justifyContent: 'center', cursor: 'pointer', flex: 1 }}>
                            <i className="ti ti-photo" aria-hidden="true" /> Escolher da Galeria
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleBillPhotoUpload}
                              style={{ display: 'none' }}
                            />
                          </label>
                        </div>
                      )}
                      <span className="bill-camera-hint">
                        Ideal para contas em contingência (como DANF3E / Equatorial) — extrai empresa, valor e vencimento automaticamente.
                      </span>
                    </div>
                  ) : (
                    <div className="bill-paste-wrap">
                      <textarea
                        rows={3}
                        placeholder="Cole aqui o PIX Copia e Cola (000201...), link NF3-e, chave de 44 dígitos ou linha digitável..."
                        value={pasteCode}
                        onChange={e => setPasteCode(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-sm primary"
                        disabled={!pasteCode.trim()}
                        onClick={() => applyDecodedCode(pasteCode)}
                        style={{ justifyContent: 'center' }}
                      >
                        <i className="ti ti-wand" aria-hidden="true" /> Preencher Despesa Automaticamente
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="form-row">
            <div className="form-group full">
              <label htmlFor="mdesc">Descrição</label>
              <input id="mdesc" type="text" placeholder="Ex: Conta de Energia, Água, Internet..."
                value={description} onChange={e => setDescription(e.target.value)} autoFocus />
            </div>

            <div className="form-group">
              <label htmlFor="mcat">Categoria</label>
              <select id="mcat" value={category} onChange={e => setCategory(e.target.value)}>
                <option value="">Selecione...</option>
                {cats.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="mval">Valor</label>
              <div className="money-input-wrap">
                <span className="money-prefix">R$</span>
                <input id="mval" type="number" min="0" step="0.01" placeholder="0,00"
                  value={value} onChange={e => setValue(e.target.value)} />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="mdue">Vencimento</label>
              <input id="mdue" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            </div>

            <div className="form-group">
              <label htmlFor="mpay">Data de pagamento</label>
              <input id="mpay" type="date" value={paymentDate} onChange={e => {
                setPaymentDate(e.target.value)
                setStatus(e.target.value ? 'pago' : 'pendente')
              }} />
            </div>

            <div className="form-group">
              <label htmlFor="msts">Status</label>
              <select
                id="msts"
                value={status}
                onChange={e => {
                  const next = e.target.value
                  setStatus(next)
                  if (next === 'pendente') {
                    setPaymentDate('')
                  } else if (next === 'pago' && !paymentDate) {
                    setPaymentDate(new Date().toISOString().slice(0, 10))
                  }
                }}
              >
                <option value="pendente">Pendente</option>
                <option value="pago">Pago</option>
              </select>
            </div>
          </div>

          {/* Parcelas */}
          {!isEditing && type === 'despesa' && (
            <div className="installment-card">
              <div className="installment-row">
                <label className="installment-toggle">
                  <input type="checkbox" checked={useInstallments}
                    onChange={e => setUseInstallments(e.target.checked)} />
                  Parcelar em vários meses
                </label>
                {useInstallments && (
                  <select value={installments} onChange={e => setInstallments(Number(e.target.value))} style={{ width: 84, padding: '6px 10px' }}>
                    {[2,3,4,5,6,7,8,9,10,11,12,18,24].map(n =>
                      <option key={n} value={n}>{n}x</option>
                    )}
                  </select>
                )}
              </div>
              {useInstallments && (
                <p className="installment-hint">
                  Serão criados {installments} lançamentos de{' '}
                  R$ {value && !isNaN(parseFloat(value))
                    ? parseFloat(value).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
                    : '—'
                  } cada, a partir de{' '}
                  {dueDate
                    ? new Date(dueDate + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
                    : '—'
                  }, todos como pendentes.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-cancel" onClick={handleClose} disabled={saving}>
            Cancelar
          </button>
          <button type="button" className="btn-save" onClick={handleSubmit} disabled={saving}>
            <i
              className={saving ? 'ti ti-loader' : 'ti ti-check'}
              style={saving ? { animation: 'spin 1s linear infinite' } : {}}
              aria-hidden="true"
            />
            {saving
              ? 'Salvando...'
              : isEditing
                ? 'Salvar alterações'
                : useInstallments
                  ? `Criar ${installments} parcelas`
                  : 'Adicionar lançamento'
            }
          </button>
        </div>
      </div>
    </div>
  )
}
