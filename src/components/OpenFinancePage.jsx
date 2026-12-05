import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { db } from '../firebase'
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  setDoc,
  Timestamp,
} from 'firebase/firestore'
import { useConfirm } from '../ConfirmContext'
import {
  SUPPORTED_BANKS,
  detectBankProfile,
  checkOpenFinanceStatus,
  requestPluggyConnectToken,
  openPluggyConnectWidget,
  syncPluggyItem,
  deletePluggyItem,
  loadLocalConnections,
  saveLocalConnections,
  createSimulatedConnection,
  generateSimulatedNextBill,
  buildTransactionFromBill,
  getBillDedupId,
  getOpenFinanceApiBase,
  setOpenFinanceApiBase,
  parseUploadedBillFile,
  generateGmailAppsScript,
  savePaymentCode,
} from '../utils/openFinance'
import './OpenFinancePage.css'

const fmtVal = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtDate = (ts) => {
  if (!ts) return '—'
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function OpenFinancePage({
  activeUser,
  onOpenPayBill,
  onBack,
}) {
  const { confirmDelete } = useConfirm()

  const [serverStatus, setServerStatus] = useState({
    loading: true,
    apiReachable: false,
    configured: false,
    sandbox: true,
    paymentsEnabled: false,
  })
  const [connections, setConnections] = useState(() => loadLocalConnections())
  const [firestoreConnSynced, setFirestoreConnSynced] = useState(false)
  const [syncedTransactions, setSyncedTransactions] = useState([])
  const [busyId, setBusyId] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [showConfig, setShowConfig] = useState(false)
  const [showGmailSetup, setShowGmailSetup] = useState(true)
  const [gmailSecretInput, setGmailSecretInput] = useState('')
  const [scriptCopied, setScriptCopied] = useState(false)
  const [uploadingBill, setUploadingBill] = useState(false)
  const fileInputRef = useRef(null)
  const [apiBaseInput, setApiBaseInput] = useState(() => getOpenFinanceApiBase())
  const [feedback, setFeedback] = useState(null) // { type: 'success' | 'error' | 'info', text }

  const refreshServerStatus = useCallback(async () => {
    setServerStatus((prev) => ({ ...prev, loading: true }))
    const st = await checkOpenFinanceStatus()
    setServerStatus({ loading: false, ...st })
  }, [])

  useEffect(() => {
    refreshServerStatus()
  }, [refreshServerStatus])

  // Tenta sincronizar conexões com a coleção bank_connections no Firestore (fallback silencioso para localStorage)
  useEffect(() => {
    const q = query(collection(db, 'bank_connections'))
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        setFirestoreConnSynced(true)
        if (list.length > 0) {
          setConnections(list)
          saveLocalConnections(list)
        }
      },
      () => {
        // Regras antigas no Firestore ainda não incluem bank_connections: mantém localStorage sem travar o app
        setFirestoreConnSynced(false)
      }
    )
    return () => unsub()
  }, [])

  // Escuta faturas já registradas em transactions (origem open-finance / open-finance-sim)
  useEffect(() => {
    const q = query(
      collection(db, 'transactions'),
      where('account', '==', 'pessoal')
    )
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(
            (t) =>
              t.origem === 'open-finance' ||
              t.origem === 'open-finance-sim' ||
              t.origem === 'gmail-fatura' ||
              t.origem === 'fatura-ia' ||
              String(t.receiptId || '').startsWith('of_bill_')
          )
          .sort((a, b) => {
            const da = a.dueDate?.toDate ? a.dueDate.toDate().getTime() : 0
            const dbTime = b.dueDate?.toDate ? b.dueDate.toDate().getTime() : 0
            return dbTime - da
          })
        setSyncedTransactions(list)
      },
      (err) => {
        console.error('Erro ao ler faturas sincronizadas:', err)
      }
    )
    return () => unsub()
  }, [])

  const persistConnection = useCallback(async (conn) => {
    setConnections((prev) => {
      const next = [conn, ...prev.filter((c) => c.itemId !== conn.itemId && c.id !== conn.id)]
      saveLocalConnections(next)
      return next
    })
    try {
      await setDoc(doc(db, 'bank_connections', conn.id), {
        itemId: conn.itemId,
        bankKey: conn.bankKey,
        bankName: conn.bankName,
        color: conn.color || '#0F766E',
        isSimulated: Boolean(conn.isSimulated),
        status: conn.status || 'UPDATED',
        lastUpdatedAt: conn.lastUpdatedAt || new Date().toISOString(),
        card: conn.card || null,
        billsCount: Array.isArray(conn.bills) ? conn.bills.length : 0,
        updatedAt: Timestamp.now(),
      })
    } catch {
      // fallback local já salvo
    }
  }, [])

  const removeConnectionLocalAndRemote = useCallback(async (conn) => {
    setConnections((prev) => {
      const next = prev.filter((c) => c.id !== conn.id)
      saveLocalConnections(next)
      return next
    })
    try {
      await deleteDoc(doc(db, 'bank_connections', conn.id))
    } catch {
      // ignore
    }
  }, [])

  // Registra automaticamente faturas fechadas que ainda não existem em transactions
  const registerClosedBills = useCallback(
    async (connection, bills = []) => {
      const existingIds = new Set(syncedTransactions.map((t) => t.receiptId).filter(Boolean))
      let createdCount = 0

      for (const bill of bills) {
        if (!bill || Number(bill.totalAmount || 0) <= 0) continue
        const dedupId = getBillDedupId(bill.id)
        if (existingIds.has(dedupId)) continue

        const txPayload = buildTransactionFromBill(bill, connection, {
          createdBy: activeUser?.username || 'Open Finance',
          category: 'Cartão de Crédito',
        })
        await addDoc(collection(db, 'transactions'), txPayload)
        existingIds.add(dedupId)
        createdCount += 1
      }

      return createdCount
    },
    [syncedTransactions, activeUser]
  )

  // Conectar banco REAL via Pluggy Connect Widget
  const handleConnectPluggy = async (existingItemId = null) => {
    setFeedback(null)
    setConnecting(true)
    try {
      const tokenData = await requestPluggyConnectToken({
        itemId: existingItemId || undefined,
        clientUserId: activeUser?.email || activeUser?.username || 'familia',
      })

      await openPluggyConnectWidget({
        connectToken: tokenData.accessToken,
        includeSandbox: tokenData.sandbox !== false,
        onSuccess: async (itemData) => {
          const itemId = itemData?.item?.id
          if (!itemId) return
          setBusyId(itemId)
          try {
            const synced = await syncPluggyItem(itemId)
            const bankProfile = detectBankProfile(synced.item?.connectorName)
            const creditAcc = (synced.accounts || []).find((a) => a.type === 'CREDIT') || null
            const connObj = {
              id: `pluggy_${itemId}`,
              itemId,
              bankKey: bankProfile.key,
              bankName: synced.item?.connectorName || bankProfile.name,
              color: bankProfile.color,
              isSimulated: false,
              status: synced.item?.status || 'UPDATED',
              lastUpdatedAt: synced.item?.lastUpdatedAt || new Date().toISOString(),
              card: creditAcc
                ? {
                    accountId: creditAcc.id,
                    name: creditAcc.name,
                    brand: creditAcc.creditData?.brand || bankProfile.brand,
                    last4: String(creditAcc.number || '').slice(-4),
                    creditLimit: creditAcc.creditData?.creditLimit || 0,
                    availableCreditLimit: creditAcc.creditData?.availableCreditLimit || 0,
                    closeDay: creditAcc.creditData?.balanceCloseDate
                      ? new Date(creditAcc.creditData.balanceCloseDate).getDate()
                      : bankProfile.defaultCloseDay,
                    dueDay: creditAcc.creditData?.balanceDueDate
                      ? new Date(creditAcc.creditData.balanceDueDate).getDate()
                      : bankProfile.defaultDueDay,
                  }
                : null,
              bills: synced.bills || [],
            }
            await persistConnection(connObj)
            const created = await registerClosedBills(connObj, synced.bills || [])
            setFeedback({
              type: 'success',
              text: `${connObj.bankName} conectado via Open Finance! ${created > 0 ? `${created} fatura(s) fechada(s) registrada(s) automaticamente.` : 'Nenhuma fatura nova pendente.'}`,
            })
          } catch (err) {
            setFeedback({ type: 'error', text: err?.message || 'Erro ao sincronizar após conexão.' })
          } finally {
            setBusyId('')
          }
        },
        onError: (err) => {
          setFeedback({
            type: 'error',
            text: err?.message || 'Erro no widget Pluggy Connect.',
          })
        },
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Não foi possível iniciar o Pluggy Connect.',
      })
    } finally {
      setConnecting(false)
    }
  }

  // Conectar um dos 4 bancos em Modo Simulação
  const handleConnectSimulated = async (bankKey) => {
    setFeedback(null)
    setBusyId(bankKey)
    try {
      const simConn = createSimulatedConnection(bankKey)
      await persistConnection(simConn)
      const created = await registerClosedBills(simConn, simConn.bills)
      setFeedback({
        type: 'success',
        text: `${simConn.bankName} conectado em Modo Simulação! ${created > 0 ? `${created} fatura fechada foi lançada automaticamente como despesa pendente.` : 'Fatura já estava lançada.'}`,
      })
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Erro ao conectar banco simulado.' })
    } finally {
      setBusyId('')
    }
  }

  // Simular fechamento de uma nova fatura (para testar o ciclo completo)
  const handleSimulateBillClose = async (conn) => {
    setFeedback(null)
    setBusyId(conn.id)
    try {
      const newBill = generateSimulatedNextBill(conn)
      const updatedConn = {
        ...conn,
        lastUpdatedAt: new Date().toISOString(),
        bills: [newBill, ...(conn.bills || [])],
      }
      await persistConnection(updatedConn)
      const created = await registerClosedBills(updatedConn, [newBill])
      setFeedback({
        type: 'success',
        text: `Nova fatura de ${conn.bankName} (R$ ${fmtVal(newBill.totalAmount)}) fechada e ${created > 0 ? 'registrada automaticamente em Despesas!' : 'atualizada.'}`,
      })
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Erro ao simular fechamento de fatura.' })
    } finally {
      setBusyId('')
    }
  }

  // Sincronizar conexão (real via Pluggy ou simulada)
  const handleSyncConnection = async (conn) => {
    setFeedback(null)
    setBusyId(conn.id)
    try {
      if (conn.isSimulated) {
        const created = await registerClosedBills(conn, conn.bills || [])
        const updated = { ...conn, lastUpdatedAt: new Date().toISOString() }
        await persistConnection(updated)
        setFeedback({
          type: 'info',
          text: `${conn.bankName} sincronizado (Simulação). ${created > 0 ? `${created} fatura(s) nova(s) registrada(s).` : 'Todas as faturas fechadas já estão em dia.'}`,
        })
        return
      }

      const synced = await syncPluggyItem(conn.itemId)
      const creditAcc = (synced.accounts || []).find((a) => a.type === 'CREDIT') || null
      const updatedConn = {
        ...conn,
        status: synced.item?.status || 'UPDATED',
        lastUpdatedAt: synced.item?.lastUpdatedAt || new Date().toISOString(),
        card: creditAcc
          ? {
              ...conn.card,
              creditLimit: creditAcc.creditData?.creditLimit ?? conn.card?.creditLimit ?? 0,
              availableCreditLimit:
                creditAcc.creditData?.availableCreditLimit ?? conn.card?.availableCreditLimit ?? 0,
            }
          : conn.card,
        bills: synced.bills || [],
      }
      await persistConnection(updatedConn)
      const created = await registerClosedBills(updatedConn, synced.bills || [])
      setFeedback({
        type: 'success',
        text: `${conn.bankName} sincronizado via Open Finance! ${created > 0 ? `${created} nova(s) fatura(s) lançada(s) automaticamente.` : 'Nenhuma fatura nova encontrada.'}`,
      })
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || `Erro ao sincronizar ${conn.bankName}.` })
    } finally {
      setBusyId('')
    }
  }

  const handleSyncAll = async () => {
    if (connections.length === 0) return
    for (const conn of connections) {
      await handleSyncConnection(conn)
    }
  }

  const handleDisconnect = async (conn) => {
    const ok = await confirmDelete({
      title: `Desconectar ${conn.bankName}?`,
      message: 'As faturas já registradas nas suas despesas serão mantidas, mas novas faturas deixarão de ser sincronizadas.',
      confirmLabel: 'Desconectar',
    })
    if (!ok) return

    setBusyId(conn.id)
    try {
      if (!conn.isSimulated && serverStatus.configured) {
        await deletePluggyItem(conn.itemId).catch(() => {})
      }
      await removeConnectionLocalAndRemote(conn)
      setFeedback({ type: 'info', text: `${conn.bankName} desconectado.` })
    } finally {
      setBusyId('')
    }
  }

  const handleSaveApiBase = async () => {
    setOpenFinanceApiBase(apiBaseInput)
    await refreshServerStatus()
    setFeedback({ type: 'success', text: 'URL do backend atualizada e testada.' })
  }

  const gmailEndpointUrl = useMemo(() => {
    const custom = getOpenFinanceApiBase()
    if (custom) return `${custom}/api/gmail-fatura`
    if (typeof window !== 'undefined' && window.location.hostname.includes('vercel.app')) {
      return `${window.location.origin}/api/gmail-fatura`
    }
    return 'https://despesas-familiar.vercel.app/api/gmail-fatura'
  }, [apiBaseInput])

  const gmailScriptCode = useMemo(
    () => generateGmailAppsScript({ endpointUrl: gmailEndpointUrl, secret: gmailSecretInput }),
    [gmailEndpointUrl, gmailSecretInput]
  )

  const handleCopyGmailScript = async () => {
    try {
      await navigator.clipboard.writeText(gmailScriptCode)
      setScriptCopied(true)
      setTimeout(() => setScriptCopied(false), 2500)
    } catch {
      setFeedback({ type: 'error', text: 'Não foi possível copiar automaticamente. Selecione o código abaixo e copie.' })
    }
  }

  const handleUploadBillFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setFeedback(null)
    setUploadingBill(true)
    try {
      const parsed = await parseUploadedBillFile(file)
      if (!parsed || !parsed.totalAmount || parsed.totalAmount <= 0) {
        throw new Error('A IA não encontrou o valor total da fatura neste arquivo. Tente outro PDF ou print mais nítido.')
      }

      const billId = `upload_${parsed.bankKey}_${parsed.dueDate || Date.now()}_${Math.round(parsed.totalAmount * 100)}`
      const dedupId = getBillDedupId(billId)
      const alreadyExists = syncedTransactions.some((t) => t.receiptId === dedupId)
      if (alreadyExists) {
        setFeedback({ type: 'info', text: `Esta fatura de ${parsed.bankName} (R$ ${fmtVal(parsed.totalAmount)}) já está lançada.` })
        return
      }

      const txPayload = buildTransactionFromBill(
        {
          id: billId,
          accountName: parsed.bankName,
          cardNumber: parsed.cardLast4 ? `•••• ${parsed.cardLast4}` : '',
          dueDate: parsed.dueDate ? `${parsed.dueDate}T12:00:00` : new Date().toISOString(),
          closeDate: parsed.closeDate || '',
          totalAmount: parsed.totalAmount,
        },
        { bankName: parsed.bankName, isSimulated: false },
        { createdBy: activeUser?.username || 'Importação IA', category: 'Cartão de Crédito' }
      )
      txPayload.origem = 'fatura-ia'
      if (parsed.paymentCode && parsed.paymentCode.length <= 100) {
        txPayload.chaveAcesso = parsed.paymentCode
      }
      if (parsed.paymentCode) {
        savePaymentCode(dedupId, parsed.paymentCode)
      }

      await addDoc(collection(db, 'transactions'), txPayload)
      setFeedback({
        type: 'success',
        text: `Fatura ${parsed.bankName} (R$ ${fmtVal(parsed.totalAmount)}) lida pela IA e registrada automaticamente!`,
      })
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Erro ao importar fatura.' })
    } finally {
      setUploadingBill(false)
    }
  }

  const connectionByBankKey = useMemo(() => {
    const map = {}
    for (const c of connections) {
      if (c.bankKey) map[c.bankKey] = c
    }
    return map
  }, [connections])

  const extraConnections = useMemo(() => {
    const supportedKeys = new Set(SUPPORTED_BANKS.map((b) => b.key))
    return connections.filter((c) => !supportedKeys.has(c.bankKey))
  }, [connections])

  const pendingBillsTotal = useMemo(() => {
    return syncedTransactions
      .filter((t) => t.status !== 'pago')
      .reduce((acc, t) => acc + Number(t.value || 0), 0)
  }, [syncedTransactions])

  return (
    <div className="of-page">
      {/* Banner Superior */}
      <div className="of-hero">
        <div className="of-hero-info">
          <div className="of-hero-badges">
            <span className={`of-mode-pill${serverStatus.configured ? ' live' : ' sim'}`}>
              <i className={serverStatus.configured ? 'ti ti-shield-check' : 'ti ti-flask'} aria-hidden="true" />
              {serverStatus.loading
                ? 'Verificando servidor...'
                : serverStatus.configured
                  ? `Open Finance Pluggy (${serverStatus.sandbox ? 'Sandbox + Real' : 'Produção'})`
                  : 'Modo Simulação Ativo (Pronto para Pluggy)'}
            </span>
            {!firestoreConnSynced && connections.length > 0 && (
              <span className="of-mode-pill warn" title="Publique o firestore.rules atualizado para sincronizar conexões entre dispositivos">
                <i className="ti ti-device-floppy" aria-hidden="true" /> Conexões salvas localmente
              </span>
            )}
          </div>
          <h2>Bancos & Faturas (Open Finance)</h2>
          <p>
            Conecte <strong>Banco do Brasil, Nubank, Mercado Pago e Inter</strong> para registrar faturas fechadas automaticamente e pagar com um clique.
          </p>
        </div>

        <div className="of-hero-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,image/*"
            style={{ display: 'none' }}
            onChange={handleUploadBillFile}
          />
          <button
            type="button"
            className="of-btn-primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingBill}
          >
            <i className={uploadingBill ? 'ti ti-loader loading-spinner' : 'ti ti-file-upload'} aria-hidden="true" />
            {uploadingBill ? 'Lendo fatura com IA...' : 'Importar Fatura (PDF / Foto)'}
          </button>
          <button
            type="button"
            className="of-btn-secondary"
            onClick={() => setShowGmailSetup((v) => !v)}
          >
            <i className="ti ti-mail-bolt" aria-hidden="true" />
            {showGmailSetup ? 'Ocultar Gmail Auto' : 'Automação Gmail (Grátis)'}
          </button>
          {connections.length > 0 && (
            <button
              type="button"
              className="of-btn-secondary"
              onClick={handleSyncAll}
              disabled={Boolean(busyId)}
            >
              <i className="ti ti-refresh" aria-hidden="true" />
              Sincronizar Tudo
            </button>
          )}
          <button
            type="button"
            className="of-btn-ghost"
            onClick={() => setShowConfig((v) => !v)}
          >
            <i className="ti ti-key" aria-hidden="true" />
            {showConfig ? 'Ocultar Pluggy' : 'Config. Pluggy'}
          </button>
          {onBack && (
            <button type="button" className="of-btn-ghost" onClick={onBack}>
              <i className="ti ti-arrow-left" aria-hidden="true" />
              Voltar
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div className={`of-feedback ${feedback.type}`}>
          <i
            className={
              feedback.type === 'success'
                ? 'ti ti-circle-check'
                : feedback.type === 'error'
                  ? 'ti ti-alert-circle'
                  : 'ti ti-info-circle'
            }
            aria-hidden="true"
          />
          <span>{feedback.text}</span>
          <button type="button" className="of-feedback-close" onClick={() => setFeedback(null)} aria-label="Fechar aviso">
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Painel Automação Gmail (100% Gratuito e Permanente) */}
      {showGmailSetup && (
        <div className="of-gmail-card">
          <div className="of-config-head">
            <h3>
              <i className="ti ti-mail-bolt" aria-hidden="true" /> Automação via Gmail — 100% Gratuita para Sempre
            </h3>
            <span className="of-status-dot ok">Sem CNPJ · Sem mensalidade</span>
          </div>

          <p className="of-gmail-desc">
            Lê automaticamente os e-mails de <strong>fatura fechada</strong> do <strong>Banco do Brasil, Nubank, Mercado Pago e Inter</strong> no seu Gmail, extrai valor, vencimento e código PIX/boleto com IA e lança direto nas suas despesas sem duplicar.
          </p>

          <ol className="of-config-steps">
            <li>
              Acesse{' '}
              <a href="https://script.google.com/home/start" target="_blank" rel="noopener noreferrer">
                script.google.com
              </a>{' '}
              com a conta Gmail onde você recebe suas faturas e clique em <strong>Novo projeto</strong>.
            </li>
            <li>
              Apague o código de exemplo, clique em <strong>Copiar Script</strong> abaixo e cole tudo lá. Salve (<code>Ctrl + S</code>).
            </li>
            <li>
              Clique em <strong>Executar</strong> uma vez (autorize acesso ao seu próprio Gmail). Depois vá no ícone de <strong>Relógio (Acionadores)</strong> → <strong>Adicionar acionador</strong> → função <code>verificarFaturasNoGmail</code> → <strong>Baseado no tempo → A cada hora</strong>. Pronto!
            </li>
          </ol>

          <div className="of-gmail-toolbar">
            <input
              type="text"
              className="of-gmail-secret-input"
              value={gmailSecretInput}
              onChange={(e) => setGmailSecretInput(e.target.value)}
              placeholder="GMAIL_SYNC_SECRET (opcional — só se definiu na Vercel)"
            />
            <button type="button" className="of-btn-primary" onClick={handleCopyGmailScript}>
              <i className={scriptCopied ? 'ti ti-check' : 'ti ti-copy'} aria-hidden="true" />
              {scriptCopied ? 'Script Copiado!' : 'Copiar Script do Gmail'}
            </button>
            <a
              href="https://script.google.com/home/start"
              target="_blank"
              rel="noopener noreferrer"
              className="of-btn-secondary"
              style={{ textDecoration: 'none' }}
            >
              <i className="ti ti-external-link" aria-hidden="true" />
              Abrir Google Apps Script
            </a>
          </div>

          <details className="of-script-preview">
            <summary>Ver código do Google Apps Script</summary>
            <pre>{gmailScriptCode}</pre>
          </details>
        </div>
      )}

      {/* Painel de Configuração Pluggy */}
      {showConfig && (
        <div className="of-config-card">
          <div className="of-config-head">
            <h3>
              <i className="ti ti-plug-connected" aria-hidden="true" /> Ativar Open Finance Real (Pluggy)
            </h3>
            <span className={`of-status-dot${serverStatus.configured ? ' ok' : ''}`}>
              {serverStatus.configured ? 'Servidor Pluggy Conectado' : 'Chaves Pluggy Pendentes'}
            </span>
          </div>

          <ol className="of-config-steps">
            <li>
              Crie uma conta gratuita em{' '}
              <a href="https://dashboard.pluggy.ai" target="_blank" rel="noopener noreferrer">
                dashboard.pluggy.ai
              </a>{' '}
              e gere seu <code>Client ID</code> e <code>Client Secret</code>.
            </li>
            <li>
              <strong>Localmente:</strong> copie <code>.env.example</code> para <code>.env</code> na raiz do projeto e preencha <code>PLUGGY_CLIENT_ID</code> e <code>PLUGGY_CLIENT_SECRET</code>.
            </li>
            <li>
              <strong>Em produção (celular/web):</strong> publique este repositório na <strong>Vercel</strong> (plano grátis) com as mesmas variáveis de ambiente — as chaves nunca vão para o navegador.
            </li>
            <li>
              Se acessar pelo GitHub Pages, informe abaixo a URL do seu deploy na Vercel para o app chamar <code>/api/open-finance</code> com segurança:
            </li>
          </ol>

          <div className="of-api-url-row">
            <input
              type="url"
              value={apiBaseInput}
              onChange={(e) => setApiBaseInput(e.target.value)}
              placeholder="Ex: https://seu-finance-app.vercel.app (vazio = mesmo servidor)"
            />
            <button type="button" className="of-btn-primary" onClick={handleSaveApiBase}>
              Salvar e Testar
            </button>
          </div>
        </div>
      )}

      {/* Grade dos 4 Bancos Principais */}
      <section className="of-section">
        <div className="of-section-header">
          <h3>Meus Bancos</h3>
          <span className="of-section-meta">
            {connections.length} de {SUPPORTED_BANKS.length} conectados
          </span>
        </div>

        <div className="of-banks-grid">
          {SUPPORTED_BANKS.map((bank) => {
            const conn = connectionByBankKey[bank.key]
            const isBusy = busyId === bank.key || (conn && busyId === conn.id)
            const limit = Number(conn?.card?.creditLimit || 0)
            const avail = Number(conn?.card?.availableCreditLimit || 0)
            const used = Math.max(0, limit - avail)
            const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0

            return (
              <div
                key={bank.key}
                className={`of-bank-card${conn ? ' connected' : ''}`}
                style={{ '--bank-color': bank.color }}
              >
                <div className="of-bank-top">
                  <div className="of-bank-identity">
                    <span className="of-bank-avatar" style={{ background: bank.color, color: bank.textOnColor }}>
                      {bank.short}
                    </span>
                    <div>
                      <strong>{bank.name}</strong>
                      <span className="of-bank-brand">
                        {conn?.card?.last4 ? `${conn.card.brand || bank.brand} •••• ${conn.card.last4}` : bank.brand}
                      </span>
                    </div>
                  </div>
                  <span className={`of-conn-badge${conn ? (conn.isSimulated ? ' sim' : ' live') : ''}`}>
                    {conn ? (conn.isSimulated ? 'Simulação' : 'Conectado') : 'Desconectado'}
                  </span>
                </div>

                {conn ? (
                  <>
                    <div className="of-limit-block">
                      <div className="of-limit-labels">
                        <span>Utilizado: <strong>R$ {fmtVal(used)}</strong></span>
                        <span>Disponível: <strong>R$ {fmtVal(avail)}</strong></span>
                      </div>
                      <div className="of-limit-bar">
                        <div className="of-limit-fill" style={{ width: `${pct}%`, background: bank.color }} />
                      </div>
                      <div className="of-cycle-info">
                        <span><i className="ti ti-calendar-event" aria-hidden="true" /> Fecha dia {conn.card?.closeDay || bank.defaultCloseDay}</span>
                        <span><i className="ti ti-calendar-due" aria-hidden="true" /> Vence dia {conn.card?.dueDay || bank.defaultDueDay}</span>
                      </div>
                    </div>

                    <div className="of-bank-actions">
                      <button
                        type="button"
                        className="of-card-btn"
                        onClick={() => handleSyncConnection(conn)}
                        disabled={isBusy}
                      >
                        <i className={isBusy ? 'ti ti-loader loading-spinner' : 'ti ti-refresh'} aria-hidden="true" />
                        Sincronizar
                      </button>

                      {conn.isSimulated && (
                        <button
                          type="button"
                          className="of-card-btn accent"
                          onClick={() => handleSimulateBillClose(conn)}
                          disabled={isBusy}
                          title="Simular fechamento de nova fatura"
                        >
                          <i className="ti ti-file-invoice" aria-hidden="true" />
                          Fechar Fatura
                        </button>
                      )}

                      <button
                        type="button"
                        className="of-card-btn danger"
                        onClick={() => handleDisconnect(conn)}
                        disabled={isBusy}
                        title="Desconectar banco"
                        aria-label={`Desconectar ${bank.name}`}
                      >
                        <i className="ti ti-unlink" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="of-bank-empty">
                    <p>Conecte para importar faturas fechadas automaticamente.</p>
                    <div className="of-bank-connect-row">
                      {serverStatus.configured && (
                        <button
                          type="button"
                          className="of-btn-connect-live"
                          style={{ background: bank.color }}
                          onClick={() => handleConnectPluggy()}
                          disabled={connecting}
                        >
                          <i className="ti ti-shield-lock" aria-hidden="true" />
                          Conectar Real
                        </button>
                      )}
                      <button
                        type="button"
                        className="of-btn-connect-sim"
                        onClick={() => handleConnectSimulated(bank.key)}
                        disabled={isBusy}
                      >
                        <i className={isBusy ? 'ti ti-loader loading-spinner' : 'ti ti-flask'} aria-hidden="true" />
                        {serverStatus.configured ? 'Simular' : 'Conectar (Simulação)'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}

          {/* Outros bancos conectados via Pluggy (ex: Sandbox Bank) */}
          {extraConnections.map((conn) => (
            <div key={conn.id} className="of-bank-card connected" style={{ '--bank-color': conn.color || '#0F766E' }}>
              <div className="of-bank-top">
                <div className="of-bank-identity">
                  <span className="of-bank-avatar" style={{ background: conn.color || '#0F766E', color: '#fff' }}>
                    {(conn.bankName || 'OF').slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <strong>{conn.bankName}</strong>
                    <span className="of-bank-brand">{conn.card?.name || 'Open Finance'}</span>
                  </div>
                </div>
                <span className="of-conn-badge live">Conectado</span>
              </div>
              <div className="of-bank-actions">
                <button type="button" className="of-card-btn" onClick={() => handleSyncConnection(conn)}>
                  <i className="ti ti-refresh" aria-hidden="true" /> Sincronizar
                </button>
                <button type="button" className="of-card-btn danger" onClick={() => handleDisconnect(conn)}>
                  <i className="ti ti-unlink" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Faturas Fechadas Registradas Automaticamente */}
      <section className="of-section">
        <div className="of-section-header">
          <h3>Faturas Sincronizadas</h3>
          <span className="of-section-meta">
            Pendente: <strong>R$ {fmtVal(pendingBillsTotal)}</strong>
          </span>
        </div>

        {syncedTransactions.length === 0 ? (
          <div className="of-empty-bills">
            <i className="ti ti-credit-card-off" aria-hidden="true" />
            <p>Nenhuma fatura sincronizada ainda.</p>
            <span>Conecte um dos seus bancos acima (real ou simulação) para registrar faturas automaticamente.</span>
          </div>
        ) : (
          <div className="of-bills-list">
            {syncedTransactions.map((tx) => {
              const bank = detectBankProfile(tx.storeName || tx.description)
              const isPaid = tx.status === 'pago'
              const dueDateObj = tx.dueDate?.toDate ? tx.dueDate.toDate() : new Date(tx.dueDate)
              const nowStart = new Date()
              nowStart.setHours(0, 0, 0, 0)
              const isOverdue = !isPaid && dueDateObj < nowStart

              return (
                <div key={tx.id} className={`of-bill-row${isPaid ? ' paid' : isOverdue ? ' overdue' : ''}`}>
                  <div className="of-bill-left">
                    <span className="of-bill-badge" style={{ background: bank.color, color: bank.textOnColor }}>
                      {bank.short}
                    </span>
                    <div className="of-bill-meta">
                      <div className="of-bill-title-line">
                        <strong>{tx.description}</strong>
                        {tx.origem === 'gmail-fatura' && (
                          <span className="of-source-tag gmail">Gmail Auto</span>
                        )}
                        {tx.origem === 'fatura-ia' && (
                          <span className="of-source-tag pdf">PDF / Foto</span>
                        )}
                        {tx.origem === 'open-finance-sim' && (
                          <span className="of-sim-tag">Simulação</span>
                        )}
                      </div>
                      <span className="of-bill-sub">
                        Vencimento: {fmtDate(tx.dueDate)}
                        {tx.numeroNota ? ` · ${tx.numeroNota}` : ''}
                        {isPaid && tx.paymentDate ? ` · Pago em ${fmtDate(tx.paymentDate)}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="of-bill-right">
                    <div className="of-bill-amount-group">
                      <strong className="of-bill-amount">R$ {fmtVal(tx.value)}</strong>
                      <span className={`of-bill-status ${isPaid ? 'paid' : isOverdue ? 'overdue' : 'pending'}`}>
                        {isPaid ? 'Paga' : isOverdue ? 'Atrasada' : 'Pendente'}
                      </span>
                    </div>

                    {!isPaid && (
                      <button
                        type="button"
                        className="of-pay-btn"
                        onClick={() => onOpenPayBill(tx)}
                      >
                        <i className="ti ti-credit-card-pay" aria-hidden="true" />
                        Pagar
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
